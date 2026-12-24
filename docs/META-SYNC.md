# Meta sync (every 30 minutes) and the ZIP download

The dashboard reads Meta numbers from our own database. A scheduled job fills it; nothing here writes to Meta.

## What is saved

| Table | One row per | Kept |
|---|---|---|
| `meta_objects` | campaign, ad set or ad: name, status, budget, bid, learning, picture, Page / Instagram, brand | always (updated each sync) |
| `meta_daily` | campaign / ad set / ad per day (India time), with that day's reach and frequency | for good |
| `meta_hourly` | campaign / ad set / ad per hour (account time; Meta gives no reach per hour) | 30 days |
| `meta_breakdowns` | campaign per day per slice: age, gender, age × gender, placement, platform, region, device | 90 days |
| `meta_sync_runs` | each sync: mode, step, progress, rows, error | for good |

## When it runs

- **Every 30 minutes** (`mode=quick`): today and yesterday, daily and hourly, all three levels.
- **Every night at 2 AM IST** (`mode=nightly`): the last 28 days again (Meta keeps adding late sales), the splits, and old hourly / split rows removed.
- **First time** for an account: the last 30 days (`mode=backfill`), started by the first scheduled run or by **Fetch the last 30 days** on the Dashboard.
- **Fetch now** on the Dashboard runs a quick sync at once and shows its progress.

Only one sync per ad account runs at a time. Big reads use Meta's background report jobs; the sync slows down when Meta says the account is busy, and retries throttled requests. After 3 failed syncs in a row the Dashboard shows a red notice.

## One-time setup (Terminal on the Mac, in ~/rp-meta-tool)

1. Deploy with a longer request time (the first 30-day sync can take 10–20 minutes):

   ```bash
   git pull && gcloud run deploy rp-meta-tool --source . --region=asia-south1 --timeout=3600
   ```

2. Create the two scheduled jobs (the cron secret is read from Secret Manager and never shown):

   ```bash
   URL=$(gcloud run services describe rp-meta-tool --region=asia-south1 --format='value(status.url)')
   CS=$(gcloud secrets versions access latest --secret=CRON_SECRET)
   gcloud scheduler jobs create http rp-meta-sync-30min --location=asia-south1 --schedule="*/30 * * * *" --time-zone="Asia/Kolkata" \
     --uri="$URL/api/cron/meta-sync?mode=quick" --http-method=POST --headers="x-cron-secret=$CS" --attempt-deadline=30m
   gcloud scheduler jobs create http rp-meta-sync-nightly --location=asia-south1 --schedule="0 2 * * *" --time-zone="Asia/Kolkata" \
     --uri="$URL/api/cron/meta-sync?mode=nightly" --http-method=POST --headers="x-cron-secret=$CS" --attempt-deadline=30m
   unset CS
   ```

   These are separate from the paused Shopify job `rp-meta-nightly-sync`, which stays paused.

3. Open the Dashboard and press **Fetch the last 30 days** (or wait for the next half hour).

To stop the sync: `gcloud scheduler jobs pause rp-meta-sync-30min --location=asia-south1` (and the nightly one).

## ZIP download

Dashboard → **Download ZIP of CSVs**. It streams straight from the database (not from the dashboard screens) for the date range and brand chosen on the Dashboard:

- `daily_campaigns.csv`, `daily_adsets.csv`, `daily_ads.csv` (with reach and frequency)
- `hourly_campaigns.csv`, `hourly_adsets.csv`, `hourly_ads.csv`
- `breakdowns_by_campaign.csv`, `campaigns_adsets_ads.csv`, `README.txt`

Reach and frequency are per day: don't add reach across days. The README in the ZIP explains each column.

## Cost

Two Cloud Scheduler jobs (Google gives 3 free per billing account; the paused Shopify job is the third). Each 30-minute sync takes well under a minute of Cloud Run time, which fits Cloud Run's free monthly allowance; expect about ₹0–200 a month. Storage for a year stays in the low hundreds of MB inside the existing database.

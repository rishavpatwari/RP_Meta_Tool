# RP Meta Tool

One place to prepare Meta ads for **AkshayaVeda**, **Dr Nourish** and **Pepzyde Plus**.

Phase 1 of the plan: brands, a product catalog read live from each Shopify store, an asset and copy library, and a review queue. The Shopify connection is read-only (the code refuses to send Shopify mutations).

Phase 2 so far: a **launch planner**, a **demo Meta account** and a **dashboard with wastage flags and budget hints**, ideas taken from meta-ads-hub. Launches run against the demo account unless live Meta is switched on (see below), and **everything a launch builds is paused**.

## What it does

| Area | What you can do |
| --- | --- |
| Brands | Switch between the three brands. Each has its own store, accounts, languages, voice and warning words. |
| Products | Sync every product from Shopify (title, prices, photos, variants, description). Shopify webhooks keep it current; products removed from Shopify are flagged, not deleted. Add ad-only details per product: advertise yes/no, code for campaign names, claims to test, hero ingredients, audience notes, licence type. |
| Assets | Upload images and videos, copy a product's Shopify photos in, or import a shared Google Drive folder laid out like the old tool (language subfolders, numbered files). Each file is stored once (same bytes = same asset). Size (4:5, 9:16, 1:1) is detected. Tag by product, language, angle, source. |
| Copy | Primary text, headline, description and button per product, angle and language, with an English back-translation and the claims it makes. Editing approved copy creates a new version so the approved text stays on record. |
| Review | Draft, In review, Approved, Retired. Editors send for review; reviewers and admins approve. Words Meta often rejects are shown as **warnings only**; the reviewer decides. Every decision is saved with who and when. |
| Interest groups | The 36 groups from meta-unified-studio are shared by all brands as a starting point; each brand can add its own. |
| Team | Logins with a role per brand: viewer, editor, reviewer, admin. |

| Launch | Pick products, language, interest group, states or pincodes, budget and number of ads per ad set. The planner picks **approved** images for that product and language (never the same file twice in one ad set) and **approved** copy, and shows every ad before anything is made. **Validate** asks Meta (or the demo account) to check the campaign and ad sets without creating anything. **Build** creates the campaign, ad sets and ads, all paused; it saves each id as it goes, so pressing Build again carries on and never makes a second copy. Reviewers and admins can build; live builds need an admin and a passed Validate. Images only for now; video ads come later. |

| Dashboard | Spend, purchases, cost per purchase and CTR per ad for a date range, from live Meta or the demo account. Each ad gets a flag: **Band** (spent with no purchase and low CTR), **Zinda** (purchases and good CTR), **Watching** (too early) or **Review**. Ad sets that meet the scaling rule get a **+10% budget hint**. It only suggests; nothing is paused or raised by itself. Thresholds are per brand (Settings), and each ad account can choose which Meta column counts as a purchase (for example a "Real Purchase" custom conversion). |

"Live" can only be set by the launch engine, never from the screens.

## Demo account and live Meta

By default every launch runs against a **demo Meta account** kept in the tool's own database: it checks what Meta would reject (no page, budget under about ₹89, no location, bad ages) and stores what it "creates", shown on the launch page. Names containing `FAIL` are rejected on purpose so you can see a failure and a retry.

To build in real Meta (always paused):

1. In Meta Business Settings, create a **system user**, give it the ad account, the Facebook Page and the pixel, and generate a token with `ads_management` and `ads_read`.
2. Put the token on the server, for example `META_TOKEN_MAIN=...` (or in Secret Manager). Never type it into the app.
3. In the brand's **Settings**, set the Facebook Page ID, Instagram account ID and pixel ID, and link the ad account with the token **name** `META_TOKEN_MAIN`.
4. Set `META_LIVE_ENABLED=1` on the server. New launches can then choose **Live Meta (paused)**.

Try the first live launch with one ad set and one ad, then check it in Ads Manager before switching it on there.

## Stack

Next.js 16 (App Router, server actions), TypeScript, Postgres with Drizzle ORM, local disk or Google Cloud Storage for files. Unit tests with Vitest.

## Run it on your computer

Needs Node 20.9+ and Postgres 16 (or Docker).

```bash
npm install
docker compose up -d          # local Postgres, or point DATABASE_URL at your own
cp .env.example .env          # then fill in SESSION_SECRET, SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD
npm run db:migrate
npm run db:seed               # adds the 3 brands, the 36 interest groups and your admin login
npm run dev                   # http://localhost:3000
```

Run the checks with `npm test` and `npm run typecheck`.

## Connect a Shopify store (read-only)

Shopify no longer lets you create new custom apps inside the store admin; new ones are made in the **Dev Dashboard**.

1. In the store's admin, click the store name, then **View Dev Dashboard** (or **Settings > Apps > Develop apps**).
2. **Create app > Start from Dev Dashboard**, name it (for example "RP Meta Tool"), and give it the **read_products** access scope only (add read_orders and read_discounts later for reports). Release the version and install it on the store.
3. Copy the app's **Client ID** and **Client secret** and put them on the server (or in Google Secret Manager) as
   `SHOPIFY_TOKEN_AKSHAYAVEDA_CLIENT_ID` and `SHOPIFY_TOKEN_AKSHAYAVEDA_CLIENT_SECRET`. The tool exchanges them for a 24-hour token and renews it itself. Never type them into the app.
   If the store already has an older admin-created custom app, you can instead put its Admin API access token in `SHOPIFY_TOKEN_AKSHAYAVEDA`.
4. In the tool, open the brand's **Settings** and enter the store domain (`your-store.myshopify.com`) and the name `SHOPIFY_TOKEN_AKSHAYAVEDA`. Settings shows whether the server found the credentials.
5. Press **Sync from Shopify now** on the Products tab, or run `npm run sync:shopify -- akshayaveda`.
6. For changes within minutes, subscribe the app to the `products/create`, `products/update` and `products/delete` webhooks, pointing to `https://<your-domain>/api/shopify/webhook/akshayaveda`. They're signed with the app's client secret, which the tool already has.
7. Schedule a nightly full sync: `POST https://<your-domain>/api/cron/sync` with header `x-cron-secret: <CRON_SECRET>` (Google Cloud Scheduler works well).

## Deploy on Google Cloud

Step-by-step commands for a new project in your Google Cloud account are in [docs/DEPLOY-GCP.md](docs/DEPLOY-GCP.md). In short:

- **Cloud Run** for the app (port 8080; migrations and the seed run on start), **Cloud SQL for Postgres** for `DATABASE_URL`, a **Cloud Storage** bucket with `STORAGE_DRIVER=gcs` and `GCS_BUCKET=...`.
- Keep `SESSION_SECRET`, Shopify tokens and webhook secrets in **Secret Manager** and expose them to the service as environment variables.
- **Cloud Scheduler** calls `/api/cron/sync` nightly.

The old tool's single-VM setup also works: `npm ci && npm run build && npm run db:migrate && npm start` behind Caddy or nginx.

## Layout

```
src/db/schema.ts            tables: brands, users, brand_members, ad_accounts, products, assets, copy_variants, reviews, interest_groups, offers, audit_log, sync_runs
src/db/data/                the 36 interest groups carried over from meta-unified-studio
src/lib/shopify.ts          read-only Shopify Admin GraphQL client, product mapping, webhook signature check
src/lib/services/           catalog sync, asset library (upload, Shopify photos, Drive import), review steps
src/lib/warnings.ts         wording warnings (never blocking) and Meta length notes
src/lib/status.ts           review lifecycle and who may do each step
src/app/                    screens and server actions
tests/                      unit tests
```

## AI copy and ad images (Phase 2)

On each product page:

- **Fill empty fields from the Shopify description**: hero ingredients, who it's for and claims to test. Only empty fields are filled.
- **Write ad copy with AI**: pick languages, angles and how many drafts. Claude writes each draft in the language itself (Hindi in Devanagari), with an English back-translation for reviewers. It uses your "claims to test" as written and doesn't invent reviews, numbers, doctor names or before-and-after results. Wording warnings still show on Review.
- **Make ad images**: three layouts (product and price, big offer, three benefits) in 4:5, 1:1 and 9:16, from a Shopify photo or a library image, in the brand colours set under Settings. On 9:16 the top 14% and bottom 25% stay clear for Meta's buttons.

The Products tab has **Draft copy and images for products marked Advertise**, which does three products per press and skips products that already have AI drafts.

Everything lands as a **Draft** for review. Nothing is sent to Meta.

**Who writes the copy** is set by `AI_PROVIDER`:

- `gemini`: Gemini on Vertex AI in the app's own Google Cloud project (`GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_LOCATION`, default `global`; `GEMINI_MODEL`, default `gemini-3.8-flash`). No key: Cloud Run's service account signs in. Setup is step 9b of [docs/DEPLOY-GCP.md](docs/DEPLOY-GCP.md).
- `claude`: Claude through the Anthropic API with `ANTHROPIC_API_KEY` (`AI_MODEL`, default `claude-opus-5-6`).
- not set or not configured: clearly labelled demo wording, so the screens work before either is set up.

Both models get the same rules, schema and clean-up.

Images need the Noto fonts; the Docker image installs `fonts-noto-core`. For local work, install the Noto Sans and Noto Sans Devanagari fonts.

## Ad Creative Studio, dashboard and real Meta (Phase 3)

- **Creative Studio inbox:** Ad Creative Studio sends finished images, signed with a shared secret, to `/api/intake/creative-studio`. They wait on each product page under **New from Creative Studio**, grouped by route, and on the **Inbox** tab when the product couldn't be matched. Moving one to the library makes it a Draft with its route. Launch rows can be limited to one route, and ads built from a route end with `| R:route`. Spec: [docs/CREATIVE-STUDIO-INTAKE.md](docs/CREATIVE-STUDIO-INTAKE.md).
- **Dashboard** (ideas from meta-ads-hub, read-only): overview with spend and purchases per day, top campaigns, wastage and budget hints; campaign → ad set → ad drill-down with sorting, search and more columns (ROAS, CPM, CPC, adds to cart, checkouts, reach, frequency); routes compared by cost per purchase; Band ads; account funds. Any preset or a custom date range.
- **One ad account, several brands:** link the same account to each brand and give each its own Page and Instagram account. The dashboard splits rows by the Page each ad runs from, then the brand code in the campaign name, and shows the rest as not matched. Campaign names the tool builds always start with the brand code.
- **Real Meta:** with the token saved the tool reads numbers and checks access; launches stay demo until `META_LIVE_ENABLED=1`, and even then everything is built paused. Steps: [docs/META-SETUP.md](docs/META-SETUP.md).

## Next phases

- **Phase 2 (done):** AI copy drafts, template images, launch planner with Meta's pre-check, always paused. Still to come: AI scenes around the real pack, video.
- **Phase 3:** reports by product, asset, copy and language from Meta spend and Shopify orders; Meta catalog ads fed from Shopify; AI scenes around the real pack.
- **Phase 4:** connect Dr Nourish and Pepzyde Plus stores and accounts; per-brand auto-pilot rules, each in dry-run first.

## Meta sync and ZIP download

The dashboard reads Meta numbers from the database, filled every 30 minutes (and the last 28 days each night). "Fetch now" shows live progress; "Download ZIP of CSVs" streams daily and hourly rows for campaigns, ad sets and ads straight from the database. Setup and details: [docs/META-SYNC.md](docs/META-SYNC.md).

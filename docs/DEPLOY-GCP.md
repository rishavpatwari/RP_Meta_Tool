# Put RP Meta Tool online in Google Cloud

These steps create a **new project inside your existing Google Cloud account**, so it stays separate from meta-unified-studio but uses the same login and billing. Every key goes into **Secret Manager**; none is typed into the app, a file in the repo or a chat.

What you end up with:

| Part | Google Cloud service | Rough monthly cost |
| --- | --- | --- |
| The app | Cloud Run (Mumbai, `asia-south1`) | Low; it scales to zero when nobody uses it |
| Database | Cloud SQL for PostgreSQL 16, smallest shared-core machine | The main cost; check the current price in the console before creating |
| Images and videos | A Cloud Storage bucket | Pennies for the first few GB |
| Keys | Secret Manager | Free tier covers this |
| Nightly Shopify sync | Cloud Scheduler | Free tier covers one job |

Prices change, so check them in the console when you create each part.

Time needed: about 45 minutes, mostly waiting for the database to be created.

---

## Before you start

- A Google account that is **Owner** or **Editor** on your Google Cloud billing account.
- Open **Cloud Shell**: go to <https://console.cloud.google.com>, then click the `>_` button at the top right. Everything below is typed there; nothing needs installing on your Mac.
- The Shopify app for AkshayaVeda (step 6) can be made before or after.

Copy each block, change only the words in CAPITALS, and press Enter. Lines starting with `#` are notes.

---

## 1. Create the project

```bash
# Pick a project id: lowercase letters, digits and dashes, unique across Google, e.g. rp-meta-tool-2026
export PROJECT_ID=rp-meta-tool-CHANGE-ME
export REGION=asia-south1

gcloud projects create $PROJECT_ID --name="RP Meta Tool"
gcloud config set project $PROJECT_ID

# Link billing: list your billing accounts, then link the one you use for meta-unified-studio
gcloud billing accounts list
gcloud billing projects link $PROJECT_ID --billing-account=BILLING-ACCOUNT-ID

gcloud services enable run.googleapis.com sqladmin.googleapis.com secretmanager.googleapis.com \
  cloudbuild.googleapis.com artifactregistry.googleapis.com cloudscheduler.googleapis.com storage.googleapis.com
```

## 2. Create the database

```bash
# Creating the instance takes 10 to 15 minutes.
gcloud sql instances create rp-meta-db --database-version=POSTGRES_16 --region=$REGION \
  --tier=db-f1-micro --edition=ENTERPRISE --storage-size=10GB --backup-start-time=21:30

gcloud sql databases create rpmeta --instance=rp-meta-db

# A random password, used only inside the connection secret below
export DB_PASS=$(openssl rand -hex 24)
gcloud sql users create rpmeta --instance=rp-meta-db --password=$DB_PASS

export CONN=$(gcloud sql instances describe rp-meta-db --format='value(connectionName)')
echo $CONN
```

Backups run daily at 21:30 UTC, which is 3 AM in India.

## 3. Create the file bucket

```bash
export BUCKET=$PROJECT_ID-assets
gcloud storage buckets create gs://$BUCKET --location=$REGION --uniform-bucket-level-access --public-access-prevention
```

The bucket is private. The app serves images only to people who are signed in.

## 4. Put the keys in Secret Manager

```bash
# Database connection (through Cloud Run's built-in Cloud SQL connection)
printf "postgres://rpmeta:%s@/rpmeta?host=/cloudsql/%s" "$DB_PASS" "$CONN" | gcloud secrets create DATABASE_URL --data-file=-

# Signs login cookies; never needs to be seen by anyone
openssl rand -hex 32 | tr -d '\n' | gcloud secrets create SESSION_SECRET --data-file=-

# Protects the nightly sync address
export CRON_SECRET=$(openssl rand -hex 24)
printf "%s" "$CRON_SECRET" | gcloud secrets create CRON_SECRET --data-file=-

# Your first admin login for the app (choose your own password, 10+ characters)
printf "%s" "YOUR-EMAIL@EXAMPLE.COM" | gcloud secrets create SEED_ADMIN_EMAIL --data-file=-
printf "Admin password: "; read -s ADMIN_PW; echo; printf "%s" "$ADMIN_PW" | gcloud secrets create SEED_ADMIN_PASSWORD --data-file=-
```

`read -s` hides the password while you type it, so it isn't shown on screen or kept in the shell history.

## 5. Give the app its permissions

```bash
export PROJECT_NUMBER=$(gcloud projects describe $PROJECT_ID --format='value(projectNumber)')
export RUN_SA=$PROJECT_NUMBER-compute@developer.gserviceaccount.com

gcloud projects add-iam-policy-binding $PROJECT_ID --member=serviceAccount:$RUN_SA --role=roles/cloudsql.client
gcloud projects add-iam-policy-binding $PROJECT_ID --member=serviceAccount:$RUN_SA --role=roles/secretmanager.secretAccessor
gcloud storage buckets add-iam-policy-binding gs://$BUCKET --member=serviceAccount:$RUN_SA --role=roles/storage.objectAdmin
```

## 6. Shopify app for AkshayaVeda (read-only)

Shopify now makes new store apps in its **Dev Dashboard**, not in the store admin.

1. In AkshayaVeda's Shopify admin, click the store name, then **View Dev Dashboard** (or **Settings > Apps > Develop apps**).
2. **Create app > Start from Dev Dashboard**, name it `RP Meta Tool`.
3. Give it the **read_products** access scope only. Release the version, then install the app on the AkshayaVeda store.
4. Copy the app's **Client ID** and **Client secret** straight into Secret Manager, without pasting them anywhere else:

```bash
printf "Shopify Client ID: "; read -s X; echo; printf "%s" "$X" | gcloud secrets create SHOPIFY_TOKEN_AKSHAYAVEDA_CLIENT_ID --data-file=-
printf "Shopify Client secret: "; read -s X; echo; printf "%s" "$X" | gcloud secrets create SHOPIFY_TOKEN_AKSHAYAVEDA_CLIENT_SECRET --data-file=-
unset X
```

## 7. Deploy the app

```bash
git clone https://github.com/rishavpatwari/RP_Meta_Tool.git && cd RP_Meta_Tool

gcloud run deploy rp-meta-tool --source . --region=$REGION --allow-unauthenticated \
  --add-cloudsql-instances=$CONN \
  --memory=1Gi --cpu=1 --min-instances=0 --max-instances=3 --timeout=900 \
  --set-env-vars=NODE_ENV=production,TZ=Asia/Kolkata,STORAGE_DRIVER=gcs,GCS_BUCKET=$BUCKET,SHOPIFY_API_VERSION=2026-10,META_LIVE_ENABLED=0 \
  --set-secrets=DATABASE_URL=DATABASE_URL:latest,SESSION_SECRET=SESSION_SECRET:latest,CRON_SECRET=CRON_SECRET:latest,SEED_ADMIN_EMAIL=SEED_ADMIN_EMAIL:latest,SEED_ADMIN_PASSWORD=SEED_ADMIN_PASSWORD:latest,SHOPIFY_TOKEN_AKSHAYAVEDA_CLIENT_ID=SHOPIFY_TOKEN_AKSHAYAVEDA_CLIENT_ID:latest,SHOPIFY_TOKEN_AKSHAYAVEDA_CLIENT_SECRET=SHOPIFY_TOKEN_AKSHAYAVEDA_CLIENT_SECRET:latest
```

The first deploy builds the container (5 to 10 minutes). On every start the app applies database changes and adds the three brands, the 36 interest groups and your admin login if they're missing. At the end it prints the **Service URL**: that is the tool's address.

"allow-unauthenticated" only means the sign-in page can be reached from the internet. Everything else needs a login.

If you skipped step 6, leave the two `SHOPIFY_TOKEN_...` entries out of `--set-secrets` and add them later with `gcloud run services update rp-meta-tool --region=$REGION --update-secrets=...`.

## 8. First sign-in and Shopify sync

1. Open the Service URL and sign in with the admin email and password from step 4.
2. Open **AkshayaVeda > Settings**. Enter the store domain (`your-store.myshopify.com`) and, as the credentials name, `SHOPIFY_TOKEN_AKSHAYAVEDA`. It should say **found on server**.
3. Open **Products > Sync from Shopify now**.
4. Under **Team**, add logins for colleagues, then give each one a role in each brand's Settings.

## 9. Nightly Shopify sync

```bash
export URL=$(gcloud run services describe rp-meta-tool --region=$REGION --format='value(status.url)')
gcloud scheduler jobs create http rp-meta-nightly-sync --location=$REGION \
  --schedule="30 2 * * *" --time-zone="Asia/Kolkata" \
  --uri="$URL/api/cron/sync" --http-method=POST --headers="x-cron-secret=$CRON_SECRET"
```

This runs every night at 2:30 AM India time.

Optional, for changes within minutes: in the Shopify app, subscribe to the `products/create`, `products/update` and `products/delete` webhooks, sent to `SERVICE-URL/api/shopify/webhook/akshayaveda`. They are signed with the app's client secret, which the tool already has.

## 9b. AI ad copy with Gemini on Vertex AI

Gemini runs inside this same project and bill, and the app signs in as its own service account, so there is no key to type. Without these steps the app writes clearly labelled demo copy.

```bash
gcloud services enable aiplatform.googleapis.com
gcloud projects add-iam-policy-binding $PROJECT_ID --member=serviceAccount:$RUN_SA --role=roles/aiplatform.user
gcloud run services update rp-meta-tool --region=$REGION \
  --update-env-vars=AI_PROVIDER=gemini,GOOGLE_CLOUD_PROJECT=$PROJECT_ID,GOOGLE_CLOUD_LOCATION=global
```

- The model is `gemini-3.8-flash`. To change it, add `GEMINI_MODEL=...` to the same line. `AI_EFFORT` (`low`, `medium`, `high`) sets how hard it thinks; the default is `low`.
- `global` lets Google run the request in any of its regions, which gives the best availability. Set `GOOGLE_CLOUD_LOCATION=asia-south1` instead to keep requests in Mumbai, if the model is offered there.
- The cost shows on the same bill and counts toward the budget alert.

(Claude can still be used instead: store `ANTHROPIC_API_KEY` in Secret Manager, add it with `--update-secrets`, and set `AI_PROVIDER=claude`.)

## 9c. Ad Creative Studio link

See [CREATIVE-STUDIO-INTAKE.md](CREATIVE-STUDIO-INTAKE.md): one shared secret in Secret Manager, given to both services.

## 10. Later: switch on live Meta

The full steps, including the shared Dr Nourish and AkshayaVeda account, are in [META-SETUP.md](META-SETUP.md). In short: (everything still paused)

Only when you're ready to build real campaigns:

1. In Meta Business Settings, create a **system user**, give it the AkshayaVeda ad account, Facebook Page and pixel, and generate a token with `ads_management` and `ads_read`.
2. Store it: `printf "Meta token: "; read -s X; echo; printf "%s" "$X" | gcloud secrets create META_TOKEN_MAIN --data-file=-; unset X`
3. In the app, **Settings**: fill in the Page ID, Instagram ID and pixel ID, and link the ad account with token name `META_TOKEN_MAIN`.
4. Turn it on:

```bash
gcloud run services update rp-meta-tool --region=$REGION \
  --update-secrets=META_TOKEN_MAIN=META_TOKEN_MAIN:latest --update-env-vars=META_LIVE_ENABLED=1
```

Start with one ad set and one ad, check it in Ads Manager, and switch it on there.

## Updating the app later

From Cloud Shell, in the `RP_Meta_Tool` folder:

```bash
git pull
gcloud run deploy rp-meta-tool --source . --region=$REGION
```

This keeps every setting and key already on the service. Don't rerun the full step 7 command for an update: its `--set-env-vars` and `--set-secrets` replace the whole list, which would drop anything added later, such as the Gemini settings.

## Limits to know

- Uploads through the app are limited to about **32 MB per request** on Cloud Run; bigger videos should come in through the Drive import.
- A launch builds inside one request. Keep live launches to about 10 ad sets at a time until background launches are added.

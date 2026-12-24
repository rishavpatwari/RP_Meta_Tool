# Connecting your real Meta ad account

Dr Nourish and AkshayaVeda share one Meta ad account, **Dr. Nourish - IN** (`act_1038702262122111`), and each has its own Facebook Page and Instagram account. The tool handles that: link the same ad account to both brands, and give each brand its own Page, Instagram account and pixel.

**What switching on does, step by step**
- With the token saved, the tool **reads**: the dashboard shows real numbers, the Funds view shows the balance, and **Check Meta access** works. Nothing in Meta changes.
- Only after you also set `META_LIVE_ENABLED=1` can a launch **build** in Meta, and every campaign, ad set and ad is created **paused**. You switch them on yourself in Ads Manager.

## 1. Make a system user (Meta Business Settings)

Do this in the business portfolio that owns the shared ad account, at business.facebook.com → Settings.

1. **Users → System users → Add.** Name it `RP Meta Tool`, role **Employee**.
2. **Assign assets** to it:
   - **Ad account:** Dr. Nourish - IN (`1038702262122111`), with **Manage ad account** (full control). The tool needs this to read numbers and, later, to build paused campaigns.
   - **Pages:** the Dr Nourish Page and the AkshayaVeda Page, with permission to create ads.
   - **Instagram accounts:** both brands' accounts.
   - **Datasets (pixels):** each brand's pixel.
   - **Apps:** the app you'll pick in step 3, so the system user can make a token for it.
   If the AkshayaVeda Page or Instagram account belongs to a different business portfolio, that portfolio first shares it with this one (its Business Settings → Pages → Assign partners), or you move it in.
3. **Generate new token** on the system user. Meta asks for an app: pick your business's app, or create one at developers.facebook.com (type Business). Choose **Never** for expiry, and tick these permissions:
   - `ads_management`, `ads_read`, `business_management`
   - `pages_show_list`, `pages_read_engagement`
   - `instagram_basic`
4. Copy the token straight into the next step. Don't paste it into chat, email or the app.

## 2. Store the token (Cloud Shell or the Mac terminal)

```bash
gcloud config set project rp-meta-tool-2026
printf "Meta token: "; read -s X; echo; printf "%s" "$X" | gcloud secrets create META_TOKEN_MAIN --data-file=-; unset X
gcloud run services update rp-meta-tool --region=asia-south1 --update-secrets=META_TOKEN_MAIN=META_TOKEN_MAIN:latest
```

`read -s` hides the token as you type. These lines work in both zsh (the Mac default) and bash. To replace it later, use `gcloud secrets versions add META_TOKEN_MAIN --data-file=-` instead of `create`, then run the `update` line again.

## 3. Tell the tool which Page and Instagram belong to which brand

For **AkshayaVeda > Settings**, then again for **Dr Nourish > Settings**:

1. **Facebook Page ID**, **Instagram account ID** and **Pixel ID** for that brand. In Business Settings: Accounts → Pages (or Instagram accounts) → click the item, and the ID shows at the top. The pixel's ID is in Events Manager.
2. **Meta ad accounts → Link account:** ad account ID `1038702262122111`, name `Dr. Nourish - IN`, token name `META_TOKEN_MAIN`. Enter exactly the same in both brands; the tool keeps one account and shows it as shared.
3. Press **Check Meta access**. It lists the account, Page, Instagram account and pixel the token can see, or says what's missing.

## 4. How the dashboard splits the shared account by brand

For each campaign, in this order:
1. The Facebook Page or Instagram account its ads run from (the strongest sign).
2. The brand code at the start of the campaign name, such as `AV | …` or `DN | …`. Campaigns this tool builds always start with the code.
3. The brand's name inside the campaign name, such as "Dr Nourish".

Campaigns that match none of these show under **Not matched to a brand**, so nothing is guessed.

## 5. Later: allow launches (still paused)

Only when you decide to:

```bash
gcloud run services update rp-meta-tool --region=asia-south1 --update-env-vars=META_LIVE_ENABLED=1
```

Building a live launch needs a brand admin, and the planner first asks Meta to check everything without creating anything.

## If Check Meta access says "Invalid application ID (code 190)"

The tool sends only the token (no app ID or app secret), so this error means Meta could not match the saved value to a working app. Run these in Terminal. None of them prints the token.

1. Does the saved token work on its own?
   ```bash
   gcloud config set project rp-meta-tool-2026
   gcloud secrets versions access latest --secret=META_TOKEN_MAIN | cut -c1-3   # should print EAA
   curl -s -H "Authorization: Bearer $(gcloud secrets versions access latest --secret=META_TOKEN_MAIN)" "https://graph.facebook.com/v23.0/me?fields=id,name"
   ```
   A good token prints the system user's ID and name (rp-ads-tool).
2. If step 1 shows the same error, or the first line isn't `EAA`, the saved value isn't the system user token. In Business Settings > Users > System users > rp-ads-tool > Generate new token, make a fresh one (same app, never expires, the six permissions), then save it as a new version:
   ```bash
   printf "Paste the token, then Enter: "; read -s T; echo
   printf %s "$T" | gcloud secrets versions add META_TOKEN_MAIN --data-file=-; unset T
   ```
3. Either way, point the service at the newest version (a new revision reads `latest` when it starts):
   ```bash
   gcloud run services update rp-meta-tool --region=asia-south1 --update-secrets=META_TOKEN_MAIN=META_TOKEN_MAIN:latest
   ```
4. Press **Check Meta access** again.

If step 1 works but the tool still shows the error, the app the token was made for may be restricted: open it in the Meta developer site and check its status.

# Sending images from Ad Creative Studio to RP Meta Tool

RP Meta Tool's side is built. Ad Creative Studio needs one step added: after an image passes its quality check, send it here. Each image then waits on the product page under **New from Creative Studio**, grouped by route, until someone moves it into the asset library. Nothing reaches Meta from this.

## Address

`POST https://rp-meta-tool-946506799654.asia-south1.run.app/api/intake/creative-studio`

## Proving it's the studio

Both tools share one secret, `CREATIVE_STUDIO_SECRET`, kept in Secret Manager in the same Google Cloud project (rp-meta-tool-2026). Every request carries:

| Header | Value |
| --- | --- |
| `content-type` | `application/json` |
| `x-rpm-timestamp` | current time in Unix seconds |
| `x-rpm-signature` | `sha256=` + hex HMAC-SHA256 of `"<timestamp>.<raw JSON body>"` with the secret |

Requests more than 5 minutes old (or ahead) are refused, so a copied request can't be replayed.

## Body

```json
{
  "brand": "akshayaveda",
  "product": { "shopifyId": "gid://shopify/Product/1234567890", "handle": "gymnema-mulberry-chai", "title": "Gymnema Mulberry Chai" },
  "externalId": "studio-image-8f2c1",
  "route": "Before-after",
  "language": "Hindi",
  "title": "Gymnema chai, before-after, v3",
  "image": { "base64": "<PNG, JPEG or WebP as base64>", "mimeType": "image/png", "fileName": "gymnema-before-after-v3.png" },
  "details": { "referenceAd": "Competitor reel, 12 Dec", "referenceUrl": "https://…", "qualityScore": 8.7, "size": "4:5" }
}
```

- `brand` is the tool's brand slug (`akshayaveda`, `dr-nourish`, `pepzyde-plus`), or send `shopDomain` (`xaevtr-f1.myshopify.com`) instead.
- `product`: send the Shopify product id whenever you have it. Both tools read the same Shopify store, so the id matches exactly. Without it the tool tries the handle, then an exact title. Images it can't match wait on the **Inbox** tab for someone to pick the product.
- `externalId` must be unique per image in the studio. Sending the same id again is ignored (safe to retry).
- `route` is the route name shown on the inbox, used to filter launches and compare routes on the dashboard.
- `details` is shown on the card as text only (up to 2,000 characters per value). Links in it are not opened.
- Image limit: 20 MB.

## Answers

| Status | Meaning |
| --- | --- |
| 201 | Stored. `matched` says whether the product was found. |
| 200 | Already received (same `externalId`). |
| 400 | Something in the body is wrong; `error` says what. |
| 401 | Signature or timestamp is wrong. |
| 404 | Unknown brand, or the intake isn't switched on (no secret on the server). |

## Example sender (Node / Next.js server code)

```ts
import crypto from 'node:crypto';

export async function sendToRpMetaTool(input: {
  brand: string; shopifyProductId?: string; handle?: string; title?: string;
  externalId: string; route: string; language?: string; image: Buffer; mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  details?: Record<string, string | number | null>;
}) {
  const body = JSON.stringify({
    brand: input.brand,
    product: { shopifyId: input.shopifyProductId, handle: input.handle, title: input.title },
    externalId: input.externalId,
    route: input.route,
    language: input.language,
    image: { base64: input.image.toString('base64'), mimeType: input.mimeType },
    details: input.details
  });
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = 'sha256=' + crypto.createHmac('sha256', process.env.RP_META_TOOL_SECRET!).update(`${ts}.${body}`).digest('hex');
  const res = await fetch(`${process.env.RP_META_TOOL_URL}/api/intake/creative-studio`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-rpm-timestamp': ts, 'x-rpm-signature': sig },
    body
  });
  if (!res.ok) throw new Error(`RP Meta Tool refused the image: ${res.status} ${await res.text()}`);
  return res.json() as Promise<{ id: string; duplicate: boolean; matched: boolean | null }>;
}
```

## Turning it on

```bash
# Once, in Cloud Shell or the Mac terminal, project rp-meta-tool-2026
openssl rand -hex 32 | tr -d '\n' | gcloud secrets create CREATIVE_STUDIO_SECRET --data-file=-
gcloud run services update rp-meta-tool --region=asia-south1 --update-secrets=CREATIVE_STUDIO_SECRET=CREATIVE_STUDIO_SECRET:latest
# Ad Creative Studio's service (use its real service name):
gcloud run services update STUDIO-SERVICE --region=asia-south1 \
  --update-secrets=RP_META_TOOL_SECRET=CREATIVE_STUDIO_SECRET:latest \
  --update-env-vars=RP_META_TOOL_URL=https://rp-meta-tool-946506799654.asia-south1.run.app
```

Nobody needs to see or type the secret: both services read it from Secret Manager.

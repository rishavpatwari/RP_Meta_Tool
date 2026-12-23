import crypto from 'node:crypto';
import { z } from 'zod';

/**
 * How Ad Creative Studio sends images to this tool. Pure helpers, unit-tested.
 *
 * POST /api/intake/creative-studio
 *   x-rpm-timestamp: unix seconds
 *   x-rpm-signature: sha256=<hex HMAC-SHA256 of "<timestamp>.<raw body>" with CREATIVE_STUDIO_SECRET>
 * Requests older or newer than 5 minutes are refused, so a captured request can't be replayed later.
 */

export const MAX_INTAKE_IMAGE_BYTES = 20 * 1024 * 1024;
export const SIGNATURE_WINDOW_SECONDS = 300;

export function signIntake(secret: string, timestamp: string, rawBody: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex')}`;
}

export function verifyIntake(opts: { secret: string; timestamp: string | null; signature: string | null; rawBody: string; now?: number }): { ok: true } | { ok: false; reason: string } {
  const { secret, timestamp, signature, rawBody } = opts;
  if (!secret || secret.length < 32) return { ok: false, reason: 'Intake is not set up on this server' };
  if (!timestamp || !/^\d{9,12}$/.test(timestamp)) return { ok: false, reason: 'Missing timestamp' };
  const now = Math.floor((opts.now ?? Date.now()) / 1000);
  if (Math.abs(now - Number(timestamp)) > SIGNATURE_WINDOW_SECONDS) return { ok: false, reason: 'Timestamp too old or too far ahead' };
  if (!signature) return { ok: false, reason: 'Missing signature' };
  const expected = Buffer.from(signIntake(secret, timestamp, rawBody));
  const got = Buffer.from(signature.trim());
  if (expected.length !== got.length || !crypto.timingSafeEqual(expected, got)) return { ok: false, reason: 'Bad signature' };
  return { ok: true };
}

const detailValue = z.union([z.string().max(2000), z.number(), z.null()]);

export const intakeSchema = z
  .object({
    /** Brand slug in this tool, e.g. "akshayaveda" */
    brand: z.string().max(60).optional(),
    /** Or the brand's Shopify domain, e.g. "xaevtr-f1.myshopify.com" */
    shopDomain: z.string().max(200).optional(),
    product: z.object({
      shopifyId: z.union([z.string().max(100), z.number()]).optional(),
      handle: z.string().max(255).optional(),
      title: z.string().max(255).optional()
    }),
    /** The studio's own id for this image; sending the same id again is ignored. */
    externalId: z.string().min(1).max(200),
    route: z.string().min(1).max(120),
    language: z.string().max(40).optional(),
    title: z.string().max(200).optional(),
    image: z.object({
      base64: z.string().min(10),
      mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
      fileName: z.string().max(200).optional()
    }),
    /** Shown on the inbox card as text, e.g. referenceAd, referenceUrl, qualityScore, prompt notes. */
    details: z.record(z.string().max(60), detailValue).optional()
  })
  .refine(v => v.brand || v.shopDomain, { message: 'Give brand or shopDomain' });

export type IntakePayload = z.infer<typeof intakeSchema>;

/** Accepts "gid://shopify/Product/123", "123" or 123. */
export function productGid(id: string | number | undefined): string | null {
  if (id === undefined || id === null || id === '') return null;
  const s = String(id).trim();
  if (/^gid:\/\/shopify\/Product\/\d+$/.test(s)) return s;
  if (/^\d+$/.test(s)) return `gid://shopify/Product/${s}`;
  return null;
}

export type MatchableProduct = { id: string; shopifyId: string; handle: string; title: string };

/** Shopify id first, then handle, then exact title (ignoring case). Null when nothing matches for sure. */
export function matchProduct(ref: IntakePayload['product'], products: MatchableProduct[]): MatchableProduct | null {
  const gid = productGid(ref.shopifyId);
  if (gid) {
    const p = products.find(x => x.shopifyId === gid);
    if (p) return p;
  }
  if (ref.handle) {
    const p = products.find(x => x.handle === ref.handle!.trim());
    if (p) return p;
  }
  if (ref.title) {
    const t = ref.title.trim().toLowerCase();
    const hits = products.filter(x => x.title.trim().toLowerCase() === t);
    if (hits.length === 1) return hits[0];
  }
  return null;
}

export function describeProductRef(ref: IntakePayload['product']): string {
  return [ref.title, ref.handle && `handle ${ref.handle}`, ref.shopifyId !== undefined && `id ${ref.shopifyId}`].filter(Boolean).join(', ').slice(0, 300);
}

/** Decodes base64 (plain or data: URL) and checks the bytes really are the image type claimed. */
export function decodeImage(img: IntakePayload['image']): Buffer {
  const b64 = img.base64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  const data = Buffer.from(b64, 'base64');
  if (!data.length) throw new Error('Empty image');
  if (data.length > MAX_INTAKE_IMAGE_BYTES) throw new Error('Image larger than 20 MB');
  const png = data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const jpg = data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  const webp = data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP';
  const ok = (img.mimeType === 'image/png' && png) || (img.mimeType === 'image/jpeg' && jpg) || (img.mimeType === 'image/webp' && webp);
  if (!ok) throw new Error(`The file is not a real ${img.mimeType.replace('image/', '').toUpperCase()}`);
  return data;
}

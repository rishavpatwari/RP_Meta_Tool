import { and, eq, inArray, isNull } from 'drizzle-orm';
import sharp from 'sharp';
import { db } from '@/db';
import { brands, creativeInbox, products } from '@/db/schema';
import { audit } from '@/lib/audit';
import { detectAspect } from '@/lib/media';
import { assetKey, getStorage, sha256 } from '@/lib/storage';
import { decodeImage, describeProductRef, matchProduct, type IntakePayload } from '@/lib/intake';
import { createAsset } from './assets';

type Brand = typeof brands.$inferSelect;

export async function findBrandForIntake(p: IntakePayload): Promise<Brand | null> {
  if (p.brand) {
    const [b] = await db.select().from(brands).where(eq(brands.slug, p.brand.trim().toLowerCase())).limit(1);
    if (b) return b;
  }
  if (p.shopDomain) {
    const [b] = await db.select().from(brands).where(eq(brands.shopifyDomain, p.shopDomain.trim().toLowerCase())).limit(1);
    if (b) return b;
  }
  return null;
}

/** Stores one image from Ad Creative Studio in the brand's inbox. A resend with the same externalId changes nothing. */
export async function receiveFromStudio(p: IntakePayload) {
  const brand = await findBrandForIntake(p);
  if (!brand) throw Object.assign(new Error('Unknown brand'), { status: 404 });
  const [existing] = await db
    .select({ id: creativeInbox.id, status: creativeInbox.status })
    .from(creativeInbox)
    .where(and(eq(creativeInbox.brandId, brand.id), eq(creativeInbox.source, 'creative-studio'), eq(creativeInbox.externalId, p.externalId)))
    .limit(1);
  if (existing) return { id: existing.id, duplicate: true, matched: null as boolean | null, status: existing.status };

  const data = decodeImage(p.image);
  const meta = await sharp(data, { failOn: 'error' }).metadata();
  const size = meta.width && meta.height ? { width: meta.width, height: meta.height } : null;
  const list = await db
    .select({ id: products.id, shopifyId: products.shopifyId, handle: products.handle, title: products.title })
    .from(products)
    .where(and(eq(products.brandId, brand.id), isNull(products.removedAt)));
  const product = matchProduct(p.product, list);
  const hash = sha256(data);
  const ext = p.image.mimeType === 'image/png' ? 'png' : p.image.mimeType === 'image/webp' ? 'webp' : 'jpg';
  const key = assetKey(brand.slug, hash, `x.${ext}`);
  await getStorage().put(key, data, p.image.mimeType);
  const [row] = await db
    .insert(creativeInbox)
    .values({
      brandId: brand.id,
      productId: product?.id ?? null,
      productRef: describeProductRef(p.product) || null,
      externalId: p.externalId,
      source: 'creative-studio',
      route: p.route.trim(),
      language: p.language?.trim() || null,
      title: p.title?.trim() || null,
      storageKey: key,
      mimeType: p.image.mimeType,
      bytes: data.length,
      width: size?.width ?? null,
      height: size?.height ?? null,
      aspect: detectAspect(size),
      sha256: hash,
      details: p.details ?? {}
    })
    .onConflictDoNothing()
    .returning({ id: creativeInbox.id });
  if (!row) return { id: null, duplicate: true, matched: null, status: 'new' as const };
  await audit({ brandId: brand.id, action: 'studio_intake', entityType: 'inbox', entityId: row.id, detail: { route: p.route, matched: Boolean(product), externalId: p.externalId } });
  return { id: row.id, duplicate: false, matched: Boolean(product), status: 'new' as const };
}

/** Moves picked inbox images into the asset library as Drafts, keeping route and language. */
export async function acceptInbox(brand: Brand, ids: string[], userId: string) {
  if (!ids.length) return { accepted: 0, needsProduct: 0 };
  const rows = await db
    .select()
    .from(creativeInbox)
    .where(and(eq(creativeInbox.brandId, brand.id), inArray(creativeInbox.id, ids), eq(creativeInbox.status, 'new')));
  let accepted = 0;
  let needsProduct = 0;
  for (const r of rows) {
    if (!r.productId) {
      needsProduct++;
      continue;
    }
    const data = await getStorage().get(r.storageKey);
    if (!data) continue;
    const detailText = Object.entries(r.details)
      .filter(([, v]) => v !== null && v !== '')
      .map(([k, v]) => `${k}: ${v}`)
      .join(' · ')
      .slice(0, 1500);
    const res = await createAsset({
      brand,
      data,
      fileName: `studio-${r.id}.${r.mimeType === 'image/png' ? 'png' : r.mimeType === 'image/webp' ? 'webp' : 'jpg'}`,
      mimeType: r.mimeType,
      title: r.title || `${r.route}${r.language ? ` · ${r.language}` : ''}`,
      productId: r.productId,
      language: r.language,
      route: r.route,
      source: 'creative-studio',
      externalRef: `creative-studio:${r.externalId}`,
      notes: detailText || null,
      userId
    });
    await db.update(creativeInbox).set({ status: 'accepted', assetId: res.asset.id, decidedBy: userId, decidedAt: new Date() }).where(eq(creativeInbox.id, r.id));
    accepted++;
  }
  await audit({ userId, brandId: brand.id, action: 'studio_accept', entityType: 'inbox', detail: { ids, accepted, needsProduct } });
  return { accepted, needsProduct };
}

export async function dismissInbox(brand: Brand, ids: string[], userId: string) {
  if (!ids.length) return 0;
  const r = await db
    .update(creativeInbox)
    .set({ status: 'dismissed', decidedBy: userId, decidedAt: new Date() })
    .where(and(eq(creativeInbox.brandId, brand.id), inArray(creativeInbox.id, ids), eq(creativeInbox.status, 'new')))
    .returning({ id: creativeInbox.id });
  await audit({ userId, brandId: brand.id, action: 'studio_dismiss', entityType: 'inbox', detail: { ids, count: r.length } });
  return r.length;
}

export async function assignInboxProduct(brand: Brand, ids: string[], productId: string, userId: string) {
  const [p] = await db.select({ id: products.id }).from(products).where(and(eq(products.id, productId), eq(products.brandId, brand.id))).limit(1);
  if (!p) throw new Error('Pick a product of this brand');
  const r = await db
    .update(creativeInbox)
    .set({ productId })
    .where(and(eq(creativeInbox.brandId, brand.id), inArray(creativeInbox.id, ids), eq(creativeInbox.status, 'new')))
    .returning({ id: creativeInbox.id });
  await audit({ userId, brandId: brand.id, action: 'studio_assign', entityType: 'inbox', detail: { ids, productId } });
  return r.length;
}

/** New inbox images grouped by route, newest first inside each group. */
export function groupByRoute<T extends { route: string; createdAt: Date }>(rows: T[]): Array<{ route: string; items: T[] }> {
  const m = new Map<string, T[]>();
  for (const r of rows) m.set(r.route, [...(m.get(r.route) ?? []), r]);
  return [...m.entries()]
    .map(([route, items]) => ({ route, items: items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()) }))
    .sort((a, b) => b.items[0].createdAt.getTime() - a.items[0].createdAt.getTime());
}

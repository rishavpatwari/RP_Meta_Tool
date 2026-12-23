import { and, eq, isNull, notInArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import { brands, products, syncRuns } from '@/db/schema';
import { fetchAllProducts, fetchProduct, getCreds, mapProduct, normalizeShopDomain, type MappedProduct } from '../shopify';

type Brand = typeof brands.$inferSelect;

/** Writes Shopify's fields only; the ad-only fields (claims, codes, notes) are never overwritten. */
async function upsertProduct(brandId: string, m: MappedProduct) {
  const now = new Date();
  const shopifyCols = {
    handle: m.handle,
    title: m.title,
    descriptionHtml: m.descriptionHtml,
    productType: m.productType,
    vendor: m.vendor,
    tags: m.tags,
    shopifyStatus: m.shopifyStatus,
    onlineUrl: m.onlineUrl,
    priceMin: m.priceMin,
    priceMax: m.priceMax,
    compareAtMax: m.compareAtMax,
    currency: m.currency,
    featuredImageUrl: m.featuredImageUrl,
    images: m.images,
    variants: m.variants,
    shopifyUpdatedAt: m.shopifyUpdatedAt,
    syncedAt: now,
    removedAt: null,
    updatedAt: now
  };
  const [row] = await db
    .insert(products)
    .values({ brandId, shopifyId: m.shopifyId, ...shopifyCols })
    .onConflictDoUpdate({ target: [products.brandId, products.shopifyId], set: shopifyCols })
    .returning({ id: products.id, inserted: sql<boolean>`(xmax = 0)` });
  return { id: row.id, created: !!row.inserted };
}

/** Full read-only sync of one brand's Shopify catalog. Products missing from Shopify are flagged, not deleted. */
export async function syncBrandCatalog(brand: Brand) {
  const [run] = await db.insert(syncRuns).values({ brandId: brand.id, kind: 'shopify_full' }).returning();
  const counts = { seen: 0, created: 0, updated: 0, removed: 0 };
  try {
    const creds = await getCreds(brand);
    if (!creds) throw new Error(`${brand.name}: Shopify store or credentials are not set up yet`);
    const seenIds: string[] = [];
    for await (const node of fetchAllProducts(creds)) {
      const m = mapProduct(node, normalizeShopDomain(brand.shopifyDomain ?? ''));
      const r = await upsertProduct(brand.id, m);
      seenIds.push(m.shopifyId);
      counts.seen++;
      if (r.created) counts.created++;
      else counts.updated++;
    }
    if (seenIds.length) {
      const removed = await db
        .update(products)
        .set({ removedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(products.brandId, brand.id), isNull(products.removedAt), notInArray(products.shopifyId, seenIds)))
        .returning({ id: products.id });
      counts.removed = removed.length;
    }
    await db.update(syncRuns).set({ finishedAt: new Date(), ok: true, counts }).where(eq(syncRuns.id, run.id));
    return counts;
  } catch (err) {
    await db
      .update(syncRuns)
      .set({ finishedAt: new Date(), ok: false, counts, error: (err as Error).message.slice(0, 2000) })
      .where(eq(syncRuns.id, run.id));
    throw err;
  }
}

/** Called from the Shopify webhook: re-reads one product, or flags it as removed. */
export async function syncOneProduct(brand: Brand, gid: string, deleted: boolean) {
  if (deleted) {
    await db
      .update(products)
      .set({ removedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(products.brandId, brand.id), eq(products.shopifyId, gid)));
    return { removed: true };
  }
  const creds = await getCreds(brand);
  if (!creds) throw new Error('Shopify not set up');
  const node = await fetchProduct(creds, gid);
  if (!node) return syncOneProduct(brand, gid, true);
  await upsertProduct(brand.id, mapProduct(node, normalizeShopDomain(brand.shopifyDomain ?? '')));
  return { removed: false };
}

export async function catalogStats(brandId: string) {
  const [r] = await db
    .select({
      total: sql<number>`count(*)::int`,
      advertise: sql<number>`count(*) filter (where ${products.advertise})::int`,
      removed: sql<number>`count(*) filter (where ${products.removedAt} is not null)::int`,
      noClaims: sql<number>`count(*) filter (where ${products.advertise} and cardinality(${products.claimsToTest}) = 0)::int`
    })
    .from(products)
    .where(eq(products.brandId, brandId));
  return r;
}

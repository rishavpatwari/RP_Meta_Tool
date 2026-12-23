import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { db } from '@/db';
import { assets, brands, copyVariants, products } from '@/db/schema';
import { audit } from '@/lib/audit';
import { htmlToText } from '@/lib/shopify';
import { getStorage } from '@/lib/storage';
import { copyWriter, draftCount, MAX_DRAFTS_PER_REQUEST, type ProductBrief } from '@/lib/ai/copywriter';
import { preparePhoto, renderAdImage } from '@/lib/creative/render';
import { ctaLabel, formatPrice, resolveColors, LAYOUT_KEYS, SIZE_KEYS, type LayoutKey, type SizeKey } from '@/lib/creative/templates';
import { createAsset } from './assets';

type Brand = typeof brands.$inferSelect;
type Product = typeof products.$inferSelect;

async function loadProduct(brand: Brand, productId: string): Promise<Product> {
  const [p] = await db.select().from(products).where(and(eq(products.id, productId), eq(products.brandId, brand.id))).limit(1);
  if (!p) throw new Error('Product not found');
  return p;
}

export function briefOf(p: Product): ProductBrief {
  return {
    title: p.title,
    description: htmlToText(p.descriptionHtml),
    price: formatPrice(p.priceMin, p.currency),
    compareAt: formatPrice(p.compareAtMax, p.currency),
    heroIngredients: p.heroIngredients,
    claimsToTest: p.claimsToTest,
    audienceNotes: p.audienceNotes,
    url: p.onlineUrl
  };
}

// ---------------------------------------------------------------- copy

export type CopyOptions = { languages: string[]; angles: string[]; perAngle: number; offer?: string; notes?: string };

export async function generateCopy(brand: Brand, productId: string, opts: CopyOptions, userId: string | null) {
  const p = await loadProduct(brand, productId);
  if (!opts.languages.length || !opts.angles.length) throw new Error('Pick at least one language and one angle');
  const perAngle = Math.max(1, Math.min(3, Math.floor(opts.perAngle || 1)));
  const req = { brandName: brand.name, voice: brand.voice, product: briefOf(p), languages: opts.languages, angles: opts.angles, perAngle, offer: opts.offer, notes: opts.notes };
  if (draftCount(req) > MAX_DRAFTS_PER_REQUEST) throw new Error(`That asks for ${draftCount(req)} drafts. Pick fewer languages or angles (${MAX_DRAFTS_PER_REQUEST} at most at once).`);
  const writer = copyWriter();
  const drafts = await writer.writeCopy(req);
  const source = writer.kind === 'claude' ? 'ai' : 'ai-demo';
  if (drafts.length) {
    await db.insert(copyVariants).values(
      drafts.map(d => ({
        brandId: brand.id,
        productId: p.id,
        angle: d.angle,
        language: d.language,
        primaryText: d.primaryText,
        headline: d.headline,
        description: d.description,
        cta: d.cta,
        backTranslation: d.backTranslation,
        claims: d.claimsUsed,
        source,
        status: 'draft' as const,
        createdBy: userId
      }))
    );
  }
  await audit({ userId, brandId: brand.id, action: 'ai_copy', entityType: 'product', entityId: p.id, detail: { writer: writer.kind, drafts: drafts.length, languages: opts.languages, angles: opts.angles } });
  return { added: drafts.length, writer: writer.kind };
}

/** Fills only the empty ad fields of a product from its Shopify description. */
export async function suggestProductFields(brand: Brand, productId: string, userId: string | null) {
  const p = await loadProduct(brand, productId);
  const writer = copyWriter();
  const s = await writer.suggestFields(brand.name, briefOf(p));
  const set: Partial<Product> = {};
  if (!p.heroIngredients.length && s.heroIngredients.length) set.heroIngredients = s.heroIngredients;
  if (!p.audienceNotes && s.audienceNotes) set.audienceNotes = s.audienceNotes;
  if (!p.claimsToTest.length && s.claimsToTest.length) set.claimsToTest = s.claimsToTest;
  const filled = Object.keys(set);
  if (filled.length) await db.update(products).set({ ...set, updatedAt: new Date() }).where(eq(products.id, p.id));
  await audit({ userId, brandId: brand.id, action: 'ai_fields', entityType: 'product', entityId: p.id, detail: { writer: writer.kind, filled } });
  return { filled, writer: writer.kind };
}

// ---------------------------------------------------------------- images

export type ImageOptions = {
  /** 'shopify:<image id>' or 'asset:<asset id>'; empty means the product's first Shopify photo. */
  photo?: string;
  layouts: LayoutKey[];
  sizes: SizeKey[];
  language: string;
  headline?: string;
  subline?: string;
  offer?: string;
  benefits?: string[];
  cta?: string;
  angle?: string;
};

const ALLOWED_PHOTO_HOSTS = /(^|\.)cdn\.shopify\.com$|(^|\.)shopify\.com$|\.myshopify\.com$/;

async function photoBytes(brand: Brand, p: Product, ref: string | undefined): Promise<Buffer | null> {
  if (ref?.startsWith('asset:')) {
    const [a] = await db
      .select()
      .from(assets)
      .where(and(eq(assets.id, ref.slice(6)), eq(assets.brandId, brand.id), eq(assets.kind, 'image')))
      .limit(1);
    if (!a) throw new Error('That photo is not in this brand\u2019s library');
    return getStorage().get(a.storageKey);
  }
  const img = ref?.startsWith('shopify:') ? p.images.find(i => i.id === ref.slice(8)) : p.images[0];
  if (!img) return null;
  const url = new URL(img.url);
  if (url.protocol !== 'https:' || !ALLOWED_PHOTO_HOSTS.test(url.hostname)) throw new Error('Product photos must come from Shopify');
  url.searchParams.set('width', '1400');
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`Could not download the product photo (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

/** Newest headline written for this product and language, used when the form leaves the headline empty. */
async function latestHeadline(productId: string, language: string): Promise<string | null> {
  const rows = await db
    .select({ headline: copyVariants.headline, status: copyVariants.status })
    .from(copyVariants)
    .where(and(eq(copyVariants.productId, productId), eq(copyVariants.language, language)))
    .orderBy(desc(copyVariants.updatedAt))
    .limit(20);
  const best = rows.find(r => r.status === 'approved' && r.headline) ?? rows.find(r => r.headline && r.status !== 'retired');
  return best?.headline ?? null;
}

export async function generateImages(brand: Brand, productId: string, opts: ImageOptions, userId: string | null) {
  const p = await loadProduct(brand, productId);
  const layouts = opts.layouts.filter(l => (LAYOUT_KEYS as string[]).includes(l));
  const sizes = opts.sizes.filter(s => (SIZE_KEYS as string[]).includes(s));
  if (!layouts.length || !sizes.length) throw new Error('Pick at least one layout and one size');
  const data = await photoBytes(brand, p, opts.photo);
  const photo = data ? await preparePhoto(data) : null;
  const headline = opts.headline?.trim() || (await latestHeadline(p.id, opts.language)) || p.title;
  const benefits = opts.benefits?.filter(Boolean).length ? opts.benefits.filter(Boolean) : p.claimsToTest.slice(0, 3).length ? p.claimsToTest.slice(0, 3) : p.heroIngredients.slice(0, 3);
  const colors = resolveColors(brand.colors);

  let added = 0;
  let duplicates = 0;
  for (const layout of layouts)
    for (const size of sizes) {
      const jpg = await renderAdImage({
        layout,
        size,
        brandName: brand.name,
        headline,
        subline: opts.subline?.trim() || undefined,
        offer: opts.offer?.trim() || undefined,
        benefits,
        price: formatPrice(p.priceMin, p.currency),
        compareAt: formatPrice(p.compareAtMax, p.currency),
        cta: ctaLabel(opts.cta || 'ORDER_NOW', opts.language),
        colors,
        photo
      });
      const r = await createAsset({
        brand,
        data: jpg,
        fileName: `${p.handle}-${layout}-${size.replace(':', 'x')}-${opts.language.toLowerCase()}.jpg`,
        mimeType: 'image/jpeg',
        title: `${p.title} · ${layout} · ${size} · ${opts.language}`,
        productId: p.id,
        angle: opts.angle || null,
        language: opts.language,
        source: 'template',
        notes: `Made from template "${layout}" with headline: ${headline}`,
        userId
      });
      if (r.duplicate) duplicates++;
      else added++;
    }
  await audit({ userId, brandId: brand.id, action: 'ai_images', entityType: 'product', entityId: p.id, detail: { layouts, sizes, language: opts.language, added, duplicates } });
  return { added, duplicates, hadPhoto: Boolean(photo) };
}

// ---------------------------------------------------------------- whole catalog

/** Products marked "advertise" that have no AI drafts yet, highest priority first. */
export async function productsNeedingDrafts(brand: Brand, limit: number) {
  const ads = await db
    .select()
    .from(products)
    .where(and(eq(products.brandId, brand.id), eq(products.advertise, true), isNull(products.removedAt)))
    .orderBy(desc(products.priority), products.title);
  if (!ads.length) return { todo: [] as Product[], remaining: 0 };
  const withAi = await db
    .selectDistinct({ productId: copyVariants.productId })
    .from(copyVariants)
    .where(and(eq(copyVariants.brandId, brand.id), inArray(copyVariants.source, ['ai', 'ai-demo']), inArray(copyVariants.productId, ads.map(a => a.id))));
  const done = new Set(withAi.map(r => r.productId));
  const pending = ads.filter(a => !done.has(a.id));
  return { todo: pending.slice(0, limit), remaining: Math.max(0, pending.length - limit) };
}

export async function generateForCatalog(brand: Brand, userId: string | null, limit = 3) {
  const { todo, remaining } = await productsNeedingDrafts(brand, limit);
  const languages = brand.languages.length ? brand.languages.slice(0, 3) : ['English'];
  const angles = ['Ingredients', 'Daily ritual'];
  const results: { product: string; copy: number; images: number; error?: string }[] = [];
  for (const p of todo) {
    try {
      const c = await generateCopy(brand, p.id, { languages, angles, perAngle: 1 }, userId);
      let images = 0;
      for (const language of languages) {
        const r = await generateImages(brand, p.id, { layouts: ['hero'], sizes: ['4:5', '9:16'], language }, userId);
        images += r.added;
      }
      results.push({ product: p.title, copy: c.added, images });
    } catch (err) {
      results.push({ product: p.title, copy: 0, images: 0, error: (err as Error).message });
    }
  }
  return { results, remaining };
}

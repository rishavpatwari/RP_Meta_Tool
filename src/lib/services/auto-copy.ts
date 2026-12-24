import crypto from 'node:crypto';
import { and, asc, desc, eq, inArray, isNull, ne, or } from 'drizzle-orm';
import { db } from '@/db';
import { brands, copyVariants, products } from '@/db/schema';
import { audit } from '@/lib/audit';
import { copyWriter } from '@/lib/ai/copywriter';
import { checkWording } from '@/lib/warnings';
import { briefOf } from './generate';

type Brand = typeof brands.$inferSelect;
type Product = typeof products.$inferSelect;

/**
 * Five angles that work for any product, so the 5 texts really differ.
 * Each becomes one primary text, one headline and one description.
 */
export const AUTO_ANGLES = ['Main benefit', 'Price and offer', 'Taste and daily use', 'For the family', 'What is inside'];
export const AUTO_SOURCE = 'ai-auto';

/** The product facts the texts are written from; when any of them changes, the texts are written again. */
export function autoCopyHash(p: Pick<Product, 'title' | 'descriptionHtml' | 'priceMin' | 'compareAtMax' | 'heroIngredients' | 'claimsToTest' | 'audienceNotes'>, languages: string[]) {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify([p.title, p.descriptionHtml, p.priceMin, p.compareAtMax, p.heroIngredients, p.claimsToTest, p.audienceNotes, [...languages].sort()]))
    .digest('hex')
    .slice(0, 24);
}

export type AutoCopy = {
  id: string;
  language: string;
  angle: string | null;
  primaryText: string;
  headline: string;
  description: string;
  status: string;
  warnings: string[];
};

async function currentAuto(brand: Brand, productId: string, language?: string): Promise<AutoCopy[]> {
  const rows = await db
    .select()
    .from(copyVariants)
    .where(
      and(
        eq(copyVariants.brandId, brand.id),
        eq(copyVariants.productId, productId),
        eq(copyVariants.source, AUTO_SOURCE),
        ne(copyVariants.status, 'retired'),
        language ? eq(copyVariants.language, language) : undefined
      )
    )
    .orderBy(asc(copyVariants.createdAt));
  return rows.map(r => ({
    id: r.id,
    language: r.language,
    angle: r.angle,
    primaryText: r.primaryText,
    headline: r.headline,
    description: r.description,
    status: r.status,
    warnings: checkWording(`${r.primaryText}\n${r.headline}\n${r.description}`, brand.warningWords).map(w => `${w.term}: ${w.reason}`)
  }));
}

/**
 * Makes sure the product has its 5 automatic texts in each language, written from its current
 * Shopify facts. Texts with risky health wording wait in review; the rest are approved and ready.
 * Older automatic texts are retired (kept, not deleted) when the product changes.
 */
export async function ensureAutoCopy(brand: Brand, productId: string, opts: { languages?: string[]; force?: boolean; userId?: string | null } = {}) {
  const [p] = await db.select().from(products).where(and(eq(products.id, productId), eq(products.brandId, brand.id))).limit(1);
  if (!p) throw new Error('Product not found');
  const languages = (opts.languages?.length ? opts.languages : brand.languages.length ? brand.languages : ['English']).slice(0, 2);
  const allLangs = brand.languages.length ? brand.languages : ['English'];
  const hash = autoCopyHash(p, allLangs);
  const have = await currentAuto(brand, p.id);
  const missing = languages.filter(l => have.filter(c => c.language === l).length < AUTO_ANGLES.length);
  const changed = p.autoCopyHash !== null && p.autoCopyHash !== hash;
  const todo = opts.force || changed ? languages : missing;
  if (!todo.length) return { written: 0, copies: have.filter(c => languages.includes(c.language)), writer: null as string | null, changed: false };

  const writer = copyWriter();
  const drafts = await writer.writeCopy({
    brandName: brand.name,
    voice: brand.voice,
    product: briefOf(p),
    languages: todo,
    angles: AUTO_ANGLES,
    perAngle: 1,
    notes:
      'These five go on the same ad, and Meta mixes them, so make each one stand alone. Primary text under 125 characters where possible, headline under 40, description under 30. ' +
      'No disease names, no cure, guarantee, weight-loss or blood-sugar claims; describe what is in the product and how it fits daily life instead.'
  });
  if (!drafts.length) throw new Error('The copywriter returned no texts; try again in a minute');
  // Retire the old automatic texts of these languages, so launches use the new ones.
  await db
    .update(copyVariants)
    .set({ status: 'retired', updatedAt: new Date() })
    .where(and(eq(copyVariants.brandId, brand.id), eq(copyVariants.productId, p.id), eq(copyVariants.source, AUTO_SOURCE), inArray(copyVariants.language, todo), ne(copyVariants.status, 'retired')));
  await db.insert(copyVariants).values(
    drafts.map(d => {
      const risky = checkWording(`${d.primaryText}\n${d.headline}\n${d.description}`, brand.warningWords).length > 0;
      return {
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
        source: AUTO_SOURCE,
        status: risky ? ('in_review' as const) : ('approved' as const),
        createdBy: opts.userId ?? null
      };
    })
  );
  await db.update(products).set({ autoCopyHash: hash }).where(eq(products.id, p.id));
  await audit({ userId: opts.userId ?? null, brandId: brand.id, action: 'ai_copy_auto', entityType: 'product', entityId: p.id, detail: { writer: writer.kind, languages: todo, drafts: drafts.length, reason: opts.force ? 'asked' : changed ? 'product changed' : 'missing' } });
  return { written: drafts.length, copies: await currentAuto(brand, p.id).then(cs => cs.filter(c => languages.includes(c.language))), writer: writer.kind, changed };
}

/** After a Shopify sync: write texts for new products and rewrite them for changed ones (a few per run). */
export async function autoCopyForCatalog(brand: Brand, limit = 6) {
  const list = await db
    .select()
    .from(products)
    .where(and(eq(products.brandId, brand.id), isNull(products.removedAt), or(eq(products.shopifyStatus, 'active'), eq(products.shopifyStatus, 'ACTIVE'))))
    .orderBy(desc(products.advertise), desc(products.priority), asc(products.title));
  const allLangs = brand.languages.length ? brand.languages : ['English'];
  const due = list.filter(p => p.autoCopyHash !== autoCopyHash(p, allLangs));
  let written = 0;
  const errors: string[] = [];
  for (const p of due.slice(0, limit)) {
    try {
      written += (await ensureAutoCopy(brand, p.id, { languages: allLangs })).written;
    } catch (e) {
      errors.push(`${p.title}: ${(e as Error).message}`);
    }
  }
  return { products: Math.min(limit, due.length), written, remaining: Math.max(0, due.length - limit), errors };
}

export { currentAuto as listAutoCopy };

import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { assets, brands, copyVariants, reviews, type BrandRole, type ItemStatus } from '@/db/schema';
import { canTransition } from '../status';
import { checkWording } from '../warnings';
import { audit } from '../audit';

type Brand = typeof brands.$inferSelect;

export function copyWarnings(brand: Brand, c: { primaryText: string; headline: string; description: string }) {
  return checkWording(`${c.primaryText}\n${c.headline}\n${c.description}`, brand.warningWords);
}

/**
 * Moves an asset or copy to a new status, if the user's role allows that step.
 * Warnings are recorded with the decision but never block it.
 */
export async function changeStatus(opts: {
  brand: Brand;
  role: BrandRole;
  userId: string;
  itemType: 'asset' | 'copy';
  itemId: string;
  to: ItemStatus;
  note?: string;
}) {
  const table = opts.itemType === 'asset' ? assets : copyVariants;
  const [item] = await db
    .select()
    .from(table)
    .where(and(eq(table.id, opts.itemId), eq(table.brandId, opts.brand.id)))
    .limit(1);
  if (!item) throw new Error('Item not found');
  const from = item.status as ItemStatus;
  if (!canTransition(from, opts.to, opts.role)) {
    throw new Error(`You can't move this from ${from} to ${opts.to} with the ${opts.role} role`);
  }
  const warnings =
    opts.itemType === 'copy'
      ? copyWarnings(opts.brand, item as typeof copyVariants.$inferSelect).map(w => `${w.term}: ${w.reason}`)
      : [];
  await db.update(table).set({ status: opts.to, updatedAt: new Date() }).where(eq(table.id, opts.itemId));
  await db.insert(reviews).values({
    brandId: opts.brand.id,
    itemType: opts.itemType,
    itemId: opts.itemId,
    fromStatus: from,
    toStatus: opts.to,
    userId: opts.userId,
    note: opts.note || null,
    warnings
  });
  await audit({
    userId: opts.userId,
    brandId: opts.brand.id,
    action: `status:${from}->${opts.to}`,
    entityType: opts.itemType,
    entityId: opts.itemId,
    detail: { note: opts.note ?? null, warnings }
  });
  return { from, to: opts.to, warnings };
}

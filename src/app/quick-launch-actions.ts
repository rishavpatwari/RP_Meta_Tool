'use server';

import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { brands } from '@/db/schema';
import { requireBrand } from '@/lib/auth';
import { audit } from '@/lib/audit';
import { normalizeSettings } from '@/lib/launch/settings';
import { parseQuickLaunch, runQuickLaunch, type QuickLaunchResult } from '@/lib/launch/quick';

/** The one-screen launch (see lib/launch/quick.ts). */
export async function quickLaunchAction(raw: unknown): Promise<QuickLaunchResult> {
  const parsed = parseQuickLaunch(raw);
  if (!parsed.success) return { ok: false, message: `Something in the form is off: ${parsed.error.issues[0]?.message ?? 'invalid'}` };
  const who = await requireBrand(parsed.data.brand);
  return runQuickLaunch(parsed.data, who);
}

/** Saves the screen's settings as this brand's launch defaults (brand admins only). */
export async function saveLaunchDefaultsAction(slug: string, raw: unknown): Promise<{ ok: boolean; message: string }> {
  const { user, brand, role } = await requireBrand(slug);
  if (role !== 'admin') return { ok: false, message: 'Only a brand admin can change the defaults' };
  const settings = normalizeSettings(raw);
  // Dates belong to one launch, not to the defaults.
  settings.adset.startTime = '';
  settings.adset.endTime = '';
  await db.update(brands).set({ launchDefaults: settings as unknown as Record<string, unknown> }).where(eq(brands.id, brand.id));
  await audit({ userId: user.id, brandId: brand.id, action: 'launch_defaults', entityType: 'brand', entityId: brand.id });
  return { ok: true, message: `Saved as ${brand.name}'s defaults for new campaigns` };
}

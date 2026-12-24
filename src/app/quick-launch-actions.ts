'use server';

import { requireBrand } from '@/lib/auth';
import { parseQuickLaunch, runQuickLaunch, type QuickLaunchResult } from '@/lib/launch/quick';

/** The one-screen launch (see lib/launch/quick.ts). */
export async function quickLaunchAction(raw: unknown): Promise<QuickLaunchResult> {
  const parsed = parseQuickLaunch(raw);
  if (!parsed.success) return { ok: false, message: `Something in the form is off: ${parsed.error.issues[0]?.message ?? 'invalid'}` };
  const who = await requireBrand(parsed.data.brand);
  return runQuickLaunch(parsed.data, who);
}

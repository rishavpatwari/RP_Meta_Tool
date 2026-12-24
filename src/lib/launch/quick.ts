import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/db';
import { adAccounts, assets, brands, products, brandAdAccounts, copyVariants, interestGroups, launches, type LaunchRowInput } from '@/db/schema';
import type { BrandRole } from '@/db/schema';
import { liveAllowed } from '@/lib/meta';
import { canTransition } from '@/lib/status';
import { audit } from '@/lib/audit';
import { buildLaunch, planFor, validateLaunch } from '@/lib/launch/run';
import { cleanItems, normalizeSettings } from '@/lib/launch/settings';

const Payload = z.object({
  brand: z.string(),
  op: z.enum(['check', 'create']),
  campaignName: z.string().max(200),
  accountId: z.string().optional().default(''),
  productId: z.string().uuid(),
  language: z.string().min(1).max(40),
  totalBudget: z.number().min(0).max(10_000_000),
  states: z.array(z.string()).max(40),
  pincodes: z.array(z.string()).max(2000),
  ageMin: z.number().int().min(18).max(65),
  ageMax: z.number().int().min(18).max(65),
  gender: z.enum(['all', 'male', 'female']),
  copyId: z.string().optional().default(''),
  newCopy: z.object({ primaryText: z.string().max(2000), headline: z.string().max(255) }).optional(),
  confirmLive: z.boolean().optional().default(false),
  /** The launch a previous Check saved; Create reuses it instead of starting another. */
  launchId: z.string().optional().default(''),
  /** Every Ads Manager choice; missing parts fall back to the brand's defaults */
  settings: z.unknown().optional(),
  rows: z
    .array(
      z.object({
        route: z.string().min(1).max(120),
        budget: z.number().min(0).optional(),
        interestGroupId: z.string().optional().default(''),
        interests: z.string().max(1000).optional().default(''),
        items: z.unknown().optional(),
        skip: z.boolean().optional().default(false)
      })
    )
    .min(1)
    .max(50)
});

export type QuickLaunchResult = { ok: boolean; message: string; launchId?: string; mode?: 'demo' | 'live'; log?: Array<{ level: string; text: string }> };

const key = () => crypto.randomUUID().replace(/-/g, '').slice(0, 8);
/** "03_Gym_Wala_Protein" → "Gym Wala Protein" */
export function themeName(route: string) {
  return route.replace(/^\s*\d+\s*[._\-) ]\s*/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim() || route;
}

/**
 * The one-screen launch: every folder is an ad set, its images are the ads. Saves the launch, has Meta
 * (or the demo account) check it, and with op "create" builds it, everything paused.
 */
export function parseQuickLaunch(raw: unknown) {
  return Payload.safeParse(raw);
}

export async function runQuickLaunch(
  p: z.infer<typeof Payload>,
  who: { user: { id: string }; brand: typeof brands.$inferSelect; role: BrandRole }
): Promise<QuickLaunchResult> {
  const { user, brand, role } = who;
  if (!(role === 'admin' || role === 'editor' || role === 'reviewer')) return { ok: false, message: 'Your role can only view' };
  const rows = p.rows.filter(r => !r.skip);
  if (!rows.length) return { ok: false, message: 'Every ad set is switched off' };
  if (p.ageMin > p.ageMax) return { ok: false, message: 'The lowest age is above the highest' };

  let account: typeof adAccounts.$inferSelect | null = null;
  if (/^[0-9a-f-]{36}$/i.test(p.accountId)) {
    const [a] = await db
      .select({ a: adAccounts })
      .from(brandAdAccounts)
      .innerJoin(adAccounts, eq(adAccounts.id, brandAdAccounts.adAccountId))
      .where(and(eq(brandAdAccounts.brandId, brand.id), eq(adAccounts.id, p.accountId)))
      .limit(1);
    account = a?.a ?? null;
  }
  const mode: 'demo' | 'live' = liveAllowed(account) ? 'live' : 'demo';
  if (p.op === 'create') {
    if (role !== 'admin' && role !== 'reviewer') return { ok: false, message: 'Only a reviewer or admin can create campaigns' };
    if (mode === 'live' && role !== 'admin') return { ok: false, message: 'Only an admin can create in live Meta' };
    if (mode === 'live' && !p.confirmLive) return { ok: false, message: 'Tick the box that confirms the budget first' };
  }

  // Ad copy: an approved one picked from the list, or a new one written here.
  const approver = canTransition('in_review', 'approved', role);
  let copyId = /^[0-9a-f-]{36}$/i.test(p.copyId) ? p.copyId : '';
  if (!copyId && p.newCopy?.primaryText.trim()) {
    const [same] = await db
      .select({ id: copyVariants.id, status: copyVariants.status })
      .from(copyVariants)
      .where(and(eq(copyVariants.brandId, brand.id), eq(copyVariants.productId, p.productId), eq(copyVariants.language, p.language), eq(copyVariants.primaryText, p.newCopy.primaryText.trim()), eq(copyVariants.headline, p.newCopy.headline.trim())))
      .limit(1);
    if (same && (same.status === 'approved' || same.status === 'live')) copyId = same.id;
  }
  if (!copyId && p.newCopy?.primaryText.trim()) {
    const [c] = await db
      .insert(copyVariants)
      .values({
        brandId: brand.id,
        productId: p.productId,
        language: p.language,
        primaryText: p.newCopy.primaryText.trim(),
        headline: p.newCopy.headline.trim(),
        source: 'manual',
        status: approver ? 'approved' : 'draft',
        createdBy: user.id
      })
      .returning({ id: copyVariants.id });
    await audit({ userId: user.id, brandId: brand.id, action: 'copy_create', entityType: 'copy', entityId: c.id, detail: { from: 'quick launch', approved: approver } });
    if (!approver) return { ok: false, message: 'The new ad copy needs a reviewer to approve it before launch' };
    copyId = c.id;
  }

  // Interests typed for a folder become that brand's own interest group, named after the theme.
  const groups = await db
    .select()
    .from(interestGroups)
    .where(and(eq(interestGroups.active, true), or(isNull(interestGroups.brandId), eq(interestGroups.brandId, brand.id))));
  const groupIds = new Set(groups.map(g => g.id));
  const resolvedGroup: string[] = [];
  for (const r of rows) {
    if (r.interestGroupId === '__picked') {
      // Exact Meta targeting from the picker becomes this theme's own group.
      const items = cleanItems(r.items);
      if (!items.length) {
        resolvedGroup.push('');
        continue;
      }
      const name = themeName(r.route);
      const own = groups.find(g => g.brandId === brand.id && g.name.toLowerCase() === name.toLowerCase());
      if (own) {
        await db.update(interestGroups).set({ items, keywords: items.map(i => i.name), active: true }).where(eq(interestGroups.id, own.id));
        resolvedGroup.push(own.id);
      } else {
        const [g] = await db.insert(interestGroups).values({ brandId: brand.id, name, items, keywords: items.map(i => i.name), source: 'picker' }).returning();
        groups.push(g);
        resolvedGroup.push(g.id);
      }
      continue;
    }
    const typed = r.interests.split(',').map(s => s.trim()).filter(Boolean).slice(0, 25);
    if (r.interestGroupId === '__custom' || (!r.interestGroupId && typed.length)) {
      if (!typed.length) {
        resolvedGroup.push('');
        continue;
      }
      const name = themeName(r.route);
      const own = groups.find(g => g.brandId === brand.id && g.name.toLowerCase() === name.toLowerCase());
      if (own) {
        await db.update(interestGroups).set({ keywords: typed, active: true }).where(eq(interestGroups.id, own.id));
        resolvedGroup.push(own.id);
      } else {
        const [g] = await db.insert(interestGroups).values({ brandId: brand.id, name, keywords: typed, source: 'quick-launch' }).returning();
        groups.push(g);
        resolvedGroup.push(g.id);
      }
    } else resolvedGroup.push(groupIds.has(r.interestGroupId) ? r.interestGroupId : '');
  }

  // How many approved images each folder has; one ad per image.
  const imgs = await db
    .select({ route: assets.route })
    .from(assets)
    .where(and(eq(assets.brandId, brand.id), eq(assets.productId, p.productId), eq(assets.kind, 'image'), inArray(assets.status, ['approved', 'live']), inArray(assets.route, rows.map(r => r.route))));
  const count = new Map<string, number>();
  for (const a of imgs) if (a.route) count.set(a.route, (count.get(a.route) ?? 0) + 1);

  const even = p.totalBudget > 0 ? Math.floor(p.totalBudget / rows.length) : 0;
  const launchRows: LaunchRowInput[] = rows.map((r, i) => ({
    key: key(),
    productId: p.productId,
    language: p.language,
    route: r.route,
    interestGroupId: resolvedGroup[i] || null,
    states: p.pincodes.length ? [] : p.states,
    pincodes: p.pincodes,
    dailyBudget: r.budget && r.budget > 0 ? r.budget : even,
    adsCount: Math.max(1, Math.min(10, count.get(r.route) ?? 4)),
    ageMin: p.ageMin,
    ageMax: p.ageMax,
    gender: p.gender,
    copyId: copyId || null
  }));

  const today = new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short' });
  const settings = normalizeSettings(p.settings ?? {}, normalizeSettings(brand.launchDefaults));
  // Under a campaign budget (CBO) the total is the campaign's budget.
  if (settings.campaign.budgetMode === 'cbo' && !(settings.campaign.campaignBudget > 0)) settings.campaign.campaignBudget = p.totalBudget;
  const input = {
    settings,
    campaignName: p.campaignName.trim() || `${brand.code} | ${today} | Launch`,
    objective: 'OUTCOME_SALES' as const,
    urlTags: 'utm_source=facebook&utm_medium=paid&utm_campaign={{campaign.id}}&utm_term={{adset.id}}&utm_content={{ad.id}}',
    rows: launchRows
  };
  // Reuse the launch the last Check saved, as long as nothing of it was built yet.
  const [prev] = /^[0-9a-f-]{36}$/i.test(p.launchId)
    ? await db.select().from(launches).where(and(eq(launches.id, p.launchId), eq(launches.brandId, brand.id))).limit(1)
    : [];
  const reuse = prev && !prev.map.campaignId && prev.status !== 'building' ? prev : null;
  const [launch] = reuse
    ? await db.update(launches).set({ input, mode, adAccountId: account?.id ?? null, status: 'draft', validatedAt: null, log: [], updatedAt: new Date() }).where(eq(launches.id, reuse.id)).returning()
    : await db.insert(launches).values({ brandId: brand.id, adAccountId: account?.id ?? null, mode, input, createdBy: user.id }).returning();
  await audit({ userId: user.id, brandId: brand.id, action: 'launch_create', entityType: 'launch', entityId: launch.id, detail: { mode, from: 'quick launch', adsets: launchRows.length } });

  const v = await validateLaunch(brand, launch);
  const [after] = await db.select().from(launches).where(eq(launches.id, launch.id)).limit(1);
  const log = (after?.log ?? []).map(l => ({ level: l.level, text: l.text }));
  // The plan's own problems (no copy, no store link, budget too low…), named per ad set.
  const plan = await planFor(brand, after ?? launch);
  for (const e of plan.campaignErrors) log.push({ level: 'error', text: e });
  for (const w of plan.campaignWarnings) log.push({ level: 'warn', text: w });
  for (const r of plan.rows) {
    const theme = r.input.route ?? r.name;
    for (const e of r.errors) log.push({ level: 'error', text: `${theme}: ${e}` });
    for (const w of r.warnings) log.push({ level: 'warn', text: `${theme}: ${w}` });
  }
  if (!v.ok) return { ok: false, launchId: launch.id, mode, log, message: 'The check found problems. Fix them below and press the button again.' };
  if (p.op === 'check') return { ok: true, launchId: launch.id, mode, log, message: 'Check passed. Nothing was created.' };
  // Launching a product means advertising it; mark it so (a tool-only flag, nothing changes in Shopify).
  await db.update(products).set({ advertise: true }).where(and(eq(products.id, p.productId), eq(products.brandId, brand.id), eq(products.advertise, false)));
  try {
    const b = await buildLaunch(brand, launch.id);
    // Show what the build itself said (Meta's own refusals), not only the check before it.
    const [built] = await db.select().from(launches).where(eq(launches.id, launch.id)).limit(1);
    const buildLog = (built?.log ?? []).slice(after?.log.length ?? 0).filter(l => l.level !== 'info').map(l => ({ level: l.level, text: l.text }));
    if (buildLog.length) log.unshift(...buildLog);
    await audit({ userId: user.id, brandId: brand.id, action: 'launch_build', entityType: 'launch', entityId: launch.id, detail: b });
    return {
      ok: !b.failures,
      launchId: launch.id,
      mode,
      log,
      message: b.refused
        ? `Meta refused ${b.refused} ad set(s), so no ad set was created (only the paused, empty campaign). Open the launch, change what's in red and press Build again.`
        : `${b.doneAds} of ${b.total} ads created, all paused${mode === 'demo' ? ' (demo account, nothing sent to Meta)' : ''}${b.failures ? `. ${b.failures} problem(s); open the launch to change them and press Build again` : ''}`
    };
  } catch (e) {
    return { ok: false, launchId: launch.id, mode, log, message: (e as Error).message };
  }
}

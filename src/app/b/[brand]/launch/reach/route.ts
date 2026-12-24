import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { adAccounts, brandAdAccounts, interestGroups } from '@/db/schema';
import { requireBrand } from '@/lib/auth';
import { accountCtx, liveAllowed, readAllowed, providerFor, IN_REGION_KEYS } from '@/lib/meta';
import { cleanItems, normalizeSettings } from '@/lib/launch/settings';

/** Meta's audience size estimate for one ad set's targeting (read-only). Demo accounts get a made-up but steady number. */
export async function POST(req: Request, { params }: { params: Promise<{ brand: string }> }) {
  const { brand } = await requireBrand((await params).brand);
  const b = (await req.json().catch(() => ({}))) as {
    accountId?: string; settings?: unknown; items?: unknown; states?: string[]; pincodes?: string[]; ageMin?: number; ageMax?: number; gender?: string; interestGroupId?: string; interests?: string;
  };
  let account: typeof adAccounts.$inferSelect | null = null;
  if (b.accountId && /^[0-9a-f-]{36}$/i.test(b.accountId)) {
    const [a] = await db.select({ a: adAccounts }).from(brandAdAccounts).innerJoin(adAccounts, eq(adAccounts.id, brandAdAccounts.adAccountId)).where(and(eq(brandAdAccounts.brandId, brand.id), eq(adAccounts.id, b.accountId))).limit(1);
    account = a?.a ?? null;
  }
  // Read-only: the account's token is enough, live launching need not be on.
  const mode = liveAllowed(account) || readAllowed(account) ? 'live' : 'demo';
  const provider = providerFor(mode);
  const acct = accountCtx(brand, account, mode);
  const settings = normalizeSettings(b.settings ?? {}, normalizeSettings(brand.launchDefaults));
  let keywords: string[] = [];
  let groupItems: unknown = [];
  if (b.interestGroupId && /^[0-9a-f-]{36}$/i.test(b.interestGroupId)) {
    const [g] = await db.select().from(interestGroups).where(eq(interestGroups.id, b.interestGroupId)).limit(1);
    keywords = g?.keywords ?? [];
    groupItems = g?.items ?? [];
  } else if (b.interests) keywords = b.interests.split(',').map(s => s.trim()).filter(Boolean).slice(0, 25);
  try {
    const interests = (await provider.resolveInterests(acct, cleanItems(groupItems).length || b.items ? [] : keywords)).filter(r => r.id).map(r => ({ id: r.id!, name: r.name ?? r.keyword }));
    const narrow = [
      ...(await provider.resolveInterests(acct, settings.adset.narrowInterests)).filter(r => r.id).map(r => ({ id: r.id!, name: r.name ?? r.keyword, type: 'interests' as const })),
      ...settings.adset.narrowItems
    ];
    const items = cleanItems(b.items ?? groupItems);
    const states = (b.states ?? []).filter(s => s in IN_REGION_KEYS);
    const est = await provider.reachEstimate(acct, {
      name: 'estimate',
      campaignId: '',
      dailyBudget: 100,
      geo: { countries: ['IN'], regions: states.map(s => IN_REGION_KEYS[s]), pincodes: (b.pincodes ?? []).slice(0, 2000) },
      ageMin: Math.max(18, Math.min(65, Number(b.ageMin) || 18)),
      ageMax: Math.max(18, Math.min(65, Number(b.ageMax) || 65)),
      gender: b.gender === 'male' || b.gender === 'female' ? b.gender : 'all',
      interests,
      items,
      narrow,
      settings
    });
    return NextResponse.json({ mode, ...(est ?? { lower: null, upper: null }) });
  } catch (e) {
    return NextResponse.json({ mode, error: (e as Error).message }, { status: 200 });
  }
}

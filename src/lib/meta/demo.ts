import { adsetBody, creativeBody } from './live';
import { campaignFields, type TargetItem } from '../launch/settings';
import crypto from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import { interestGroups, demoObjects } from '@/db/schema';
import { MetaError, type BreakdownKind, type BreakdownRow, type AccessReport, type AdInsight, type AdsetInsight, type DailyRow, type DatePreset, type AccountCtx, type AdsProvider, type AdSetSpec, type AdSpec, type CampaignSpec, type ReportRow, type ResolvedInterest } from './types';
import { addMetrics, emptyMetrics, listDays, rangeDays, type DateRange, type Level, type Metrics } from '../report/metrics';
import type { AdPlacement } from '../report/attribution';
import type { AccountFunds } from '../report/funds';

/** A small copy of Meta's detailed targeting tree for the demo account (real names, made-up sizes). */
const DEMO_TREE: TargetItem[] = (
  [
    ['behaviors', 'Purchase behaviour', 'Engaged shoppers', 'demo_b_engaged', 210_000_000],
    ['behaviors', 'Digital activities', 'Online spenders (active)', 'demo_b_online', 95_000_000],
    ['behaviors', 'Digital activities', 'Facebook Page admins', 'demo_b_admins', 60_000_000],
    ['behaviors', 'Mobile device user', 'Primary email domain: gmail', 'demo_b_gmail', 120_000_000],
    ['behaviors', 'Travel', 'Frequent travellers', 'demo_b_travel', 70_000_000],
    ['behaviors', 'Anniversary', 'Anniversary within 30 days', 'demo_b_anniv', 9_000_000],
    ['life_events', 'Life events', 'Newly engaged (3 months)', 'demo_l_engaged', 4_000_000],
    ['life_events', 'Life events', 'New job', 'demo_l_job', 6_000_000],
    ['life_events', 'Life events', 'Recently moved', 'demo_l_moved', 8_000_000],
    ['family_statuses', 'Demographics › Parents', 'Parents (all)', 'demo_f_parents', 140_000_000],
    ['family_statuses', 'Demographics › Parents', 'Parents with teenagers (13-17)', 'demo_f_teens', 40_000_000],
    ['family_statuses', 'Demographics › Parents', 'Parents with pre-schoolers (3-5)', 'demo_f_pre', 30_000_000],
    ['industries', 'Demographics › Work › Industries', 'Healthcare and medical services', 'demo_i_health', 15_000_000],
    ['industries', 'Demographics › Work › Industries', 'IT and technical services', 'demo_i_it', 25_000_000],
    ['education_statuses', 'Demographics › Education', 'College graduate', 'demo_e_grad', 90_000_000],
    ['interests', 'Interests › Fitness and wellness', 'Physical fitness', 'demo_n_fitness', 180_000_000],
    ['interests', 'Interests › Fitness and wellness', 'Bodybuilding', 'demo_n_body', 60_000_000],
    ['interests', 'Interests › Fitness and wellness', 'Yoga', 'demo_n_yoga', 110_000_000],
    ['interests', 'Interests › Food and drink', 'Healthy diet', 'demo_n_diet', 70_000_000],
    ['interests', 'Interests › Food and drink', 'Indian cuisine', 'demo_n_indian', 130_000_000],
    ['interests', 'Interests › Food and drink', 'Cooking', 'demo_n_cooking', 160_000_000],
    ['interests', 'Interests › Shopping and fashion', 'Online shopping', 'demo_n_shop', 200_000_000]
  ] as Array<[TargetItem['type'], string, string, string, number]>
).map(([type, path, name, id, size]) => ({ id, name, type, path, size }));

const DEMO_SLICES: Record<BreakdownKind, string[]> = {
  age: ['18-24', '25-34', '35-44', '45-54', '55-64', '65+'],
  gender: ['female', 'male', 'unknown'],
  age_gender: ['25-34 · female', '25-34 · male', '35-44 · female', '35-44 · male', '45-54 · female', '45-54 · male', '55-64 · female', '55-64 · male'],
  placement: ['facebook · feed', 'instagram · feed', 'instagram · reels', 'facebook · facebook_reels', 'instagram · story', 'audience_network · classic'],
  platform: ['facebook', 'instagram', 'audience_network', 'messenger'],
  region: ['Maharashtra', 'Uttar Pradesh', 'Delhi', 'Karnataka', 'Gujarat', 'West Bengal', 'Tamil Nadu', 'Rajasthan'],
  device: ['android_smartphone', 'iphone', 'desktop', 'android_tablet', 'ipad'],
  hour: Array.from({ length: 24 }, (_, h) => String(h).padStart(2, '0'))
};

const seeded = (seed: string) => crypto.createHash('md5').update(seed).digest().readUInt32BE(0) / 0xffffffff;

/** Made-up but steady numbers for one demo ad on one day. */
export function demoDay(adId: string, date: string, createdAt: Date): Metrics {
  // Demo ads pretend they started 30 days before they were made, so every date range has something to show.
  const start = new Date(createdAt.getTime() - 30 * 86400_000).toISOString().slice(0, 10);
  if (date < start) return emptyMetrics();
  const base = seeded(adId);
  const r = seeded(`${adId}:${date}`);
  const spend = Math.round(25 + 90 * base * (0.5 + r));
  const impressions = Math.round(spend * (90 + 60 * seeded(`${adId}:imp`)));
  const ctr = 0.4 + 1.6 * seeded(`${adId}:ctr`);
  const clicks = Math.round((impressions * ctr) / 100);
  const purchases = ctr < 0.9 ? 0 : Math.floor((spend / 250) * (0.6 + 0.8 * seeded(`${adId}:conv`)) + seeded(`${adId}:${date}:p`));
  return {
    spend,
    impressions,
    reach: Math.round(impressions / (1.2 + 0.6 * base)),
    clicks,
    purchases,
    purchaseValue: purchases * Math.round(699 + 600 * seeded(`${adId}:aov`)),
    landingPageViews: Math.round(clicks * 0.75),
    addToCart: Math.round(clicks * 0.09),
    initiateCheckout: Math.round(clicks * 0.05)
  };
}

/**
 * A pretend Meta account. It checks the same things Meta would reject (missing page, empty targeting,
 * a budget below Meta's minimum) and stores what it "creates" in the demo_objects table.
 * Names containing FAIL are rejected on purpose, so failure and retry can be tried.
 */
export class DemoProvider implements AdsProvider {
  readonly mode = 'demo' as const;

  private id(prefix: string) {
    return `demo_${prefix}_${crypto.randomBytes(6).toString('hex')}`;
  }

  private failIf(name: string) {
    if (/FAIL/.test(name)) throw new MetaError(`Demo: Meta rejected "${name}" (names with FAIL are refused in demo mode)`);
  }

  async checkAccess(acct: AccountCtx): Promise<AccessReport> {
    const problems: string[] = [];
    if (!acct.pageId) problems.push('No Facebook Page ID is set for this brand');
    if (!acct.pixelId) problems.push('No pixel ID is set; purchase-optimised ad sets need one');
    return { ok: problems.length === 0, problems, found: { account: 'Demo account', currency: 'INR' } };
  }

  private async objects(acct: AccountCtx) {
    const objs = await db
      .select()
      .from(demoObjects)
      .where(and(eq(demoObjects.accountKey, acct.accountId), inArray(demoObjects.kind, ['campaign', 'adset', 'ad', 'creative'])));
    return { objs, byId: new Map(objs.map(o => [o.id, o])) };
  }

  async report(acct: AccountCtx, opts: { level: Level; range: DateRange; purchaseAction: string | null }): Promise<ReportRow[]> {
    const { objs, byId } = await this.objects(acct);
    const { since, until } = rangeDays(opts.range);
    const days = listDays(since, until);
    const adM = new Map<string, Metrics>();
    for (const ad of objs.filter(o => o.kind === 'ad')) adM.set(ad.id, days.map(d => demoDay(ad.id, d, ad.createdAt)).reduce(addMetrics, emptyMetrics()));
    const rows: ReportRow[] = [];
    for (const o of objs.filter(x => x.kind === opts.level)) {
      const adset = opts.level === 'ad' ? byId.get(o.parentId ?? '') : opts.level === 'adset' ? o : undefined;
      const camp = opts.level === 'campaign' ? o : byId.get((adset?.parentId ?? '') as string);
      const ads = objs.filter(a => a.kind === 'ad' && (opts.level === 'ad' ? a.id === o.id : opts.level === 'adset' ? a.parentId === o.id : byId.get(a.parentId ?? '')?.parentId === o.id));
      rows.push({
        level: opts.level,
        id: o.id,
        name: o.name,
        status: o.status,
        campaignId: camp?.id ?? '',
        campaignName: camp?.name ?? '',
        adsetId: opts.level === 'campaign' ? null : adset?.id ?? null,
        adsetName: opts.level === 'campaign' ? null : adset?.name ?? null,
        dailyBudget: opts.level === 'adset' ? Number((o.payload as { dailyBudget?: number }).dailyBudget) || null : null,
        m: ads.map(a => adM.get(a.id) ?? emptyMetrics()).reduce(addMetrics, emptyMetrics()),
        createdTime: new Date(o.createdAt.getTime() - Math.floor(seeded(`${o.id}:age`) * 8) * 86400_000).toISOString(),
        learning: opts.level === 'adset' ? (['learning', 'limited', 'done', 'done'] as const)[Math.floor(seeded(`${o.id}:learn`) * 4)] : null,
        bid: opts.level === 'adset' ? { strategy: 'LOWEST_COST_WITHOUT_CAP', amount: null, roasFloor: null } : null,
        thumbnail: null
      });
    }
    return rows;
  }

  async daily(acct: AccountCtx, opts: { range: DateRange; purchaseAction: string | null; level?: 'campaign' | 'adset' }): Promise<DailyRow[]> {
    const { objs, byId } = await this.objects(acct);
    const { since, until } = rangeDays(opts.range);
    const out = new Map<string, DailyRow>();
    const bySet = opts.level === 'adset';
    for (const ad of objs.filter(o => o.kind === 'ad')) {
      const campaignId = byId.get(ad.parentId ?? '')?.parentId ?? '';
      const adsetId = ad.parentId ?? null;
      for (const d of listDays(since, until)) {
        const k = `${bySet ? adsetId : campaignId}|${d}`;
        const row = out.get(k) ?? { date: d, campaignId, adsetId: bySet ? adsetId : null, m: emptyMetrics() };
        row.m = addMetrics(row.m, demoDay(ad.id, d, ad.createdAt));
        out.set(k, row);
      }
    }
    return [...out.values()].filter(r => r.m.spend > 0);
  }

  async breakdown(acct: AccountCtx, opts: { range: DateRange; purchaseAction: string | null; kind: BreakdownKind }): Promise<BreakdownRow[]> {
    const camps = await this.report(acct, { level: 'campaign', range: opts.range, purchaseAction: opts.purchaseAction });
    const keys = DEMO_SLICES[opts.kind];
    const out: BreakdownRow[] = [];
    for (const c of camps) {
      const w = keys.map(k => 0.3 + seeded(`${c.id}:${opts.kind}:${k}`));
      const total = w.reduce((a, b) => a + b, 0);
      keys.forEach((k, i) => {
        const f = w[i] / total;
        const m = c.m;
        out.push({
          campaignId: c.id,
          key: k,
          m: {
            spend: Math.round(m.spend * f),
            impressions: Math.round(m.impressions * f),
            reach: Math.round(m.reach * f),
            clicks: Math.round(m.clicks * f * (0.8 + 0.4 * seeded(`${k}:ctr`))),
            purchases: Math.round(m.purchases * f * (0.6 + 0.8 * seeded(`${k}:cv`))),
            purchaseValue: Math.round(m.purchaseValue * f * (0.6 + 0.8 * seeded(`${k}:cv`))),
            landingPageViews: Math.round(m.landingPageViews * f),
            addToCart: Math.round(m.addToCart * f),
            initiateCheckout: Math.round(m.initiateCheckout * f)
          }
        });
      });
    }
    return out;
  }

  async placements(acct: AccountCtx): Promise<AdPlacement[]> {
    const { objs, byId } = await this.objects(acct);
    return objs
      .filter(o => o.kind === 'ad')
      .map(o => {
        const cr = byId.get(String((o.payload as { creativeId?: string }).creativeId ?? ''));
        const p = (cr?.payload ?? {}) as { pageId?: string | null; instagramId?: string | null };
        return { adId: o.id, adsetId: o.parentId ?? '', campaignId: byId.get(o.parentId ?? '')?.parentId ?? '', pageId: p.pageId ?? null, instagramId: p.instagramId ?? null };
      });
  }

  async funds(acct: AccountCtx, fallbackName: string): Promise<AccountFunds> {
    const spent = Math.round(20000 + 80000 * seeded(acct.accountId));
    return {
      name: `${fallbackName} (demo)`,
      currency: 'INR',
      status: 1,
      statusLabel: 'Active',
      disableReason: null,
      isPrepay: true,
      availableFunds: Math.round(5000 + 20000 * seeded(`${acct.accountId}:f`)),
      amountDue: null,
      amountSpent: spent,
      spendCap: null,
      capLeft: null,
      paymentMethod: 'Available balance (demo)'
    };
  }

  async resolveInterests(_acct: AccountCtx, keywords: string[]): Promise<ResolvedInterest[]> {
    return keywords.map(k => ({
      keyword: k,
      id: `demo_int_${crypto.createHash('md5').update(k.toLowerCase()).digest('hex').slice(0, 10)}`,
      name: k
    }));
  }

  async uploadImage(acct: AccountCtx, data: Buffer, fileName: string) {
    const hash = crypto.createHash('md5').update(data).digest('hex');
    await db
      .insert(demoObjects)
      .values({ id: `demo_img_${hash}`, accountKey: acct.accountId, kind: 'image', name: fileName, payload: { bytes: data.length } })
      .onConflictDoNothing();
    return hash;
  }

  async createCampaign(acct: AccountCtx, spec: CampaignSpec, opts: { validateOnly?: boolean } = {}) {
    if (!spec.name.trim()) throw new MetaError('Campaign name is empty');
    this.failIf(spec.name);
    if (spec.settings?.campaign.budgetMode === 'cbo' && !(spec.settings.campaign.campaignBudget >= 89)) throw new MetaError('Campaign budget is below Meta\u2019s usual minimum');
    if (opts.validateOnly) return 'validated';
    const id = this.id('camp');
    // The demo keeps exactly what would be sent to Meta, so it doubles as a preview.
    const sent = spec.settings ? campaignFields(spec.settings) : {};
    await db.insert(demoObjects).values({ id, accountKey: acct.accountId, kind: 'campaign', name: spec.name, payload: { objective: spec.objective, sent } });
    return id;
  }

  async createAdSet(acct: AccountCtx, spec: AdSetSpec, opts: { validateOnly?: boolean } = {}) {
    this.failIf(spec.name);
    if (spec.settings?.campaign.budgetMode !== 'cbo' && spec.dailyBudget < 89) throw new MetaError(`Daily budget \u20b9${spec.dailyBudget} is below Meta's usual minimum for India (about \u20b989)`);
    if (!spec.geo.countries.length && !spec.geo.regions.length && !spec.geo.pincodes.length) throw new MetaError('No location to target');
    if (spec.ageMin < 18 || spec.ageMax > 65 || spec.ageMin > spec.ageMax) throw new MetaError('Age range must be 18 to 65');
    if (opts.validateOnly) return 'validated';
    const id = this.id('adset');
    await db.insert(demoObjects).values({
      id,
      accountKey: acct.accountId,
      kind: 'adset',
      parentId: spec.campaignId,
      name: spec.name,
      payload: { dailyBudget: spec.settings?.campaign.budgetMode === 'cbo' ? null : spec.dailyBudget, geo: spec.geo, age: [spec.ageMin, spec.ageMax], gender: spec.gender, interests: spec.interests.map(i => i.name), sent: adsetBody(spec, acct) }
    });
    return id;
  }

  async createAd(acct: AccountCtx, spec: AdSpec) {
    this.failIf(spec.name);
    if (!acct.pageId) throw new MetaError('No Facebook Page to run the ad from');
    if (!/^https:\/\//.test(spec.link)) throw new MetaError('Landing page must be an https address');
    const creativeId = this.id('cr');
    const adId = this.id('ad');
    await db.insert(demoObjects).values([
      {
        id: creativeId,
        accountKey: acct.accountId,
        kind: 'creative',
        parentId: spec.adsetId,
        name: `${spec.name} creative`,
        payload: { imageHash: spec.imageHash, link: spec.link, urlTags: spec.urlTags, primaryText: spec.primaryText, headline: spec.headline, description: spec.description, cta: spec.cta, pageId: acct.pageId, instagramId: acct.instagramId, sent: creativeBody(spec, acct) }
      },
      { id: adId, accountKey: acct.accountId, kind: 'ad', parentId: spec.adsetId, name: spec.name, payload: { creativeId } }
    ]);
    return { creativeId, adId };
  }

  async creativeFeaturesOf(_acct: AccountCtx, creativeId: string) {
    const [o] = await db.select().from(demoObjects).where(eq(demoObjects.id, creativeId)).limit(1);
    const sent = (o?.payload as { sent?: { degrees_of_freedom_spec?: unknown } } | undefined)?.sent;
    return sent?.degrees_of_freedom_spec ?? null;
  }

  async reachEstimate(_acct: AccountCtx, spec: AdSetSpec) {
    // A steady made-up size: all India ~ 400M, each state ~ 8-40M, pincodes ~ 40k each, narrowed by age and interests.
    const seed = (t: string) => crypto.createHash('md5').update(t).digest().readUInt32BE(0) / 0xffffffff;
    let base = spec.geo.pincodes.length ? spec.geo.pincodes.length * 40_000 : spec.geo.regions.length ? spec.geo.regions.reduce((n, r) => n + 8_000_000 + seed(r) * 32_000_000, 0) : 400_000_000;
    base *= Math.max(0.1, (spec.ageMax - spec.ageMin) / 47);
    if (spec.gender !== 'all') base *= 0.5;
    if (spec.interests.length) base *= Math.min(0.6, 0.08 + spec.interests.length * 0.06);
    if (spec.narrow?.length) base *= 0.35;
    if (spec.settings?.adset.advantageAudience) base = Math.max(base, 300_000_000);
    const lower = Math.round(base * 0.85 / 1000) * 1000;
    return { lower, upper: Math.round(base * 1.15 / 1000) * 1000 };
  }

  async targetingSearch(_acct: AccountCtx, q: string) {
    const k = q.trim().toLowerCase();
    const interests = await this.searchInterests(_acct, q);
    const tree = DEMO_TREE.filter(i => i.type !== 'interests' && (i.name.toLowerCase().includes(k) || (i.path ?? '').toLowerCase().includes(k)));
    return [...interests.map(i => ({ id: i.id, name: i.name, type: 'interests' as const, path: i.path, size: i.size })), ...tree].slice(0, 30);
  }

  async targetingBrowse() {
    return DEMO_TREE;
  }

  async targetingSuggestions(_acct: AccountCtx, names: string[]) {
    const picked = new Set(names.map(n => n.toLowerCase()));
    const groups = await db.select({ keywords: interestGroups.keywords }).from(interestGroups);
    // Words that sit in the same saved groups as the picked ones, like Meta's "suggestions".
    const near = new Map<string, number>();
    for (const g of groups) {
      if (!g.keywords.some(w => picked.has(w.toLowerCase()))) continue;
      for (const w of g.keywords) if (!picked.has(w.toLowerCase())) near.set(w, (near.get(w) ?? 0) + 1);
    }
    return [...near.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20)
      .map(([w]) => ({ id: `demo_${crypto.createHash('md5').update(w).digest('hex').slice(0, 10)}`, name: w, type: 'interests' as const, path: 'Suggested (demo)', size: 5_000_000 + (crypto.createHash('md5').update(w).digest().readUInt32BE(0) % 80_000_000) }));
  }

  async searchInterests(_acct: AccountCtx, q: string) {
    const groups = await db.select({ keywords: interestGroups.keywords }).from(interestGroups);
    const words = Array.from(new Set(groups.flatMap(g => g.keywords)));
    const k = q.trim().toLowerCase();
    return words
      .filter(w => w.toLowerCase().includes(k))
      .slice(0, 15)
      .map(w => ({ id: `demo_${crypto.createHash('md5').update(w).digest('hex').slice(0, 10)}`, name: w, size: Math.round(5_000_000 + (crypto.createHash('md5').update(w).digest().readUInt32BE(0) % 80_000_000)), path: 'Interests (demo)' }));
  }

  /** Made-up but steady numbers for the demo objects, so every wastage state can be seen. */
  async insights(acct: AccountCtx, opts: { datePreset: DatePreset; purchaseAction: string | null }) {
    const objs = await db
      .select()
      .from(demoObjects)
      .where(and(eq(demoObjects.accountKey, acct.accountId), inArray(demoObjects.kind, ['campaign', 'adset', 'ad'])));
    const byId = new Map(objs.map(o => [o.id, o]));
    const days = { today: 1, yesterday: 1, last_3d: 3, last_7d: 7, last_14d: 14, last_30d: 30 }[opts.datePreset];
    const rnd = (seed: string) => crypto.createHash('md5').update(seed).digest().readUInt32BE(0) / 0xffffffff;
    const ads: AdInsight[] = objs
      .filter(o => o.kind === 'ad')
      .map(o => {
        const adset = byId.get(o.parentId ?? '');
        const camp = adset ? byId.get(adset.parentId ?? '') : undefined;
        const r = rnd(`${o.id}:${opts.datePreset}`);
        const spend = Math.round(40 * days * (0.3 + 2 * r));
        const impressions = Math.round(spend * (90 + 60 * rnd(o.id)));
        const ctr = Math.round((0.4 + 1.6 * rnd(`${o.id}:ctr`)) * 100) / 100;
        const purchases = ctr < 0.9 ? 0 : Math.floor((spend / 260) * (0.5 + rnd(`${o.id}:p`)));
        return {
          id: o.id,
          name: o.name,
          adsetId: adset?.id ?? '',
          adsetName: adset?.name ?? '',
          campaignName: camp?.name ?? '',
          spend,
          purchases,
          impressions,
          linkClicks: Math.round((impressions * ctr) / 100),
          ctr
        };
      });
    const adsets: AdsetInsight[] = objs
      .filter(o => o.kind === 'adset')
      .map(o => {
        const mine = ads.filter(a => a.adsetId === o.id);
        const budget = Number((o.payload as { dailyBudget?: number }).dailyBudget) || null;
        return {
          id: o.id,
          name: o.name,
          status: o.status,
          dailyBudget: budget,
          spend: mine.reduce((n, a) => n + a.spend, 0),
          spendToday: budget ? Math.round(budget * (0.2 + 0.3 * rnd(`${o.id}:today`))) : 0,
          purchases: mine.reduce((n, a) => n + a.purchases, 0)
        };
      });
    return { ads, adsets };
  }
}

import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import { db } from '@/db';
import { adAccounts, assets, brandAdAccounts, brands, launches, metaReads } from '@/db/schema';
import { accountCtx, providerFor, readAllowed, tokenFrom, tokenShapeProblem, type BreakdownKind, type ReportRow } from '@/lib/meta';
import { attribute, type BrandKey } from './attribution';
import { rangeDays, type DateRange, type Level } from './metrics';
import { noteSaved, stored, type ReadStore } from './stored';
import { covers, dbBreakdown, dbDaily, dbPlacements, dbReport, syncState, type SyncState } from '@/lib/sync/read';

type Brand = typeof brands.$inferSelect;
type Account = typeof adAccounts.$inferSelect;

export const NOT_MATCHED = 'none';

/** Saved Meta answers live in Postgres; unused ones are dropped after two weeks. */
const dbStore: ReadStore = {
  async get(key) {
    const [row] = await db.select({ value: metaReads.value, fetchedAt: metaReads.fetchedAt }).from(metaReads).where(eq(metaReads.key, key)).limit(1);
    if (!row) return null;
    void db.update(metaReads).set({ usedAt: new Date() }).where(eq(metaReads.key, key)).catch(() => undefined);
    return row;
  },
  async put(key, accountKey, value) {
    const now = new Date();
    await db
      .insert(metaReads)
      .values({ key, accountKey, value, fetchedAt: now, usedAt: now })
      .onConflictDoUpdate({ target: metaReads.key, set: { value: sql`excluded.value`, fetchedAt: now, usedAt: now } });
    void db.delete(metaReads).where(lt(metaReads.usedAt, new Date(now.getTime() - 14 * 86_400_000))).catch(() => undefined);
  }
};

/** The sync's state for an account, looked up at most once every few seconds. */
const stateMemo = new Map<string, { at: number; p: Promise<SyncState> }>();
function savedState(account: Account): Promise<SyncState> {
  const hit = stateMemo.get(account.metaAccountId);
  if (hit && Date.now() - hit.at < 5000) return hit.p;
  const p = syncState(account.metaAccountId).catch(() => ({ coveredSince: null, lastOk: null, running: null, last: null, failedInRow: 0 }) as SyncState);
  stateMemo.set(account.metaAccountId, { at: Date.now(), p });
  return p;
}

/** Demo numbers are made on the spot; live answers come from the saved copy unless a refresh asks Meta again. */
function viaStore<T>(mode: 'demo' | 'live', key: string, accountId: string, fetch: () => Promise<T>): Promise<T> {
  return mode === 'demo' ? fetch() : stored(dbStore, `${key}|${accountId}`, accountId, fetch);
}

export async function brandAccounts(brand: Brand): Promise<Account[]> {
  return (
    await db.select({ a: adAccounts }).from(brandAdAccounts).innerJoin(adAccounts, eq(adAccounts.id, brandAdAccounts.adAccountId)).where(eq(brandAdAccounts.brandId, brand.id))
  ).map(r => r.a);
}

/** Every brand that can appear in this account: those linked to it (live), or all brands (the shared demo account). */
export async function brandKeys(account: Account | null): Promise<BrandKey[]> {
  const rows = account
    ? (await db.select({ b: brands }).from(brandAdAccounts).innerJoin(brands, eq(brands.id, brandAdAccounts.brandId)).where(eq(brandAdAccounts.adAccountId, account.id))).map(r => r.b)
    : await db.select().from(brands);
  return rows.map(b => ({ id: b.id, code: b.code, name: b.name, pageId: b.facebookPageId, instagramId: b.instagramId }));
}

/** Campaigns this tool built know their brand for certain. */
export async function knownCampaigns(account: Account | null): Promise<Map<string, string>> {
  const rows = await db
    .select({ brandId: launches.brandId, map: launches.map })
    .from(launches)
    .where(account ? and(eq(launches.adAccountId, account.id), eq(launches.mode, 'live')) : eq(launches.mode, 'demo'));
  const out = new Map<string, string>();
  for (const r of rows) if (r.map.campaignId) out.set(r.map.campaignId, r.brandId);
  return out;
}

/** Route of each ad built by this tool, from the image it used; ads named "… | R:route" count too. */
async function routesByAd(account: Account | null, brandIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const rows = await db
    .select({ map: launches.map, brandId: launches.brandId })
    .from(launches)
    .where(account ? and(eq(launches.adAccountId, account.id), eq(launches.mode, 'live')) : eq(launches.mode, 'demo'));
  const pairs: Array<{ adId: string; sha16: string; brandId: string }> = [];
  for (const r of rows) for (const [key, adId] of Object.entries(r.map.ads ?? {})) pairs.push({ adId, sha16: key.split('#')[1] ?? '', brandId: r.brandId });
  if (!pairs.length || !brandIds.length) return out;
  const imgs = await db.select({ sha: assets.sha256, route: assets.route, brandId: assets.brandId }).from(assets).where(inArray(assets.brandId, brandIds));
  const bySha = new Map(imgs.filter(i => i.route).map(i => [`${i.brandId}:${i.sha.slice(0, 16)}`, i.route as string]));
  for (const p of pairs) {
    const route = bySha.get(`${p.brandId}:${p.sha16}`);
    if (route) out.set(p.adId, route);
  }
  return out;
}

export function routeOf(row: ReportRow, known: Map<string, string>): string | null {
  return known.get(row.id) ?? row.name.match(/\|\s*R:([^|]+)$/)?.[1]?.trim() ?? null;
}

export type ScopedReport = {
  mode: 'demo' | 'live';
  account: Account | null;
  rows: ReportRow[];
  /** brand id per row id; NOT_MATCHED when nobody could be matched */
  brandOf: Map<string, string>;
  brandNames: Map<string, string>;
  routes: Map<string, string>;
};

function reportVia(mode: 'demo' | 'live', acct: ReturnType<typeof accountCtx>, level: Level, range: DateRange, purchaseAction: string | null) {
  return viaStore(mode, `r2|${level}|${JSON.stringify(range)}|${purchaseAction ?? ''}`, acct.accountId, () => providerFor(mode).report(acct, { level, range, purchaseAction }));
}

export async function loadRows(brand: Brand, account: Account | null, level: Level, range: DateRange): Promise<ScopedReport> {
  const mode: 'demo' | 'live' = account && readAllowed(account) ? 'live' : 'demo';
  const provider = providerFor(mode);
  const acct = accountCtx(brand, account, mode);
  const keys = await brandKeys(mode === 'live' ? account : null);
  const { since, until } = rangeDays(range);
  const saved = mode === 'live' && account ? await savedState(account) : null;
  const fromDb = saved !== null && covers(saved, since);
  if (fromDb) noteSaved(saved.lastOk);
  const [rows, campaigns, placements, known] = await Promise.all([
    fromDb ? dbReport(acct.accountId, level, since, until) : reportVia(mode, acct, level, range, account?.purchaseAction ?? null),
    level === 'campaign' ? Promise.resolve(null) : fromDb ? dbReport(acct.accountId, 'campaign', since, until) : reportVia(mode, acct, 'campaign', range, account?.purchaseAction ?? null),
    fromDb ? dbPlacements(acct.accountId) : viaStore(mode, 'p', acct.accountId, () => provider.placements(acct)),
    knownCampaigns(mode === 'live' ? account : null)
  ]);
  const camps = (campaigns ?? rows).map(r => ({ id: r.id, name: r.name }));
  const att = attribute(camps, placements, keys);
  const campaignBrand = (id: string) => known.get(id) ?? att.campaign.get(id) ?? null;
  const brandOf = new Map<string, string>();
  for (const r of rows) {
    const b = level === 'campaign' ? campaignBrand(r.id) : level === 'adset' ? (known.get(r.campaignId) ?? att.adset.get(r.id) ?? campaignBrand(r.campaignId)) : (known.get(r.campaignId) ?? att.ad.get(r.id) ?? campaignBrand(r.campaignId));
    brandOf.set(r.id, b ?? NOT_MATCHED);
  }
  const routes = level === 'ad' ? await routesByAd(mode === 'live' ? account : null, keys.map(k => k.id)) : new Map<string, string>();
  return { mode, account, rows, brandOf, brandNames: new Map(keys.map(k => [k.id, k.name])), routes };
}

/** Daily totals for the chart; pass campaignIds to keep only campaigns in scope. */
export async function loadDaily(brand: Brand, account: Account | null, range: DateRange, campaignIds?: Set<string>, level: 'campaign' | 'adset' = 'campaign') {
  const mode: 'demo' | 'live' = account && readAllowed(account) ? 'live' : 'demo';
  const acct = accountCtx(brand, account, mode);
  const pa = account?.purchaseAction ?? null;
  const { since, until } = rangeDays(range);
  const saved = mode === 'live' && account ? await savedState(account) : null;
  const fromDb = saved !== null && covers(saved, since);
  if (fromDb) noteSaved(saved.lastOk);
  const rows = fromDb
    ? await dbDaily(acct.accountId, level, since, until)
    : await viaStore(mode, `d2|${level}|${JSON.stringify(range)}|${pa ?? ''}`, acct.accountId, () => providerFor(mode).daily(acct, { range, purchaseAction: pa, level }));
  return { rows: campaignIds ? rows.filter(r => campaignIds.has(r.campaignId)) : rows, since, until };
}

export async function loadFunds(brand: Brand, account: Account | null) {
  const mode: 'demo' | 'live' = account && readAllowed(account) ? 'live' : 'demo';
  const acct = accountCtx(brand, account, mode);
  return viaStore(mode, 'f', acct.accountId, () => providerFor(mode).funds(acct, account?.name ?? 'Demo account'));
}

export async function checkAccountAccess(brand: Brand, account: Account) {
  // Reading needs only the token; live launching stays off until META_LIVE_ENABLED=1.
  const token = tokenFrom(account.tokenEnv);
  if (!token) return { ok: false, problems: [`No token named ${account.tokenEnv || '(none)'} is on the server yet`], found: {} };
  const shape = tokenShapeProblem(token);
  if (shape) return { ok: false, problems: [shape], found: {} };
  const ctx = { ...accountCtx(brand, account, 'live'), token };
  const report = await providerFor('live').checkAccess(ctx);
  if (!report.ok && report.problems.some(p => /invalid application id/i.test(p))) {
    report.problems.push('Meta could not match this token to a working app. Usually the saved value is not the system user token, the app it was made for was deleted or restricted, or the service still uses an older secret version.');
  }
  return report;
}

/** Numbers split by age, gender, placement, region, device or hour, for the campaigns in scope. */
export async function loadBreakdown(brand: Brand, account: Account | null, range: DateRange, kind: BreakdownKind) {
  const mode: 'demo' | 'live' = account && readAllowed(account) ? 'live' : 'demo';
  const acct = accountCtx(brand, account, mode);
  const pa = account?.purchaseAction ?? null;
  const { since, until } = rangeDays(range);
  const saved = mode === 'live' && account ? await savedState(account) : null;
  if (saved && covers(saved, since, kind === 'hour' ? 'hourly' : 'breakdown')) {
    noteSaved(saved.lastOk);
    return dbBreakdown(acct.accountId, kind, since, until);
  }
  return viaStore(mode, `b|${kind}|${JSON.stringify(range)}|${pa ?? ''}`, acct.accountId, () => providerFor(mode).breakdown(acct, { range, purchaseAction: pa, kind }));
}

/** Our own picture for each ad this tool built (a fallback when Meta sends no thumbnail). */
export async function ownThumbnails(account: Account | null, brandIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const rows = await db
    .select({ map: launches.map, brandId: launches.brandId })
    .from(launches)
    .where(account ? and(eq(launches.adAccountId, account.id), eq(launches.mode, 'live')) : eq(launches.mode, 'demo'));
  const pairs: Array<{ adId: string; sha16: string; brandId: string }> = [];
  for (const r of rows) for (const [key, adId] of Object.entries(r.map.ads ?? {})) pairs.push({ adId, sha16: key.split('#')[1] ?? '', brandId: r.brandId });
  if (!pairs.length || !brandIds.length) return out;
  const imgs = await db.select({ sha: assets.sha256, key: assets.storageKey, brandId: assets.brandId }).from(assets).where(inArray(assets.brandId, brandIds));
  const bySha = new Map(imgs.map(i => [`${i.brandId}:${i.sha.slice(0, 16)}`, i.key]));
  for (const p of pairs) {
    const k = bySha.get(`${p.brandId}:${p.sha16}`);
    if (k) out.set(p.adId, `/api/files/${k}`);
  }
  return out;
}

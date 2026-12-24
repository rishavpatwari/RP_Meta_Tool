import { and, desc, eq, sql } from 'drizzle-orm';
import { db, pool } from '@/db';
import { metaSyncRuns } from '@/db/schema';
import type { BreakdownKind, BreakdownRow, DailyRow, ReportRow } from '@/lib/meta';
import type { AdPlacement } from '@/lib/report/attribution';
import { emptyMetrics, type Level, type Metrics } from '@/lib/report/metrics';
import { KEEP_BREAKDOWN_DAYS, KEEP_HOURLY_DAYS, addDays, istDay } from './days';

/** Where the saved Meta numbers stand for one ad account. */
export type SyncState = {
  /** first day that a full sync has saved; null until the first 30-day sync finishes */
  coveredSince: string | null;
  lastOk: Date | null;
  running: typeof metaSyncRuns.$inferSelect | null;
  last: typeof metaSyncRuns.$inferSelect | null;
  /** failed syncs in a row, newest first */
  failedInRow: number;
};

export async function syncState(accountKey: string): Promise<SyncState> {
  const recent = await db.select().from(metaSyncRuns).where(eq(metaSyncRuns.accountKey, accountKey)).orderBy(desc(metaSyncRuns.startedAt)).limit(10);
  const [cov] = await db
    .select({ since: sql<string | null>`min(${metaSyncRuns.since})` })
    .from(metaSyncRuns)
    .where(and(eq(metaSyncRuns.accountKey, accountKey), eq(metaSyncRuns.status, 'ok'), sql`${metaSyncRuns.mode} in ('backfill','nightly')`));
  const [ok] = await db
    .select({ at: metaSyncRuns.finishedAt })
    .from(metaSyncRuns)
    .where(and(eq(metaSyncRuns.accountKey, accountKey), eq(metaSyncRuns.status, 'ok')))
    .orderBy(desc(metaSyncRuns.finishedAt))
    .limit(1);
  let failedInRow = 0;
  for (const r of recent) {
    if (r.status === 'running') continue;
    if (r.status === 'failed') failedInRow++;
    else break;
  }
  const running = recent.find(r => r.status === 'running' && Date.now() - r.heartbeatAt.getTime() < 10 * 60_000) ?? null;
  return { coveredSince: cov?.since ? String(cov.since).slice(0, 10) : null, lastOk: ok?.at ?? null, running, last: recent.find(r => r.status !== 'running') ?? null, failedInRow };
}

/** Can a date range be answered from the saved numbers? */
export function covers(state: SyncState | null, since: string, kind: 'daily' | 'hourly' | 'breakdown' = 'daily', today = istDay()): boolean {
  if (!state?.coveredSince || since < state.coveredSince) return false;
  if (kind === 'hourly') return since >= addDays(today, -(KEEP_HOURLY_DAYS - 1));
  if (kind === 'breakdown') return since >= addDays(today, -(KEEP_BREAKDOWN_DAYS - 1));
  return true;
}

const M = `coalesce(sum(spend),0)::float8 as spend, coalesce(sum(impressions),0)::float8 as impressions, coalesce(sum(clicks),0)::float8 as clicks,
  coalesce(sum(purchases),0)::float8 as purchases, coalesce(sum(meta_purchases),0)::float8 as meta_purchases, coalesce(sum(purchase_value),0)::float8 as purchase_value,
  coalesce(sum(landing_page_views),0)::float8 as lpv, coalesce(sum(add_to_cart),0)::float8 as atc, coalesce(sum(initiate_checkout),0)::float8 as ic`;
type MRow = { spend: number; impressions: number; clicks: number; purchases: number; meta_purchases: number; purchase_value: number; lpv: number; atc: number; ic: number; reach?: number };
const toMetrics = (r: MRow): Metrics => ({
  ...emptyMetrics(),
  spend: Number(r.spend) || 0,
  impressions: Number(r.impressions) || 0,
  reach: Number(r.reach ?? 0) || 0,
  clicks: Number(r.clicks) || 0,
  purchases: Number(r.purchases) || 0,
  metaPurchases: Number(r.meta_purchases) || 0,
  purchaseValue: Number(r.purchase_value) || 0,
  landingPageViews: Number(r.lpv) || 0,
  addToCart: Number(r.atc) || 0,
  initiateCheckout: Number(r.ic) || 0
});

/**
 * Campaigns, ad sets or ads with their numbers for the days, from the saved copy.
 * Reach is added up day by day, so across several days it counts some people twice.
 */
export async function dbReport(accountKey: string, level: Level, since: string, until: string): Promise<ReportRow[]> {
  const r = await pool.query(
    `select o.*, ${M.replace(/sum\((\w+)\)/g, 'sum(d.$1)')}, coalesce(sum(d.reach),0)::float8 as reach
       from meta_objects o
       left join meta_daily d on d.account_key = o.account_key and d.level = o.level and d.object_id = o.id and d.day between $3 and $4
      where o.account_key = $1 and o.level = $2
      group by o.account_key, o.id
     having o.status <> 'ARCHIVED' or coalesce(sum(d.spend),0) > 0`,
    [accountKey, level, since, until]
  );
  return r.rows.map(o => ({
    level,
    id: String(o.id),
    name: String(o.name ?? ''),
    status: String(o.status ?? ''),
    campaignId: String(o.campaign_id ?? ''),
    campaignName: String(o.campaign_name ?? ''),
    adsetId: o.adset_id ?? null,
    adsetName: o.adset_name ?? null,
    dailyBudget: o.daily_budget === null ? null : Number(o.daily_budget),
    m: toMetrics(o),
    createdTime: o.created_time ? new Date(o.created_time).toISOString() : null,
    learning: o.learning ?? null,
    bid: o.bid ?? null,
    thumbnail: o.thumbnail ?? null
  }));
}

/** Each campaign's (or ad set's) numbers per day, from the saved copy. */
export async function dbDaily(accountKey: string, level: 'campaign' | 'adset', since: string, until: string): Promise<DailyRow[]> {
  const r = await pool.query(
    `select d.object_id, to_char(d.day,'YYYY-MM-DD') as day, coalesce(o.campaign_id, '') as campaign_id, ${M}, coalesce(sum(d.reach),0)::float8 as reach
       from meta_daily d left join meta_objects o on o.account_key = d.account_key and o.id = d.object_id
      where d.account_key = $1 and d.level = $2 and d.day between $3 and $4
      group by d.object_id, d.day, o.campaign_id`,
    [accountKey, level, since, until]
  );
  return r.rows.map(x => ({ date: x.day, campaignId: level === 'campaign' ? x.object_id : x.campaign_id, adsetId: level === 'adset' ? x.object_id : null, m: toMetrics(x) }));
}

/** Numbers per slice for each campaign; the hour split comes from the hourly table. */
export async function dbBreakdown(accountKey: string, kind: BreakdownKind, since: string, until: string): Promise<BreakdownRow[]> {
  const r =
    kind === 'hour'
      ? await pool.query(
          `select object_id as campaign_id, lpad(hour::text, 2, '0') as slice, ${M} from meta_hourly
            where account_key = $1 and level = 'campaign' and day between $2 and $3 group by object_id, hour`,
          [accountKey, since, until]
        )
      : await pool.query(
          `select campaign_id, slice, ${M}, coalesce(sum(reach),0)::float8 as reach from meta_breakdowns
            where account_key = $1 and kind = $2 and day between $3 and $4 group by campaign_id, slice`,
          [accountKey, kind, since, until]
        );
  return r.rows.map(x => ({ campaignId: String(x.campaign_id), key: String(x.slice), m: toMetrics(x) }));
}

/** The Page and Instagram account each ad runs from, as last seen. */
export async function dbPlacements(accountKey: string): Promise<AdPlacement[]> {
  const r = await pool.query(`select id, adset_id, campaign_id, page_id, instagram_id from meta_objects where account_key = $1 and level = 'ad'`, [accountKey]);
  return r.rows.map(x => ({ adId: x.id, adsetId: x.adset_id ?? '', campaignId: x.campaign_id ?? '', pageId: x.page_id ?? null, instagramId: x.instagram_id ?? null }));
}

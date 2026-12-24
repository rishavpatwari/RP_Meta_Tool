import { and, desc, eq, lt, sql } from 'drizzle-orm';
import { db, pool } from '@/db';
import { adAccounts, brands, metaBreakdowns, metaDaily, metaHourly, metaObjects, metaSyncRuns } from '@/db/schema';
import { accountCtx, tokenFrom, type BreakdownKind } from '@/lib/meta';
import { LiveProvider } from '@/lib/meta/live';
import { metricsFromInsight, type Level } from '@/lib/report/metrics';
import { attribute, type AdPlacement } from '@/lib/report/attribution';
import { brandKeys, knownCampaigns } from '@/lib/report/service';
import { KEEP_BREAKDOWN_DAYS, KEEP_HOURLY_DAYS, addDays, istDay } from './days';

export { KEEP_BREAKDOWN_DAYS, KEEP_HOURLY_DAYS, addDays, istDay };

type Account = typeof adAccounts.$inferSelect;
type J = Record<string, unknown>;
export type SyncMode = 'quick' | 'nightly' | 'backfill';
export type SyncTrigger = 'schedule' | 'button';

/** Days each kind of sync reads, counting today (India time). */
export const SYNC_DAYS: Record<SyncMode, { daily: number; hourly: number; breakdowns: number }> = {
  quick: { daily: 2, hourly: 2, breakdowns: 0 },
  nightly: { daily: 28, hourly: 2, breakdowns: 28 },
  backfill: { daily: 30, hourly: 30, breakdowns: 30 }
};

const BREAKDOWN_SPECS: Array<[Exclude<BreakdownKind, 'hour'>, string, (r: J) => string]> = [
  ['age', 'age', r => String(r.age ?? 'unknown')],
  ['gender', 'gender', r => String(r.gender ?? 'unknown')],
  ['age_gender', 'age,gender', r => `${r.age ?? '?'} · ${r.gender ?? '?'}`],
  ['placement', 'publisher_platform,platform_position', r => `${r.publisher_platform ?? '?'} · ${r.platform_position ?? '?'}`],
  ['platform', 'publisher_platform', r => String(r.publisher_platform ?? 'unknown')],
  ['region', 'region', r => String(r.region ?? 'unknown')],
  ['device', 'impression_device', r => String(r.impression_device ?? 'unknown')]
];

const LEVEL_WORD: Record<Level, string> = { campaign: 'Campaigns', adset: 'Ad sets', ad: 'Ads' };
const short = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** Every ad account that has a token on the server, once each. */
export async function syncableAccounts(): Promise<Account[]> {
  const all = await db.select().from(adAccounts);
  return all.filter(a => tokenFrom(a.tokenEnv));
}

/** Runs marked running whose heartbeat stopped (the server restarted) are closed as failed. */
async function closeStale(accountKey: string) {
  await db
    .update(metaSyncRuns)
    .set({ status: 'failed', error: 'Stopped without finishing (the server restarted or timed out)', finishedAt: new Date() })
    .where(and(eq(metaSyncRuns.accountKey, accountKey), eq(metaSyncRuns.status, 'running'), lt(metaSyncRuns.heartbeatAt, new Date(Date.now() - 10 * 60_000))));
}

export async function runningSync(accountKey: string) {
  await closeStale(accountKey);
  const [r] = await db.select().from(metaSyncRuns).where(and(eq(metaSyncRuns.accountKey, accountKey), eq(metaSyncRuns.status, 'running'))).orderBy(desc(metaSyncRuns.startedAt)).limit(1);
  return r ?? null;
}

/** Has this account ever finished a sync that covered a whole range of days? */
export async function hasBackfill(accountKey: string): Promise<boolean> {
  const [r] = await db
    .select({ id: metaSyncRuns.id })
    .from(metaSyncRuns)
    .where(and(eq(metaSyncRuns.accountKey, accountKey), eq(metaSyncRuns.status, 'ok'), sql`${metaSyncRuns.mode} in ('backfill','nightly')`))
    .limit(1);
  return !!r;
}

async function upsertMany<T>(rows: T[], write: (chunk: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += 500) await write(rows.slice(i, i + 500));
}

const metricRow = (r: J, purchaseAction: string | null) => {
  const m = metricsFromInsight(r, purchaseAction);
  return {
    spend: m.spend,
    impressions: m.impressions,
    clicks: m.clicks,
    purchases: m.purchases,
    metaPurchases: m.metaPurchases ?? m.purchases,
    purchaseValue: m.purchaseValue,
    landingPageViews: m.landingPageViews,
    addToCart: m.addToCart,
    initiateCheckout: m.initiateCheckout
  };
};
const metricSet = {
  spend: sql`excluded.spend`,
  impressions: sql`excluded.impressions`,
  clicks: sql`excluded.clicks`,
  purchases: sql`excluded.purchases`,
  metaPurchases: sql`excluded.meta_purchases`,
  purchaseValue: sql`excluded.purchase_value`,
  landingPageViews: sql`excluded.landing_page_views`,
  addToCart: sql`excluded.add_to_cart`,
  initiateCheckout: sql`excluded.initiate_checkout`,
  syncedAt: sql`now()`
};

/**
 * Reads Meta and saves the numbers in our database. Only reads from Meta.
 * Only one sync per ad account runs at a time; a second request gets the running one back.
 */
export async function runMetaSync(account: Account, mode: SyncMode, trigger: SyncTrigger, opts: { provider?: LiveProvider; today?: string } = {}): Promise<{ runId: number; status: 'ok' | 'failed' | 'busy'; error?: string | null }> {
  const accountKey = account.metaAccountId;
  const client = await pool.connect();
  const lockKey = `meta-sync:${accountKey}`;
  try {
    const got = await client.query<{ ok: boolean }>('select pg_try_advisory_lock(hashtext($1)) as ok', [lockKey]);
    if (!got.rows[0]?.ok) {
      const running = await runningSync(accountKey);
      return { runId: running?.id ?? 0, status: 'busy' };
    }
    await closeStale(accountKey);
    return await doSync(account, mode, trigger, opts);
  } finally {
    await client.query('select pg_advisory_unlock(hashtext($1))', [lockKey]).catch(() => undefined);
    client.release();
  }
}

async function doSync(account: Account, mode: SyncMode, trigger: SyncTrigger, opts: { provider?: LiveProvider; today?: string }) {
  const accountKey = account.metaAccountId;
  const provider = opts.provider ?? new LiveProvider();
  const [anyBrand] = await db.select().from(brands).limit(1);
  const acct = { ...accountCtx(anyBrand, account, 'live'), token: tokenFrom(account.tokenEnv) };
  const pa = account.purchaseAction ?? null;
  const today = opts.today ?? istDay();
  const days = SYNC_DAYS[mode];
  const dailySince = addDays(today, -(days.daily - 1));
  const hourlySince = addDays(today, -(days.hourly - 1));
  const bdSince = days.breakdowns ? addDays(today, -(days.breakdowns - 1)) : null;

  const levels: Level[] = ['campaign', 'adset', 'ad'];
  const steps: Array<{ label: string; run: (note: (s: string) => Promise<void>) => Promise<number> }> = [];

  // 1. what exists (names, status, budgets, learning, pictures, Page / Instagram)
  const objs: Record<Level, J[]> = { campaign: [], adset: [], ad: [] };
  for (const level of levels) {
    steps.push({
      label: `${LEVEL_WORD[level]}: names, status and budgets`,
      run: async () => {
        objs[level] = await provider.syncObjects(acct, level);
        const rows = objs[level].map(o => {
          const camp = (o.campaign ?? {}) as J;
          const set = (o.adset ?? {}) as J;
          const cr = (o.creative ?? {}) as { actor_id?: string; object_story_spec?: { page_id?: string; instagram_user_id?: string } };
          return {
            accountKey,
            id: String(o.id),
            level,
            name: String(o.name ?? ''),
            status: String(o.effective_status ?? ''),
            campaignId: level === 'campaign' ? String(o.id) : String(camp.id ?? ''),
            campaignName: level === 'campaign' ? String(o.name ?? '') : String(camp.name ?? ''),
            adsetId: level === 'campaign' ? null : level === 'adset' ? String(o.id) : String(set.id ?? ''),
            adsetName: level === 'campaign' ? null : level === 'adset' ? String(o.name ?? '') : String(set.name ?? ''),
            dailyBudget: o.daily_budget ? Number(o.daily_budget) / 100 : null,
            createdTime: o.created_time ? new Date(String(o.created_time)) : null,
            learning: (o._learning as string | null) ?? null,
            bid: (o._bid as { strategy: string | null; amount: number | null; roasFloor: number | null } | null) ?? null,
            thumbnail: (o._thumb as string | null) ?? null,
            pageId: level === 'ad' ? cr.object_story_spec?.page_id ?? cr.actor_id ?? null : null,
            instagramId: level === 'ad' ? cr.object_story_spec?.instagram_user_id ?? null : null,
            seenAt: new Date()
          };
        });
        await upsertMany(rows, chunk =>
          db
            .insert(metaObjects)
            .values(chunk)
            .onConflictDoUpdate({
              target: [metaObjects.accountKey, metaObjects.id],
              set: {
                level: sql`excluded.level`,
                name: sql`excluded.name`,
                status: sql`excluded.status`,
                campaignId: sql`excluded.campaign_id`,
                campaignName: sql`excluded.campaign_name`,
                adsetId: sql`excluded.adset_id`,
                adsetName: sql`excluded.adset_name`,
                dailyBudget: sql`excluded.daily_budget`,
                createdTime: sql`excluded.created_time`,
                learning: sql`excluded.learning`,
                bid: sql`excluded.bid`,
                thumbnail: sql`coalesce(excluded.thumbnail, ${metaObjects.thumbnail})`,
                pageId: sql`coalesce(excluded.page_id, ${metaObjects.pageId})`,
                instagramId: sql`coalesce(excluded.instagram_id, ${metaObjects.instagramId})`,
                seenAt: sql`excluded.seen_at`
              }
            })
        );
        return rows.length;
      }
    });
  }

  const idField = (level: Level) => (level === 'campaign' ? 'campaign_id' : level === 'adset' ? 'adset_id' : 'ad_id');
  const nameFields = 'campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name';
  /** Objects only seen in the numbers (deleted or archived) still get a name. */
  const rememberNames = async (level: Level, rows: J[]) => {
    const seen = new Map<string, J>();
    for (const r of rows) seen.set(String(r[idField(level)]), r);
    const list = [...seen].map(([id, r]) => ({
      accountKey,
      id,
      level,
      name: String(r[`${level === 'adset' ? 'adset' : level}_name`] ?? ''),
      status: 'ARCHIVED',
      campaignId: String(r.campaign_id ?? ''),
      campaignName: String(r.campaign_name ?? ''),
      adsetId: level === 'campaign' ? null : String(r.adset_id ?? ''),
      adsetName: level === 'campaign' ? null : String(r.adset_name ?? '')
    }));
    await upsertMany(list, chunk => db.insert(metaObjects).values(chunk).onConflictDoNothing());
  };
  const background = mode !== 'quick';

  // 2. day by day, with reach and frequency
  for (const level of levels) {
    steps.push({
      label: `${LEVEL_WORD[level]}: day by day, ${short(dailySince)} to ${short(today)}`,
      run: async note => {
        const rows = await provider.syncInsights(
          acct,
          { level, fields: `${nameFields},spend,impressions,reach,frequency,inline_link_clicks,actions,action_values`, time_range: { since: dailySince, until: today }, time_increment: '1' },
          { background, onWait: pct => void note(`Meta is preparing the report: ${Math.round(pct)}%`) }
        );
        await rememberNames(level, rows);
        const out = rows.map(r => ({
          accountKey,
          level,
          objectId: String(r[idField(level)]),
          day: String(r.date_start),
          reach: Number(r.reach) || 0,
          frequency: r.frequency === undefined ? null : Number(r.frequency) || null,
          ...metricRow(r, pa)
        }));
        await upsertMany(out, chunk =>
          db
            .insert(metaDaily)
            .values(chunk)
            .onConflictDoUpdate({ target: [metaDaily.accountKey, metaDaily.level, metaDaily.objectId, metaDaily.day], set: { ...metricSet, reach: sql`excluded.reach`, frequency: sql`excluded.frequency` } })
        );
        return out.length;
      }
    });
  }

  // 3. hour by hour (account time; Meta gives no reach per hour)
  for (const level of levels) {
    steps.push({
      label: `${LEVEL_WORD[level]}: hour by hour, ${short(hourlySince)} to ${short(today)}`,
      run: async note => {
        const rows = await provider.syncInsights(
          acct,
          { level, fields: `${nameFields},spend,impressions,inline_link_clicks,actions,action_values`, breakdowns: 'hourly_stats_aggregated_by_advertiser_time_zone', time_range: { since: hourlySince, until: today }, time_increment: '1' },
          { background, onWait: pct => void note(`Meta is preparing the report: ${Math.round(pct)}%`) }
        );
        await rememberNames(level, rows);
        const out = rows.map(r => ({
          accountKey,
          level,
          objectId: String(r[idField(level)]),
          day: String(r.date_start),
          hour: Number(String(r.hourly_stats_aggregated_by_advertiser_time_zone ?? '00').slice(0, 2)) || 0,
          ...metricRow(r, pa)
        }));
        await upsertMany(out, chunk =>
          db.insert(metaHourly).values(chunk).onConflictDoUpdate({ target: [metaHourly.accountKey, metaHourly.level, metaHourly.objectId, metaHourly.day, metaHourly.hour], set: metricSet })
        );
        return out.length;
      }
    });
  }

  // 4. breakdowns (nightly and first run)
  if (bdSince) {
    for (const [kind, breakdowns, keyOf] of BREAKDOWN_SPECS) {
      steps.push({
        label: `Split by ${kind.replace('_', ' and ')}, ${short(bdSince)} to ${short(today)}`,
        run: async note => {
          const rows = await provider.syncInsights(
            acct,
            { level: 'campaign', fields: 'campaign_id,spend,impressions,reach,inline_link_clicks,actions,action_values', breakdowns, time_range: { since: bdSince, until: today }, time_increment: '1' },
            { background, onWait: pct => void note(`Meta is preparing the report: ${Math.round(pct)}%`) }
          );
          const out = rows.map(r => ({ accountKey, kind, campaignId: String(r.campaign_id), day: String(r.date_start), slice: keyOf(r), reach: Number(r.reach) || 0, ...metricRow(r, pa) }));
          await upsertMany(out, chunk =>
            db
              .insert(metaBreakdowns)
              .values(chunk)
              .onConflictDoUpdate({ target: [metaBreakdowns.accountKey, metaBreakdowns.kind, metaBreakdowns.campaignId, metaBreakdowns.day, metaBreakdowns.slice], set: { ...metricSet, reach: sql`excluded.reach` } })
          );
          return out.length;
        }
      });
    }
  }

  // 5. which brand each campaign, ad set and ad belongs to
  steps.push({
    label: 'Matching each campaign to its brand',
    run: async () => {
      const all = await db.select().from(metaObjects).where(eq(metaObjects.accountKey, accountKey));
      const keys = await brandKeys(account);
      const known = await knownCampaigns(account);
      const placements: AdPlacement[] = all.filter(o => o.level === 'ad').map(o => ({ adId: o.id, adsetId: o.adsetId ?? '', campaignId: o.campaignId, pageId: o.pageId, instagramId: o.instagramId }));
      const att = attribute(all.filter(o => o.level === 'campaign').map(o => ({ id: o.id, name: o.name })), placements, keys);
      const campaignBrand = (id: string) => known.get(id) ?? att.campaign.get(id) ?? null;
      const updates = all.map(o => ({
        id: o.id,
        brandId: (o.level === 'campaign' ? campaignBrand(o.id) : o.level === 'adset' ? known.get(o.campaignId) ?? att.adset.get(o.id) ?? campaignBrand(o.campaignId) : known.get(o.campaignId) ?? att.ad.get(o.id) ?? campaignBrand(o.campaignId)) ?? null
      }));
      for (let i = 0; i < updates.length; i += 500) {
        const chunk = updates.slice(i, i + 500);
        await pool.query(
          `update meta_objects m set brand_id = v.brand_id::uuid from (select unnest($2::text[]) as id, unnest($3::text[]) as brand_id) v where m.account_key = $1 and m.id = v.id`,
          [accountKey, chunk.map(u => u.id), chunk.map(u => u.brandId)]
        );
      }
      return updates.length;
    }
  });

  // 6. tidy up old hourly and breakdown rows
  if (mode !== 'quick') {
    steps.push({
      label: 'Removing hourly rows older than 30 days and splits older than 90',
      run: async () => {
        await db.delete(metaHourly).where(and(eq(metaHourly.accountKey, accountKey), lt(metaHourly.day, addDays(today, -KEEP_HOURLY_DAYS))));
        await db.delete(metaBreakdowns).where(and(eq(metaBreakdowns.accountKey, accountKey), lt(metaBreakdowns.day, addDays(today, -KEEP_BREAKDOWN_DAYS))));
        return 0;
      }
    });
  }

  const [run] = await db
    .insert(metaSyncRuns)
    .values({ accountKey, mode, trigger, status: 'running', step: 'Starting', stepsTotal: steps.length, since: [dailySince, hourlySince, bdSince ?? dailySince].sort()[0], until: today })
    .returning();
  let rowsDone = 0;
  let firstError: string | null = null;
  let lastNote = 0;
  const progress = async (patch: Partial<typeof metaSyncRuns.$inferInsert>) => {
    await db.update(metaSyncRuns).set({ ...patch, heartbeatAt: new Date() }).where(eq(metaSyncRuns.id, run.id));
  };
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    await progress({ step: s.label, stepsDone: i, rows: rowsDone });
    try {
      rowsDone += await s.run(async extra => {
        if (Date.now() - lastNote < 4000) return;
        lastNote = Date.now();
        await progress({ step: `${s.label} · ${extra}` }).catch(() => undefined);
      });
    } catch (e) {
      const msg = (e as Error).message;
      firstError = firstError ?? `${s.label}: ${msg}`;
      // A bad token or missing permission fails every step the same way: stop now.
      if (/token|OAuth|permission|code 190|code 200\b|code 10\b/i.test(msg)) break;
    }
  }
  const status = firstError ? 'failed' : 'ok';
  await progress({ status, step: firstError ? 'Finished with a problem' : 'Done', stepsDone: steps.length, rows: rowsDone, error: firstError, finishedAt: new Date() });
  return { runId: run.id, status: status as 'ok' | 'failed', error: firstError };
}

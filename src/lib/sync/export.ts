import { pool } from '@/db';
import type { ZipEntry } from '@/lib/zip';

/** Which rows go in the download: one ad account, a date range and a brand filter. */
export type ExportScope = {
  accountKey: string;
  accountName: string;
  since: string;
  until: string;
  /** a brand id, 'all' for the whole account, or 'none' for rows matched to no brand */
  brand: string;
  brandNames: Map<string, string>;
  lastSync: Date | null;
};

const BATCH = 5000;

const cell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : typeof v === 'number' ? (Number.isFinite(v) ? String(Math.round(v * 100) / 100) : '') : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) && typeof v !== 'number' ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const line = (vals: unknown[]) => vals.map(cell).join(',') + '\r\n';
const div = (a: number, b: number, k = 1) => (b > 0 ? (a / b) * k : null);

function brandWhere(scope: ExportScope, alias: string, params: unknown[]): string {
  if (scope.brand === 'all') return '';
  if (scope.brand === 'none') return ` and ${alias}.brand_id is null`;
  params.push(scope.brand);
  return ` and ${alias}.brand_id = $${params.length}::uuid`;
}

const LEVEL_COLS: Record<'campaign' | 'adset' | 'ad', string[]> = {
  campaign: ['campaign_id', 'campaign_name'],
  adset: ['campaign_id', 'campaign_name', 'adset_id', 'adset_name'],
  ad: ['campaign_id', 'campaign_name', 'adset_id', 'adset_name', 'ad_id', 'ad_name']
};

function idCols(level: 'campaign' | 'adset' | 'ad', r: Record<string, unknown>) {
  const name = String(r.name ?? '');
  if (level === 'campaign') return [r.object_id, name || r.campaign_name];
  if (level === 'adset') return [r.campaign_id, r.campaign_name, r.object_id, name];
  return [r.campaign_id, r.campaign_name, r.adset_id, r.adset_name, r.object_id, name];
}

const METRIC_HEAD = ['spend', 'impressions', 'link_clicks', 'ctr_pct', 'cpc', 'cpm', 'purchases', 'meta_purchases', 'purchase_value', 'roas', 'cost_per_purchase', 'landing_page_views', 'adds_to_cart', 'checkouts_initiated'];
const metricVals = (r: Record<string, number>) => {
  const spend = Number(r.spend);
  const imp = Number(r.impressions);
  const clicks = Number(r.clicks);
  const p = Number(r.purchases);
  return [spend, imp, clicks, div(clicks, imp, 100), div(spend, clicks), div(spend, imp, 1000), p, Number(r.meta_purchases), Number(r.purchase_value), div(Number(r.purchase_value), spend), div(spend, p), Number(r.landing_page_views), Number(r.add_to_cart), Number(r.initiate_checkout)];
};

/** Day-by-day rows for one level, read straight from the database in batches. */
async function* dailyCsv(scope: ExportScope, level: 'campaign' | 'adset' | 'ad'): AsyncGenerator<string> {
  yield '\uFEFF' + line(['date', 'brand', ...LEVEL_COLS[level], 'status', 'reach', 'frequency', ...METRIC_HEAD]);
  let last: [string, string] = ['0001-01-01', ''];
  for (;;) {
    const params: unknown[] = [scope.accountKey, level, scope.since, scope.until, last[0], last[1]];
    const where = brandWhere(scope, 'o', params);
    const r = await pool.query(
      `select to_char(d.day,'YYYY-MM-DD') as day, d.object_id, d.reach, d.frequency, d.spend, d.impressions, d.clicks, d.purchases, d.meta_purchases, d.purchase_value,
              d.landing_page_views, d.add_to_cart, d.initiate_checkout, o.name, o.status, o.brand_id, o.campaign_id, o.campaign_name, o.adset_id, o.adset_name
         from meta_daily d left join meta_objects o on o.account_key = d.account_key and o.id = d.object_id
        where d.account_key = $1 and d.level = $2 and d.day between $3 and $4 and (d.day, d.object_id) > ($5::date, $6)${where}
        order by d.day, d.object_id limit ${BATCH}`,
      params
    );
    if (!r.rows.length) break;
    let out = '';
    for (const x of r.rows) out += line([x.day, scope.brandNames.get(x.brand_id) ?? 'Not matched', ...idCols(level, x), x.status, Number(x.reach), x.frequency === null ? null : Number(x.frequency), ...metricVals(x)]);
    yield out;
    const l = r.rows[r.rows.length - 1];
    last = [l.day, l.object_id];
    if (r.rows.length < BATCH) break;
  }
}

/** Hour-by-hour rows for one level. Meta gives no reach per hour. */
async function* hourlyCsv(scope: ExportScope, level: 'campaign' | 'adset' | 'ad'): AsyncGenerator<string> {
  yield '\uFEFF' + line(['date', 'hour', 'brand', ...LEVEL_COLS[level], 'status', ...METRIC_HEAD]);
  let last: [string, string, number] = ['0001-01-01', '', -1];
  for (;;) {
    const params: unknown[] = [scope.accountKey, level, scope.since, scope.until, last[0], last[1], last[2]];
    const where = brandWhere(scope, 'o', params);
    const r = await pool.query(
      `select to_char(h.day,'YYYY-MM-DD') as day, h.object_id, h.hour, h.spend, h.impressions, h.clicks, h.purchases, h.meta_purchases, h.purchase_value,
              h.landing_page_views, h.add_to_cart, h.initiate_checkout, o.name, o.status, o.brand_id, o.campaign_id, o.campaign_name, o.adset_id, o.adset_name
         from meta_hourly h left join meta_objects o on o.account_key = h.account_key and o.id = h.object_id
        where h.account_key = $1 and h.level = $2 and h.day between $3 and $4 and (h.day, h.object_id, h.hour) > ($5::date, $6, $7::smallint)${where}
        order by h.day, h.object_id, h.hour limit ${BATCH}`,
      params
    );
    if (!r.rows.length) break;
    let out = '';
    for (const x of r.rows) out += line([x.day, `${String(x.hour).padStart(2, '0')}:00`, scope.brandNames.get(x.brand_id) ?? 'Not matched', ...idCols(level, x), x.status, ...metricVals(x)]);
    yield out;
    const l = r.rows[r.rows.length - 1];
    last = [l.day, l.object_id, Number(l.hour)];
    if (r.rows.length < BATCH) break;
  }
}

/** Age, gender, placement, region and device splits per campaign per day. */
async function* breakdownCsv(scope: ExportScope): AsyncGenerator<string> {
  yield '\uFEFF' + line(['date', 'split', 'slice', 'brand', 'campaign_id', 'campaign_name', 'reach', ...METRIC_HEAD]);
  let last: [string, string, string, string] = ['0001-01-01', '', '', ''];
  for (;;) {
    const params: unknown[] = [scope.accountKey, scope.since, scope.until, ...last];
    const where = brandWhere(scope, 'o', params);
    const r = await pool.query(
      `select to_char(b.day,'YYYY-MM-DD') as day, b.kind, b.campaign_id, b.slice, b.reach, b.spend, b.impressions, b.clicks, b.purchases, b.meta_purchases, b.purchase_value,
              b.landing_page_views, b.add_to_cart, b.initiate_checkout, o.name as campaign_name, o.brand_id
         from meta_breakdowns b left join meta_objects o on o.account_key = b.account_key and o.id = b.campaign_id
        where b.account_key = $1 and b.day between $2 and $3 and (b.day, b.kind, b.campaign_id, b.slice) > ($4::date, $5, $6, $7)${where}
        order by b.day, b.kind, b.campaign_id, b.slice limit ${BATCH}`,
      params
    );
    if (!r.rows.length) break;
    let out = '';
    for (const x of r.rows) out += line([x.day, x.kind, x.slice, scope.brandNames.get(x.brand_id) ?? 'Not matched', x.campaign_id, x.campaign_name, Number(x.reach), ...metricVals(x)]);
    yield out;
    const l = r.rows[r.rows.length - 1];
    last = [l.day, l.kind, l.campaign_id, l.slice];
    if (r.rows.length < BATCH) break;
  }
}

/** Every campaign, ad set and ad with its settings as last seen. */
async function* objectsCsv(scope: ExportScope): AsyncGenerator<string> {
  yield '\uFEFF' + line(['level', 'brand', 'id', 'name', 'campaign_id', 'campaign_name', 'adset_id', 'adset_name', 'status', 'learning', 'daily_budget', 'bid_strategy', 'bid_cap', 'min_roas', 'created', 'page_id', 'instagram_id', 'thumbnail_url']);
  const params: unknown[] = [scope.accountKey];
  const where = brandWhere(scope, 'o', params);
  const r = await pool.query(`select o.* from meta_objects o where o.account_key = $1${where} order by o.level, o.campaign_id, o.adset_id nulls first, o.id`, params);
  let out = '';
  for (const x of r.rows) {
    const bid = (x.bid ?? {}) as { strategy?: string; amount?: number; roasFloor?: number };
    out += line([x.level, scope.brandNames.get(x.brand_id) ?? 'Not matched', x.id, x.name, x.campaign_id, x.campaign_name, x.adset_id, x.adset_name, x.status, x.learning, x.daily_budget === null ? null : Number(x.daily_budget), bid.strategy ?? null, bid.amount ?? null, bid.roasFloor ?? null, x.created_time ? new Date(x.created_time).toISOString().slice(0, 10) : null, x.page_id, x.instagram_id, x.thumbnail]);
  }
  yield out;
}

function readme(scope: ExportScope): string {
  return [
    `RP Meta Tool export`,
    ``,
    `Ad account: ${scope.accountName} (${scope.accountKey})`,
    `Brand: ${scope.brand === 'all' ? 'every brand in this account' : scope.brand === 'none' ? 'rows not matched to any brand' : scope.brandNames.get(scope.brand) ?? scope.brand}`,
    `Days: ${scope.since} to ${scope.until} (India time for day-by-day rows; hourly rows use the ad account's time zone)`,
    `Numbers last saved from Meta: ${scope.lastSync ? scope.lastSync.toISOString() : 'not yet'}`,
    `Made: ${new Date().toISOString()}`,
    ``,
    `Files`,
    `- daily_campaigns.csv, daily_adsets.csv, daily_ads.csv: one row per object per day, with that day's reach and frequency.`,
    `- hourly_campaigns.csv, hourly_adsets.csv, hourly_ads.csv: one row per object per hour. Meta gives no reach or frequency per hour. Hourly rows are kept for 30 days.`,
    `- breakdowns_by_campaign.csv: age, gender, placement, platform, region and device splits per campaign per day (kept 90 days).`,
    `- campaigns_adsets_ads.csv: every campaign, ad set and ad with status, budget, bid and the brand it was matched to.`,
    ``,
    `Reading the numbers`,
    `- Reach and frequency are per day. Don't add reach across days or rows: the same person can be counted on several days. Spend, impressions, clicks and purchases can be added up.`,
    `- "purchases" is the account's own purchase column when one is set in Settings (for example a real-order conversion); "meta_purchases" is Meta's standard pixel purchase.`,
    `- ctr_pct, cpc, cpm, roas and cost_per_purchase are worked out per row; recalculate them from the sums when you add rows up.`,
    `- Meta keeps adding late sales to the last few days, so recent days can still change. The sync reads the last 28 days again every night.`,
    `- Brand is matched from each ad's Facebook Page and Instagram account, then the brand code at the start of the campaign name; "Not matched" means neither fitted.`,
    ``
  ].join('\r\n');
}

/** The files of the ZIP download, each read straight from the database as it is written. */
export function exportEntries(scope: ExportScope): ZipEntry[] {
  const one = (s: string) => async function* () {
    yield s;
  };
  return [
    { name: 'README.txt', chunks: one(readme(scope)) },
    { name: 'daily_campaigns.csv', chunks: () => dailyCsv(scope, 'campaign') },
    { name: 'daily_adsets.csv', chunks: () => dailyCsv(scope, 'adset') },
    { name: 'daily_ads.csv', chunks: () => dailyCsv(scope, 'ad') },
    { name: 'hourly_campaigns.csv', chunks: () => hourlyCsv(scope, 'campaign') },
    { name: 'hourly_adsets.csv', chunks: () => hourlyCsv(scope, 'adset') },
    { name: 'hourly_ads.csv', chunks: () => hourlyCsv(scope, 'ad') },
    { name: 'breakdowns_by_campaign.csv', chunks: () => breakdownCsv(scope) },
    { name: 'campaigns_adsets_ads.csv', chunks: () => objectsCsv(scope) }
  ];
}

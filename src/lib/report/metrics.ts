/**
 * Report numbers for the dashboard (ideas from meta-ads-hub's dashboard). Pure helpers, unit-tested.
 */

export type Level = 'campaign' | 'adset' | 'ad';

export const PRESETS = [
  ['today', 'Today'],
  ['yesterday', 'Yesterday'],
  ['last_3d', 'Last 3 days'],
  ['last_7d', 'Last 7 days'],
  ['last_14d', 'Last 14 days'],
  ['last_30d', 'Last 30 days'],
  ['this_month', 'This month'],
  ['last_month', 'Last month'],
  ['last_90d', 'Last 90 days']
] as const;
export type Preset = (typeof PRESETS)[number][0];

/** Either one of Meta's presets or a fixed range of days (YYYY-MM-DD, India time). */
export type DateRange = { preset: Preset } | { since: string; until: string };

export type Metrics = {
  spend: number;
  impressions: number;
  reach: number;
  /** link clicks */
  clicks: number;
  purchases: number;
  purchaseValue: number;
  landingPageViews: number;
  addToCart: number;
  initiateCheckout: number;
  /** Meta's own pixel purchases, kept apart when the account counts a custom "real order" column as purchases */
  metaPurchases?: number;
};

export const emptyMetrics = (): Metrics => ({ spend: 0, impressions: 0, reach: 0, clicks: 0, purchases: 0, purchaseValue: 0, landingPageViews: 0, addToCart: 0, initiateCheckout: 0 });

/** Adds b into a. Reach can't really be added up (the same person can be in two rows), so a sum is an upper bound. */
export function addMetrics(a: Metrics, b: Metrics): Metrics {
  return {
    spend: a.spend + b.spend,
    impressions: a.impressions + b.impressions,
    reach: a.reach + b.reach,
    clicks: a.clicks + b.clicks,
    purchases: a.purchases + b.purchases,
    purchaseValue: a.purchaseValue + b.purchaseValue,
    landingPageViews: a.landingPageViews + b.landingPageViews,
    addToCart: a.addToCart + b.addToCart,
    initiateCheckout: a.initiateCheckout + b.initiateCheckout,
    metaPurchases: (a.metaPurchases ?? a.purchases) + (b.metaPurchases ?? b.purchases)
  };
}

export const sumMetrics = (list: Metrics[]) => list.reduce(addMetrics, emptyMetrics());

export type Derived = { ctr: number | null; cpc: number | null; cpm: number | null; cpp: number | null; roas: number | null; frequency: number | null; cvr: number | null; cplpv: number | null; aov: number | null };

export function derived(m: Metrics): Derived {
  const div = (a: number, b: number, k = 1) => (b > 0 ? Math.round((a / b) * k * 100) / 100 : null);
  return {
    ctr: div(m.clicks, m.impressions, 100),
    cpc: div(m.spend, m.clicks),
    cpm: div(m.spend, m.impressions, 1000),
    cpp: div(m.spend, m.purchases),
    roas: div(m.purchaseValue, m.spend),
    frequency: div(m.impressions, m.reach),
    cvr: div(m.purchases, m.clicks, 100),
    cplpv: div(m.spend, m.landingPageViews),
    aov: div(m.purchaseValue, m.purchases)
  };
}

type Action = { action_type: string; value: string };

const PURCHASE = ['omni_purchase', 'purchase', 'offsite_conversion.fb_pixel_purchase'];
const LPV = ['landing_page_view', 'omni_landing_page_view'];
const ATC = ['omni_add_to_cart', 'add_to_cart', 'offsite_conversion.fb_pixel_add_to_cart'];
const IC = ['omni_initiated_checkout', 'initiate_checkout', 'offsite_conversion.fb_pixel_initiate_checkout'];

/** First action type in the list that Meta reported (Meta repeats the same event under several names). */
export function firstAction(list: Action[] | undefined, types: Array<string | null | undefined>): number {
  if (!list?.length) return 0;
  for (const t of types) {
    if (!t) continue;
    const hit = list.find(a => a.action_type === t);
    if (hit) return Number(hit.value) || 0;
  }
  return 0;
}

/** One row of Meta's insights API to our numbers. purchaseAction is the account's own purchase column, if set. */
export function metricsFromInsight(r: Record<string, unknown>, purchaseAction: string | null): Metrics {
  const actions = r.actions as Action[] | undefined;
  const values = r.action_values as Action[] | undefined;
  const purchaseTypes = [purchaseAction, ...PURCHASE];
  return {
    spend: Number(r.spend) || 0,
    impressions: Number(r.impressions) || 0,
    reach: Number(r.reach) || 0,
    clicks: Number(r.inline_link_clicks) || 0,
    purchases: firstAction(actions, purchaseTypes),
    purchaseValue: firstAction(values, purchaseTypes),
    landingPageViews: firstAction(actions, LPV),
    addToCart: firstAction(actions, ATC),
    initiateCheckout: firstAction(actions, IC),
    metaPurchases: firstAction(actions, PURCHASE)
  };
}

const IST_OFFSET_MS = 330 * 60 * 1000;
const day = (d: Date) => new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
const addDays = (ymd: string, n: number) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** The days a range covers, in India time, oldest first. */
export function rangeDays(range: DateRange, now = new Date()): { since: string; until: string } {
  if ('since' in range) return { since: range.since, until: range.until };
  const today = day(now);
  switch (range.preset) {
    case 'today':
      return { since: today, until: today };
    case 'yesterday':
      return { since: addDays(today, -1), until: addDays(today, -1) };
    case 'this_month':
      return { since: `${today.slice(0, 8)}01`, until: today };
    case 'last_month': {
      const first = `${today.slice(0, 8)}01`;
      const lastPrev = addDays(first, -1);
      return { since: `${lastPrev.slice(0, 8)}01`, until: lastPrev };
    }
    default: {
      const n = { last_3d: 3, last_7d: 7, last_14d: 14, last_30d: 30, last_90d: 90 }[range.preset];
      // Meta's last_Nd presets end yesterday
      return { since: addDays(today, -n), until: addDays(today, -1) };
    }
  }
}

export function listDays(since: string, until: string, max = 400): string[] {
  const out: string[] = [];
  for (let d = since; d <= until && out.length < max; d = addDays(d, 1)) out.push(d);
  return out;
}

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** Reads the range from the page address: ?range=last_7d, or ?since=...&until=... (at most 400 days). */
export function parseRange(range?: string, since?: string, until?: string): DateRange {
  if (since && until && YMD.test(since) && YMD.test(until) && since <= until && listDays(since, until).length < 400) return { since, until };
  const p = PRESETS.find(([k]) => k === range)?.[0];
  return { preset: p ?? 'last_7d' };
}

export function rangeLabel(range: DateRange): string {
  if ('since' in range) return `${range.since} to ${range.until}`;
  return PRESETS.find(([k]) => k === range.preset)?.[1] ?? range.preset;
}

/** The same number of days just before the range, to compare with. */
export function previousRange(range: DateRange, now = new Date()): { since: string; until: string } {
  const { since, until } = rangeDays(range, now);
  const n = listDays(since, until).length;
  const prevUntil = addDays(since, -1);
  return { since: addDays(prevUntil, -(n - 1)), until: prevUntil };
}

/** Percent change from b to a, or null when there is nothing to compare. */
export function change(a: number | null, b: number | null): number | null {
  if (a === null || b === null || b === 0) return null;
  return Math.round(((a - b) / Math.abs(b)) * 1000) / 10;
}

/** Whole days between an ISO time and now (India time days). */
export function ageDays(created: string | null | undefined, now = new Date()): number | null {
  if (!created) return null;
  const t = Date.parse(created);
  if (!Number.isFinite(t)) return null;
  const a = day(new Date(t));
  const b = day(now);
  return Math.max(0, Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400_000));
}

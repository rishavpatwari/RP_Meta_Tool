import type { ReportRow } from '@/lib/meta';
import { ageDays, derived, type Metrics } from './metrics';

/** Rupees, whole or with paise. */
export const rs = (n: number | null | undefined, paise = false) =>
  n === null || n === undefined || !Number.isFinite(n) ? '–' : `₹${(paise ? Math.round(n * 100) / 100 : Math.round(n)).toLocaleString('en-IN')}`;
export const num = (n: number | null | undefined) => (n === null || n === undefined ? '–' : Math.round(n).toLocaleString('en-IN'));
export const pc = (n: number | null) => (n === null ? '–' : `${n.toFixed(2)}%`);
export const x2 = (n: number | null) => (n === null ? '–' : `${n.toFixed(2)}×`);

export type Col = {
  key: string;
  label: string;
  title: string;
  v: (m: Metrics) => number | null;
  f: (m: Metrics) => string;
  /** shown only under "More columns" */
  more?: boolean;
  /** true when a lower number is better (cost columns) */
  lowGood?: boolean;
};

export const COLS: Col[] = [
  { key: 'spend', label: 'Spend', title: 'Amount spent', v: m => m.spend, f: m => rs(m.spend) },
  { key: 'purchases', label: 'Purchases', title: 'Purchases (the account’s own purchase column if set)', v: m => m.purchases, f: m => num(m.purchases) },
  { key: 'cpp', label: 'Cost / purchase', title: 'Spend ÷ purchases', v: m => derived(m).cpp, f: m => rs(derived(m).cpp), lowGood: true },
  { key: 'roas', label: 'ROAS', title: 'Purchase value ÷ spend', v: m => derived(m).roas, f: m => x2(derived(m).roas) },
  { key: 'ctr', label: 'CTR (link)', title: 'Link clicks ÷ impressions', v: m => derived(m).ctr, f: m => pc(derived(m).ctr) },
  { key: 'cvr', label: 'Conv. rate', title: 'Purchases ÷ link clicks', v: m => derived(m).cvr, f: m => pc(derived(m).cvr) },
  { key: 'cpm', label: 'CPM', title: 'Cost per 1,000 impressions', v: m => derived(m).cpm, f: m => rs(derived(m).cpm, true), lowGood: true },
  { key: 'cpc', label: 'CPC (link)', title: 'Spend ÷ link clicks', v: m => derived(m).cpc, f: m => rs(derived(m).cpc, true), lowGood: true },
  { key: 'clicks', label: 'Link clicks', title: 'Clicks to the website', v: m => m.clicks, f: m => num(m.clicks) },
  { key: 'impressions', label: 'Impressions', title: 'Times the ads were shown', v: m => m.impressions, f: m => num(m.impressions), more: true },
  { key: 'reach', label: 'Reach', title: 'People reached (adds up loosely across rows)', v: m => m.reach, f: m => num(m.reach), more: true },
  { key: 'freq', label: 'Frequency', title: 'Impressions ÷ reach', v: m => derived(m).frequency, f: m => (derived(m).frequency ?? 0).toFixed(2), more: true },
  { key: 'value', label: 'Purchase value', title: 'Sales value from purchases', v: m => m.purchaseValue, f: m => rs(m.purchaseValue), more: true },
  { key: 'aov', label: 'Order value', title: 'Purchase value ÷ purchases', v: m => derived(m).aov, f: m => rs(derived(m).aov), more: true },
  { key: 'lpv', label: 'Landing page views', title: 'Clicks where the page loaded', v: m => m.landingPageViews, f: m => num(m.landingPageViews), more: true },
  { key: 'cplpv', label: 'Cost / page view', title: 'Spend ÷ landing page views', v: m => derived(m).cplpv, f: m => rs(derived(m).cplpv, true), more: true, lowGood: true },
  { key: 'atc', label: 'Adds to cart', title: 'Website adds to cart', v: m => m.addToCart, f: m => num(m.addToCart), more: true },
  { key: 'ic', label: 'Checkouts', title: 'Checkouts started', v: m => m.initiateCheckout, f: m => num(m.initiateCheckout), more: true },
  { key: 'meta', label: 'Meta purchases', title: 'Meta’s own pixel purchases (differs when a custom “real order” column is set)', v: m => m.metaPurchases ?? m.purchases, f: m => num(m.metaPurchases ?? m.purchases), more: true },
  { key: 'ratio', label: 'Meta ÷ real', title: 'Meta purchases ÷ purchases', v: m => (m.purchases ? Math.round(((m.metaPurchases ?? m.purchases) / m.purchases) * 100) / 100 : null), f: m => (m.purchases ? `${((m.metaPurchases ?? m.purchases) / m.purchases).toFixed(2)}×` : '–'), more: true }
];

export const STATUS_FILTERS = [
  ['', 'Any status'],
  ['active', 'Active only'],
  ['paused', 'Paused only'],
  ['issues', 'Issues / in review'],
  ['learning', 'Learning'],
  ['limited', 'Learning limited']
] as const;

export const QUICK_FILTERS = [
  ['', 'All spend and cost'],
  ['low', 'Spend under ₹50'],
  ['cpt300', 'Cost / purchase over ₹300'],
  ['cpt350', 'Cost / purchase over ₹350'],
  ['zero', 'Spend over ₹200, 0 sales'],
  ['winners', 'Has sales, cost / purchase ₹250 or less'],
  ['custom', 'My own limits…']
] as const;

export type RowFilters = {
  status: string;
  quick: string;
  /** custom limits */
  minSpend: number | null;
  maxSpend: number | null;
  maxCpp: number | null;
  minCpp: number | null;
  q: string;
  campaignId: string;
  adsetId: string;
};

const isActive = (s: string) => s === 'ACTIVE';
const isPaused = (s: string) => /PAUSED/.test(s);
const hasIssue = (s: string) => /ISSUES|DISAPPROVED|PENDING_REVIEW|IN_PROCESS/.test(s);

export function applyFilters(rows: ReportRow[], f: RowFilters): ReportRow[] {
  return rows.filter(r => {
    if (f.campaignId && r.campaignId !== f.campaignId) return false;
    if (f.adsetId && r.adsetId !== f.adsetId) return false;
    if (f.q && !`${r.name} ${r.campaignName} ${r.adsetName ?? ''}`.toLowerCase().includes(f.q)) return false;
    if (f.status === 'active' && !isActive(r.status)) return false;
    if (f.status === 'paused' && !isPaused(r.status)) return false;
    if (f.status === 'issues' && !hasIssue(r.status)) return false;
    if (f.status === 'learning' && r.learning !== 'learning') return false;
    if (f.status === 'limited' && r.learning !== 'limited') return false;
    const cpp = derived(r.m).cpp;
    switch (f.quick) {
      case 'low':
        return r.m.spend < 50;
      case 'cpt300':
        return cpp !== null && cpp > 300;
      case 'cpt350':
        return cpp !== null && cpp > 350;
      case 'zero':
        return r.m.spend > 200 && r.m.purchases === 0;
      case 'winners':
        return cpp !== null && cpp <= 250;
      case 'custom':
        if (f.minSpend !== null && r.m.spend < f.minSpend) return false;
        if (f.maxSpend !== null && r.m.spend > f.maxSpend) return false;
        if (f.maxCpp !== null && (cpp === null || cpp > f.maxCpp)) return false;
        if (f.minCpp !== null && (cpp === null || cpp < f.minCpp)) return false;
        return true;
      default:
        return true;
    }
  });
}

/** Age groups by when the object was made: Today, 1 day … 5+ days. */
export const AGE_BUCKETS = ['Today (0d)', '1 day', '2 days', '3 days', '4 days', '5+ days', 'Unknown'] as const;
export function ageBucket(created: string | null | undefined, now = new Date()): (typeof AGE_BUCKETS)[number] {
  const d = ageDays(created, now);
  if (d === null) return 'Unknown';
  return d === 0 ? 'Today (0d)' : d === 1 ? '1 day' : d === 2 ? '2 days' : d === 3 ? '3 days' : d === 4 ? '4 days' : '5+ days';
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  // Stop spreadsheet formulas sneaking in through names
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** A CSV with a byte-order mark so Excel reads ₹ and Hindi names correctly. */
export function toCsv(header: string[], lines: unknown[][]): string {
  return '\uFEFF' + [header, ...lines].map(l => l.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function rowsToCsv(rows: ReportRow[], brandName: (id: string) => string, route: (r: ReportRow) => string | null): string {
  const header = ['Level', 'ID', 'Name', 'Campaign', 'Ad set', 'Brand', 'Status', 'Learning', 'Created', 'Budget per day', 'Route', ...COLS.map(c => c.label)];
  const lines = rows.map(r => [
    r.level,
    r.id,
    r.name,
    r.campaignName,
    r.adsetName ?? '',
    brandName(r.id),
    r.status,
    r.learning ?? '',
    r.createdTime ? r.createdTime.slice(0, 10) : '',
    r.dailyBudget ?? '',
    route(r) ?? '',
    ...COLS.map(c => {
      const v = c.v(r.m);
      return v === null ? '' : v;
    })
  ]);
  return toCsv(header, lines);
}

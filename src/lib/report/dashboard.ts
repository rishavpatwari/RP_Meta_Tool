import type { adAccounts, brands } from '@/db/schema';
import type { BreakdownKind, BreakdownRow } from '@/lib/meta';
import { previousRange, type DateRange, type Level } from './metrics';
import { loadBreakdown, loadDaily, loadFunds, loadRows, ownThumbnails, type ScopedReport } from './service';

type Brand = typeof brands.$inferSelect;
type Account = typeof adAccounts.$inferSelect;

export const DASH_VIEWS = [
  ['overview', 'Overview'],
  ['campaigns', 'Campaigns'],
  ['adsets', 'Ad sets'],
  ['ads', 'Ads'],
  ['creatives', 'Creatives'],
  ['top', 'Top ads'],
  ['breakdowns', 'Breakdowns'],
  ['daywise', 'Day by day'],
  ['ages', 'By age'],
  ['idle', 'Not spending'],
  ['routes', 'Routes'],
  ['wastage', 'Wastage'],
  ['brands', 'Brands'],
  ['funds', 'Funds']
] as const;
export type DashView = (typeof DASH_VIEWS)[number][0];

/** The table level each view lists. */
export const VIEW_LEVEL: Record<DashView, Level> = {
  overview: 'campaign',
  campaigns: 'campaign',
  adsets: 'adset',
  ads: 'ad',
  creatives: 'ad',
  top: 'ad',
  breakdowns: 'campaign',
  daywise: 'adset',
  ages: 'campaign',
  idle: 'ad',
  routes: 'ad',
  wastage: 'ad',
  brands: 'campaign',
  funds: 'campaign'
};

export type DashData = {
  main: ScopedReport;
  /** same level, the same number of days just before (Overview, Campaigns, Ad sets, Ads) */
  prev: ScopedReport | null;
  daily: Awaited<ReturnType<typeof loadDaily>>;
  campaigns: ScopedReport;
  sets: ScopedReport;
  today: ScopedReport;
  ads: ScopedReport;
  breakdown: BreakdownRow[];
  thumbs: Map<string, string>;
  funds: Array<{ name: string; f: Awaited<ReturnType<typeof loadFunds>> | null; err?: string }>;
  error: string | null;
};

/**
 * Everything one dashboard view reads, fetched side by side (never one after another).
 * The page calls it to show saved numbers; Refresh calls it again to ask Meta.
 */
export async function fetchDashboard(
  brand: Brand,
  account: Account | null,
  accounts: Account[],
  view: DashView,
  range: DateRange,
  opts: { breakdown?: BreakdownKind; brandIds?: string[] } = {}
): Promise<DashData> {
  const err: { msg: string | null } = { msg: null };
  const safe = async <T,>(fn: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await fn();
    } catch (e) {
      err.msg = err.msg ?? (e as Error).message;
      return fallback;
    }
  };
  const empty: ScopedReport = { mode: 'demo', account, rows: [], brandOf: new Map(), brandNames: new Map(), routes: new Map() };
  const noDaily = { rows: [], since: '', until: '' };
  const level = VIEW_LEVEL[view];
  const rows = (l: Level, r: DateRange = range) => safe(() => loadRows(brand, account, l, r), empty);
  const is = (...v: DashView[]) => v.includes(view);

  const [main, prev, daily, campaigns, sets, today, ads, breakdown, thumbs, funds] = await Promise.all([
    view === 'funds' ? empty : rows(level),
    is('overview', 'campaigns', 'adsets', 'ads') ? rows(level, previousRange(range)) : Promise.resolve(null),
    is('overview') ? safe(() => loadDaily(brand, account, range), noDaily) : is('daywise') ? safe(() => loadDaily(brand, account, range, undefined, 'adset'), noDaily) : noDaily,
    is('ages') ? rows('campaign') : empty,
    is('overview', 'ages', 'top') ? rows('adset') : empty,
    is('overview') ? rows('adset', { preset: 'today' }) : empty,
    is('overview', 'ages') ? rows('ad') : empty,
    is('breakdowns') ? safe(() => loadBreakdown(brand, account, range, opts.breakdown ?? 'age'), []) : Promise.resolve([]),
    is('ads', 'creatives', 'top', 'idle', 'overview') ? safe(() => ownThumbnails(account, opts.brandIds ?? [brand.id]), new Map<string, string>()) : Promise.resolve(new Map<string, string>()),
    view === 'funds'
      ? Promise.all(
          (accounts.length ? accounts : [null]).map(async a => {
            try {
              return { name: a?.name ?? 'Demo account', f: await loadFunds(brand, a) };
            } catch (e) {
              return { name: a?.name ?? 'Demo account', f: null, err: (e as Error).message };
            }
          })
        )
      : Promise.resolve([])
  ]);
  return { main, prev, daily, campaigns, sets, today, ads, breakdown, thumbs, funds, error: err.msg };
}

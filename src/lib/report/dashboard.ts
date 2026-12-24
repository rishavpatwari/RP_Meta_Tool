import type { adAccounts, brands } from '@/db/schema';
import type { DateRange, Level } from './metrics';
import { loadDaily, loadFunds, loadRows, type ScopedReport } from './service';

type Brand = typeof brands.$inferSelect;
type Account = typeof adAccounts.$inferSelect;

export type DashView = 'overview' | 'campaigns' | 'adsets' | 'ads' | 'routes' | 'wastage' | 'funds';
const LEVEL: Record<DashView, Level> = { overview: 'campaign', campaigns: 'campaign', adsets: 'adset', ads: 'ad', routes: 'ad', wastage: 'ad', funds: 'campaign' };

export type DashData = {
  main: ScopedReport;
  daily: Awaited<ReturnType<typeof loadDaily>>;
  sets: ScopedReport;
  today: ScopedReport;
  ads: ScopedReport;
  funds: Array<{ name: string; f: Awaited<ReturnType<typeof loadFunds>> | null; err?: string }>;
  error: string | null;
};

/**
 * Everything one dashboard view reads, fetched side by side (never one after another).
 * The page calls it to show saved numbers; Refresh calls it again to ask Meta.
 */
export async function fetchDashboard(brand: Brand, account: Account | null, accounts: Account[], view: DashView, range: DateRange): Promise<DashData> {
  let error: string | null = null;
  const safe = async <T,>(fn: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await fn();
    } catch (e) {
      error = error ?? (e as Error).message;
      return fallback;
    }
  };
  const empty: ScopedReport = { mode: 'demo', account, rows: [], brandOf: new Map(), brandNames: new Map(), routes: new Map() };
  const noDaily = { rows: [], since: '', until: '' };
  const overview = view === 'overview';
  const [main, daily, sets, today, ads, funds] = await Promise.all([
    view === 'funds' ? empty : safe(() => loadRows(brand, account, LEVEL[view], range), empty),
    overview ? safe(() => loadDaily(brand, account, range), noDaily) : noDaily,
    overview ? safe(() => loadRows(brand, account, 'adset', range), empty) : empty,
    overview ? safe(() => loadRows(brand, account, 'adset', { preset: 'today' }), empty) : empty,
    overview ? safe(() => loadRows(brand, account, 'ad', range), empty) : empty,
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
  return { main, daily, sets, today, ads, funds, error };
}

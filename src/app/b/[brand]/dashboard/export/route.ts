import { requireBrand } from '@/lib/auth';
import { BREAKDOWNS, readAllowed, type BreakdownKind } from '@/lib/meta';
import { addMetrics, derived, emptyMetrics, parseRange, type Metrics } from '@/lib/report/metrics';
import { brandAccounts, NOT_MATCHED, routeOf, type ScopedReport } from '@/lib/report/service';
import { DASH_VIEWS, fetchDashboard, VIEW_LEVEL, type DashView } from '@/lib/report/dashboard';
import { withFreshness } from '@/lib/report/stored';
import { COLS, QUICK_FILTERS, STATUS_FILTERS, applyFilters, rowsToCsv, toCsv } from '@/lib/report/table';

const numOrNull = (v: string | null) => (v === null || v.trim() === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/** The dashboard table you are looking at, as a CSV file (opens in Excel). Reads the saved numbers only. */
export async function GET(req: Request, { params }: { params: Promise<{ brand: string }> }) {
  const { brand } = await requireBrand((await params).brand);
  const q = new URL(req.url).searchParams;
  const get = (k: string) => q.get(k) ?? '';
  const accounts = await brandAccounts(brand);
  const account = accounts.find(a => a.id === get('account')) ?? (get('account') === 'demo' ? null : accounts.find(a => readAllowed(a)) ?? null);
  const range = parseRange(get('range'), get('since'), get('until'));
  const view = (DASH_VIEWS.find(([k]) => k === get('view'))?.[0] ?? 'campaigns') as DashView;
  const kind = (BREAKDOWNS.find(([k]) => k === get('bd'))?.[0] ?? 'age') as BreakdownKind;
  const scope = ['all', 'none'].includes(get('scope')) ? get('scope') : 'brand';
  const { value: data } = await withFreshness('saved', () => fetchDashboard(brand, account, accounts, view, range, { breakdown: kind }));
  const inScope = (r: ScopedReport, id: string) => {
    const b = r.brandOf.get(id) ?? NOT_MATCHED;
    return scope === 'all' ? true : scope === 'none' ? b === NOT_MATCHED : b === brand.id;
  };
  const rows = applyFilters(
    data.main.rows.filter(r => inScope(data.main, r.id)),
    {
      status: STATUS_FILTERS.some(([k]) => k === get('status')) ? get('status') : '',
      quick: QUICK_FILTERS.some(([k]) => k === get('quick')) ? get('quick') : '',
      minSpend: numOrNull(q.get('minSpend')),
      maxSpend: numOrNull(q.get('maxSpend')),
      minCpp: numOrNull(q.get('minCpp')),
      maxCpp: numOrNull(q.get('maxCpp')),
      q: get('q').toLowerCase(),
      campaignId: get('campaign'),
      adsetId: get('adset')
    }
  );
  let csv: string;
  if (view === 'breakdowns') {
    const ids = new Set(rows.map(r => r.id));
    const groups = new Map<string, Metrics>();
    for (const b of data.breakdown) if (ids.has(b.campaignId)) groups.set(b.key, addMetrics(groups.get(b.key) ?? emptyMetrics(), b.m));
    csv = toCsv([kind, ...COLS.map(c => c.label)], [...groups].map(([k, m]) => [k, ...COLS.map(c => c.v(m) ?? '')]));
  } else if (view === 'daywise') {
    const dates = [...new Set(data.daily.rows.map(d => d.date))].sort();
    const header = ['Ad set', 'Campaign', 'Status', ...dates.flatMap(d => [`${d} spend`, `${d} sales`]), 'Total spend', 'Total sales', 'Cost / sale'];
    const lines = rows.map(r => {
      const cells = dates.flatMap(d => {
        const m = data.daily.rows.filter(x => x.adsetId === r.id && x.date === d).reduce((a, x) => addMetrics(a, x.m), emptyMetrics());
        return [Math.round(m.spend), m.purchases];
      });
      return [r.name, r.campaignName, r.status, ...cells, Math.round(r.m.spend), r.m.purchases, derived(r.m).cpp ?? ''];
    });
    csv = toCsv(header, lines);
  } else {
    csv = rowsToCsv(rows, id => {
      const b = data.main.brandOf.get(id);
      return b && b !== NOT_MATCHED ? data.main.brandNames.get(b) ?? '' : 'Not matched';
    }, r => routeOf(r, data.main.routes));
  }
  const level = VIEW_LEVEL[view];
  const name = `${brand.slug}-${view === 'breakdowns' ? `by-${kind}` : view === 'daywise' ? 'day-by-day' : `${level}s`}-${'since' in range ? `${range.since}_${range.until}` : range.preset}.csv`;
  return new Response(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'no-store' } });
}

import Link from 'next/link';
import { requireBrand } from '@/lib/auth';
import { readAllowed, type ReportRow } from '@/lib/meta';
import { evaluateAd, evaluateScale, normalizeRules, type Flag } from '@/lib/rules/wastage';
import { derived, PRESETS, parseRange, rangeLabel, sumMetrics, listDays, addMetrics, emptyMetrics, type Level, type Metrics } from '@/lib/report/metrics';
import { brandAccounts, loadDaily, loadFunds, loadRows, NOT_MATCHED, routeOf, type ScopedReport } from '@/lib/report/service';
import { Bars, TrendChart } from '@/components/charts';
import { Flash, type SearchParams } from '@/components/ui';

const VIEWS = [
  ['overview', 'Overview'],
  ['campaigns', 'Campaigns'],
  ['adsets', 'Ad sets'],
  ['ads', 'Ads'],
  ['routes', 'Routes'],
  ['wastage', 'Wastage'],
  ['funds', 'Funds']
] as const;
type View = (typeof VIEWS)[number][0];

const FLAG_LABEL: Record<Flag, string> = { band: 'Band', zinda: 'Zinda', watching: 'Watching', review: 'Review' };
const FLAG_CLASS: Record<Flag, string> = { band: 'badge in_review', zinda: 'badge approved', watching: 'badge draft', review: 'badge' };
const rs = (n: number | null | undefined, paise = false) => (n === null || n === undefined ? '–' : `₹${(paise ? Math.round(n * 100) / 100 : Math.round(n)).toLocaleString('en-IN')}`);
const num = (n: number) => Math.round(n).toLocaleString('en-IN');
const pc = (n: number | null) => (n === null ? '–' : `${n.toFixed(2)}%`);
const x2 = (n: number | null) => (n === null ? '–' : `${n.toFixed(2)}×`);

type Col = { key: string; label: string; v: (m: Metrics) => number | null; f: (m: Metrics) => string; more?: boolean };
const COLS: Col[] = [
  { key: 'spend', label: 'Spend', v: m => m.spend, f: m => rs(m.spend) },
  { key: 'purchases', label: 'Purchases', v: m => m.purchases, f: m => num(m.purchases) },
  { key: 'cpp', label: 'Cost / purchase', v: m => derived(m).cpp, f: m => rs(derived(m).cpp) },
  { key: 'roas', label: 'ROAS', v: m => derived(m).roas, f: m => x2(derived(m).roas) },
  { key: 'ctr', label: 'CTR (link)', v: m => derived(m).ctr, f: m => pc(derived(m).ctr) },
  { key: 'cpm', label: 'CPM', v: m => derived(m).cpm, f: m => rs(derived(m).cpm, true) },
  { key: 'clicks', label: 'Link clicks', v: m => m.clicks, f: m => num(m.clicks) },
  { key: 'impressions', label: 'Impressions', v: m => m.impressions, f: m => num(m.impressions), more: true },
  { key: 'cpc', label: 'CPC (link)', v: m => derived(m).cpc, f: m => rs(derived(m).cpc, true), more: true },
  { key: 'value', label: 'Purchase value', v: m => m.purchaseValue, f: m => rs(m.purchaseValue), more: true },
  { key: 'lpv', label: 'Landing page views', v: m => m.landingPageViews, f: m => num(m.landingPageViews), more: true },
  { key: 'atc', label: 'Adds to cart', v: m => m.addToCart, f: m => num(m.addToCart), more: true },
  { key: 'ic', label: 'Checkouts', v: m => m.initiateCheckout, f: m => num(m.initiateCheckout), more: true },
  { key: 'reach', label: 'Reach', v: m => m.reach, f: m => num(m.reach), more: true },
  { key: 'freq', label: 'Frequency', v: m => derived(m).frequency, f: m => (derived(m).frequency ?? 0).toFixed(2), more: true }
];

const pick = (v: string | string[] | undefined) => (typeof v === 'string' ? v : '');

export default async function DashboardPage({ params, searchParams }: { params: Promise<{ brand: string }>; searchParams: SearchParams }) {
  const { brand } = await requireBrand((await params).brand);
  const sp = await searchParams;
  const accounts = await brandAccounts(brand);
  const account = accounts.find(a => a.id === pick(sp.account)) ?? (pick(sp.account) === 'demo' ? null : accounts.find(a => readAllowed(a)) ?? null);
  const range = parseRange(pick(sp.range), pick(sp.since), pick(sp.until));
  const view = (VIEWS.find(([k]) => k === pick(sp.view))?.[0] ?? 'overview') as View;
  const scope = (['brand', 'all', 'none'].includes(pick(sp.scope)) ? pick(sp.scope) : 'brand') as 'brand' | 'all' | 'none';
  const campaignId = pick(sp.campaign);
  const adsetId = pick(sp.adset);
  const q = pick(sp.q).toLowerCase();
  const showMore = pick(sp.cols) === 'all';
  const sortKey = COLS.some(c => c.key === pick(sp.sort)) || pick(sp.sort) === 'name' || pick(sp.sort) === 'flag' ? pick(sp.sort) : 'spend';
  const asc = pick(sp.dir) === 'asc';
  const rules = normalizeRules(brand.adRules);
  const base = `/b/${brand.slug}/dashboard`;
  const current: Record<string, string> = {
    account: account?.id ?? (pick(sp.account) === 'demo' ? 'demo' : ''),
    range: 'since' in range ? '' : range.preset,
    since: 'since' in range ? range.since : '',
    until: 'since' in range ? range.until : '',
    scope: scope === 'brand' ? '' : scope,
    view: view === 'overview' ? '' : view,
    campaign: campaignId,
    adset: adsetId,
    q: pick(sp.q),
    cols: showMore ? 'all' : '',
    sort: sortKey === 'spend' ? '' : sortKey,
    dir: asc ? 'asc' : ''
  };
  const link = (patch: Record<string, string>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...current, ...patch })) if (v) qs.set(k, v);
    const s = qs.toString();
    return s ? `${base}?${s}` : base;
  };

  const inScope = (r: ScopedReport, id: string) => {
    const b = r.brandOf.get(id) ?? NOT_MATCHED;
    return scope === 'all' ? true : scope === 'none' ? b === NOT_MATCHED : b === brand.id;
  };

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
  const levelFor: Record<View, Level> = { overview: 'campaign', campaigns: 'campaign', adsets: 'adset', ads: 'ad', routes: 'ad', wastage: 'ad', funds: 'campaign' };
  const main = view === 'funds' ? empty : await safe(() => loadRows(brand, account, levelFor[view], range), empty);
  const mode = account && readAllowed(account) ? 'live' : 'demo';

  let rows = main.rows.filter(r => inScope(main, r.id));
  if (campaignId) rows = rows.filter(r => r.campaignId === campaignId);
  if (adsetId) rows = rows.filter(r => r.adsetId === adsetId);
  if (q) rows = rows.filter(r => `${r.name} ${r.campaignName} ${r.adsetName ?? ''}`.toLowerCase().includes(q));
  const flagOf = (r: ReportRow) => evaluateAd({ spend: r.m.spend, purchases: r.m.purchases, ctr: derived(r.m).ctr }, rules);
  const total = sumMetrics(rows.map(r => r.m));
  const td = derived(total);

  // ---- per-view extra data
  let daily: Array<{ date: string; spend: number; purchases: number }> = [];
  let hints: Array<{ row: ReportRow; suggested: number; reason: string }> = [];
  let wasteRows: Array<{ row: ReportRow; flag: Flag; reason: string }> = [];
  let funds: Array<{ name: string; f: Awaited<ReturnType<typeof loadFunds>> | null; err?: string }> = [];
  if (view === 'overview') {
    const ids = new Set(rows.map(r => r.id));
    const d = await safe(() => loadDaily(brand, account, range, ids), { rows: [], since: '', until: '' });
    const byDay = new Map<string, Metrics>();
    for (const r of d.rows) byDay.set(r.date, addMetrics(byDay.get(r.date) ?? emptyMetrics(), r.m));
    daily = d.since ? listDays(d.since, d.until).map(date => ({ date, spend: byDay.get(date)?.spend ?? 0, purchases: byDay.get(date)?.purchases ?? 0 })) : [];
    const [sets, today, ads] = await Promise.all([
      safe(() => loadRows(brand, account, 'adset', range), empty),
      safe(() => loadRows(brand, account, 'adset', { preset: 'today' }), empty),
      safe(() => loadRows(brand, account, 'ad', range), empty)
    ]);
    const todayBy = new Map(today.rows.map(r => [r.id, r.m.spend]));
    hints = sets.rows
      .filter(r => inScope(sets, r.id) && r.status === 'ACTIVE')
      .map(r => ({ row: r, s: evaluateScale({ dailyBudget: r.dailyBudget, spendToday: todayBy.get(r.id) ?? 0, spend: r.m.spend, purchases: r.m.purchases }, rules) }))
      .filter(x => x.s.scale && x.s.suggestedBudget)
      .map(x => ({ row: x.row, suggested: x.s.suggestedBudget as number, reason: x.s.reason }));
    wasteRows = ads.rows.filter(r => inScope(ads, r.id)).map(r => ({ row: r, ...flagOf(r) }));
  }
  if (view === 'wastage') wasteRows = rows.map(r => ({ row: r, ...flagOf(r) }));
  if (view === 'funds') {
    const list = accounts.length ? accounts : [null];
    funds = await Promise.all(
      list.map(async a => {
        try {
          return { name: a?.name ?? 'Demo account', f: await loadFunds(brand, a) };
        } catch (e) {
          return { name: a?.name ?? 'Demo account', f: null, err: (e as Error).message };
        }
      })
    );
  }
  const band = wasteRows.filter(w => w.flag === 'band');
  const counts = { band: band.length, zinda: wasteRows.filter(w => w.flag === 'zinda').length, review: wasteRows.filter(w => w.flag === 'review').length, watching: wasteRows.filter(w => w.flag === 'watching').length };

  // ---- sorting for tables
  const sortVal = (r: ReportRow) => (sortKey === 'name' ? r.name.toLowerCase() : sortKey === 'flag' ? ({ band: 0, review: 1, zinda: 2, watching: 3 } as const)[flagOf(r).flag] : (COLS.find(c => c.key === sortKey)?.v(r.m) ?? -1));
  const sorted = [...rows].sort((a, b) => {
    const va = sortVal(a);
    const vb = sortVal(b);
    const cmp = typeof va === 'string' || typeof vb === 'string' ? String(va).localeCompare(String(vb)) : (va as number) - (vb as number);
    return asc ? cmp : -cmp;
  });
  const cols = COLS.filter(c => showMore || !c.more);
  const head = (key: string, label: string) => (
    <th key={key}>
      <Link href={link({ sort: key === 'spend' ? '' : key, dir: sortKey === key && !asc ? 'asc' : '' })}>{label}{sortKey === key ? (asc ? ' ↑' : ' ↓') : ''}</Link>
    </th>
  );
  const brandTag = (id: string) => {
    if (scope !== 'all') return null;
    const b = main.brandOf.get(id);
    return <div className="muted">{b && b !== NOT_MATCHED ? main.brandNames.get(b) : 'Not matched'}</div>;
  };

  // ---- routes
  const routeGroups = view === 'routes'
    ? Object.entries(
        rows.reduce<Record<string, ReportRow[]>>((acc, r) => {
          const k = routeOf(r, main.routes) ?? '(no route)';
          (acc[k] ??= []).push(r);
          return acc;
        }, {})
      )
        .map(([route, list]) => ({ route, ads: list.length, m: sumMetrics(list.map(r => r.m)) }))
        .sort((a, b) => b.m.spend - a.m.spend)
    : [];

  const breadcrumb = campaignId || adsetId;
  const crumbName = adsetId ? main.rows.find(r => r.adsetId === adsetId)?.adsetName : campaignId ? main.rows.find(r => r.campaignId === campaignId)?.campaignName : null;

  return (
    <>
      <h1>Dashboard</h1>
      <p className="muted small">
        {mode === 'live' ? `Live numbers from Meta for ${account?.name}.` : 'Demo numbers from the demo account (made up, for trying the screens).'} {rangeLabel(range)}. Flags and hints only suggest; nothing here changes an ad.
      </p>
      <Flash searchParams={searchParams} />

      <form className="row" style={{ marginBottom: 8, flexWrap: 'wrap' }}>
        <input type="hidden" name="view" value={current.view} />
        <select name="account" defaultValue={current.account} style={{ maxWidth: 240 }}>
          <option value="demo">Demo account</option>
          {accounts.map(a => <option key={a.id} value={a.id}>{a.name}{readAllowed(a) ? '' : ' (demo: no token yet)'}</option>)}
        </select>
        <select name="range" defaultValue={current.range || 'last_7d'} style={{ maxWidth: 170 }}>
          {PRESETS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <span className="small muted">or</span>
        <input type="date" name="since" defaultValue={current.since} style={{ maxWidth: 150 }} />
        <input type="date" name="until" defaultValue={current.until} style={{ maxWidth: 150 }} />
        <select name="scope" defaultValue={scope} style={{ maxWidth: 230 }}>
          <option value="brand">Only {brand.name}</option>
          <option value="all">Every brand in this account</option>
          <option value="none">Not matched to a brand</option>
        </select>
        {view !== 'overview' && view !== 'funds' && <input type="search" name="q" defaultValue={current.q} placeholder="Search names" style={{ maxWidth: 180 }} />}
        <button>Show</button>
      </form>

      <nav className="tabs" style={{ marginBottom: 12 }}>
        {VIEWS.map(([k, l]) => (
          <Link key={k} href={link({ view: k === 'overview' ? '' : k, campaign: k === 'adsets' || k === 'ads' ? campaignId : '', adset: k === 'ads' ? adsetId : '', sort: '', dir: '' })} className={view === k ? 'on' : ''}>{l}</Link>
        ))}
      </nav>
      {error && <div className="flash err">Couldn&apos;t read numbers from Meta: {error}</div>}

      {view !== 'funds' && (
        <div className="stats">
          <div className="stat"><b>{rs(total.spend)}</b><span className="small muted">spend</span></div>
          <div className="stat"><b>{num(total.purchases)}</b><span className="small muted">purchases{account?.purchaseAction ? ` (${account.purchaseAction})` : ''}</span></div>
          <div className="stat"><b>{rs(td.cpp)}</b><span className="small muted">cost per purchase</span></div>
          <div className="stat"><b>{x2(td.roas)}</b><span className="small muted">ROAS ({rs(total.purchaseValue)} sales)</span></div>
          <div className="stat"><b>{pc(td.ctr)}</b><span className="small muted">link CTR</span></div>
          <div className="stat"><b>{rs(td.cpm, true)}</b><span className="small muted">CPM</span></div>
        </div>
      )}

      {view === 'overview' && (
        <>
          <div className="panel">
            <h3>Spend (bars) and purchases (line) per day</h3>
            <TrendChart days={daily} />
          </div>
          <div className="two">
            <div className="panel">
              <h3>Top campaigns by spend</h3>
              <Bars items={[...rows].sort((a, b) => b.m.spend - a.m.spend).slice(0, 8).map(r => ({ label: r.name, value: r.m.spend, note: `${r.m.purchases} purchases` }))} format={n => rs(n)} />
              {!rows.length && <p className="small muted">No campaigns in this view.</p>}
            </div>
            <div className="panel">
              <h3>Wastage</h3>
              <p className="small">
                <b>{rs(band.reduce((n, w) => n + w.row.m.spend, 0))}</b> spent on <b>{counts.band}</b> Band ad(s). {counts.zinda} Zinda, {counts.review} to review, {counts.watching} too early to judge.
              </p>
              <p className="small"><Link href={link({ view: 'wastage', sort: 'flag', dir: 'asc' })}>See the Band ads</Link></p>
              {hints.length > 0 && (
                <>
                  <h3>Budget hints</h3>
                  {hints.map(h => (
                    <div key={h.row.id} className="small" style={{ marginBottom: 6 }}>
                      <b>{h.row.name}</b>: {rs(h.row.dailyBudget)} → <b>{rs(h.suggested)}</b>
                      <div className="muted">{h.reason}</div>
                    </div>
                  ))}
                  <p className="small muted">Change budgets in Ads Manager; this tool doesn&apos;t change live ads.</p>
                </>
              )}
            </div>
          </div>
        </>
      )}

      {(view === 'campaigns' || view === 'adsets' || view === 'ads' || view === 'wastage') && (
        <>
          {breadcrumb && (
            <p className="small">
              <Link href={link({ campaign: '', adset: '' })}>All</Link>
              {campaignId && <> / <Link href={link({ adset: '', view: 'adsets' })}>{main.rows.find(r => r.campaignId === campaignId)?.campaignName ?? 'Campaign'}</Link></>}
              {adsetId && <> / {crumbName ?? 'Ad set'}</>}
            </p>
          )}
          <p className="small">
            {showMore ? <Link href={link({ cols: '' })}>Fewer columns</Link> : <Link href={link({ cols: 'all' })}>More columns</Link>}
          </p>
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead>
                <tr>
                  {(view === 'ads' || view === 'wastage') && head('flag', 'Flag')}
                  {head('name', view === 'campaigns' ? 'Campaign' : view === 'adsets' ? 'Ad set' : 'Ad')}
                  <th>Status</th>
                  {view !== 'ads' && view !== 'wastage' && <th>Budget / day</th>}
                  {cols.map(c => head(c.key, c.label))}
                  {view === 'wastage' && <th>Why</th>}
                </tr>
              </thead>
              <tbody>
                {(view === 'wastage' ? sorted.filter(r => flagOf(r).flag === 'band' || pick(sp.flags) === 'all') : sorted).map(r => {
                  const f = view === 'ads' || view === 'wastage' ? flagOf(r) : null;
                  return (
                    <tr key={r.id}>
                      {f && <td><span className={FLAG_CLASS[f.flag]}>{FLAG_LABEL[f.flag]}</span></td>}
                      <td className="small" style={{ minWidth: 220 }}>
                        {view === 'campaigns' ? <Link href={link({ view: 'adsets', campaign: r.id, adset: '', sort: '', dir: '' })}>{r.name}</Link> : view === 'adsets' ? <Link href={link({ view: 'ads', campaign: r.campaignId, adset: r.id, sort: '', dir: '' })}>{r.name}</Link> : r.name}
                        {view !== 'campaigns' && <div className="muted">{view === 'adsets' ? r.campaignName : r.adsetName}</div>}
                        {(view === 'ads' || view === 'wastage') && routeOf(r, main.routes) && <div className="muted">Route: {routeOf(r, main.routes)}</div>}
                        {brandTag(r.id)}
                      </td>
                      <td className="small">{r.status.replace(/_/g, ' ').toLowerCase()}</td>
                      {view !== 'ads' && view !== 'wastage' && <td className="small">{rs(r.dailyBudget)}</td>}
                      {cols.map(c => <td key={c.key} className="small">{c.f(r.m)}</td>)}
                      {view === 'wastage' && f && <td className="small muted">{f.reason}</td>}
                    </tr>
                  );
                })}
                {!rows.length && !error && (
                  <tr><td colSpan={cols.length + 4} className="small muted">Nothing here for these filters.{mode === 'demo' ? ' Build a demo launch to see demo numbers.' : ''}</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {view === 'wastage' && (
            <p className="small muted" style={{ marginTop: 8 }}>
              Showing {pick(sp.flags) === 'all' ? 'every ad' : `Band ads only (${counts.band})`}. <Link href={link({ flags: pick(sp.flags) === 'all' ? '' : 'all' } as Record<string, string>)}>{pick(sp.flags) === 'all' ? 'Show Band only' : 'Show every ad'}</Link>.
              {' '}Band: spent {rs(rules.spendThreshold)}+ with no purchase and CTR under {rules.ctrBadBelow}%. Zinda: {rules.zindaMinPurchases}+ purchase(s) and CTR {rules.ctrGoodAtLeast}%+. Change these in Settings.
            </p>
          )}
        </>
      )}

      {view === 'routes' && (
        <>
          <div className="panel">
            <h3>Cost per purchase by creative route</h3>
            <Bars items={routeGroups.filter(g => g.m.purchases).map(g => ({ label: g.route, value: derived(g.m).cpp ?? 0, note: `${g.m.purchases} purchases` }))} format={n => rs(n)} />
            {!routeGroups.some(g => g.m.purchases) && <p className="small muted">No purchases yet in this view.</p>}
          </div>
          <table>
            <thead><tr><th>Route</th><th>Ads</th>{cols.map(c => <th key={c.key}>{c.label}</th>)}</tr></thead>
            <tbody>
              {routeGroups.map(g => (
                <tr key={g.route}>
                  <td className="small">{g.route}</td>
                  <td className="small">{g.ads}</td>
                  {cols.map(c => <td key={c.key} className="small">{c.f(g.m)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="small muted" style={{ marginTop: 8 }}>An ad&apos;s route comes from the Creative Studio image it used, or from &quot;| R:route&quot; at the end of its name.</p>
        </>
      )}

      {view === 'funds' && (
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))' }}>
          {funds.map(x => (
            <div key={x.name} className="panel">
              <h3>{x.f?.name ?? x.name}</h3>
              {x.err && <div className="flash err">{x.err}</div>}
              {x.f && (
                <table>
                  <tbody>
                    <tr><td className="small">Status</td><td className="small">{x.f.statusLabel}{x.f.disableReason ? `: ${x.f.disableReason}` : ''}</td></tr>
                    <tr><td className="small">Payment</td><td className="small">{x.f.isPrepay === null ? '–' : x.f.isPrepay ? 'Prepaid' : 'Postpaid'}{x.f.paymentMethod ? ` · ${x.f.paymentMethod}` : ''}</td></tr>
                    {x.f.isPrepay !== false && <tr><td className="small">Money left</td><td className="small"><b>{rs(x.f.availableFunds)}</b></td></tr>}
                    {x.f.isPrepay !== true && <tr><td className="small">Spent, not yet charged</td><td className="small">{rs(x.f.amountDue)}</td></tr>}
                    <tr><td className="small">Spending limit</td><td className="small">{x.f.spendCap === null ? 'None' : `${rs(x.f.spendCap)} (${rs(x.f.capLeft)} left)`}</td></tr>
                    <tr><td className="small">Spent so far</td><td className="small">{rs(x.f.amountSpent)}</td></tr>
                  </tbody>
                </table>
              )}
            </div>
          ))}
          <p className="small muted">Add money in Meta&apos;s billing page for the account. This tool only reads these numbers.</p>
        </div>
      )}
    </>
  );
}

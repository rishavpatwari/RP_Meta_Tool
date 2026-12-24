import Link from 'next/link';
import { requireBrand } from '@/lib/auth';
import { BREAKDOWNS, readAllowed, type BreakdownKind, type ReportRow } from '@/lib/meta';
import { evaluateAd, evaluateScale, normalizeRules, type Flag } from '@/lib/rules/wastage';
import { addMetrics, ageDays, derived, emptyMetrics, listDays, PRESETS, parseRange, previousRange, rangeLabel, sumMetrics, type Metrics } from '@/lib/report/metrics';
import { brandAccounts, NOT_MATCHED, routeOf, type ScopedReport } from '@/lib/report/service';
import { DASH_VIEWS, fetchDashboard, VIEW_LEVEL, type DashView } from '@/lib/report/dashboard';
import { STALE_MS, ageLabel, withFreshness } from '@/lib/report/stored';
import { AGE_BUCKETS, COLS, QUICK_FILTERS, STATUS_FILTERS, ageBucket, applyFilters, num, pc, rs, x2, type RowFilters } from '@/lib/report/table';
import { RefreshBar } from '@/components/refresh-bar';
import { SyncBar } from '@/components/sync-bar';
import { syncState } from '@/lib/sync/read';
import { Bars, TrendChart } from '@/components/charts';
import { Funnel, Kpi, LearningBadge, Share, SlotChart, StatusPill, Thumb, cppTone } from '@/components/dash';
import { Flash, type SearchParams } from '@/components/ui';

const FLAG_LABEL: Record<Flag, string> = { band: 'Band', zinda: 'Zinda', watching: 'Watching', review: 'Review' };
const FLAG_CLASS: Record<Flag, string> = { band: 'badge in_review', zinda: 'badge approved', watching: 'badge draft', review: 'badge' };

const pick = (v: string | string[] | undefined) => (typeof v === 'string' ? v : '');
const numOrNull = (v: string) => (v.trim() === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const ago = (created: string | null | undefined) => {
  const d = ageDays(created);
  return d === null ? '–' : d === 0 ? 'today' : `${d}d`;
};
const BREAKDOWN_LABEL: Record<string, string> = {
  female: 'Women',
  male: 'Men',
  unknown: 'Unknown',
  facebook: 'Facebook',
  instagram: 'Instagram',
  audience_network: 'Audience Network',
  messenger: 'Messenger',
  android_smartphone: 'Android phone',
  iphone: 'iPhone',
  desktop: 'Computer',
  android_tablet: 'Android tablet',
  ipad: 'iPad'
};
const nice = (k: string) =>
  k
    .split(' · ')
    .map(p => BREAKDOWN_LABEL[p] ?? p.replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase()))
    .join(' · ');

export default async function DashboardPage({ params, searchParams }: { params: Promise<{ brand: string }>; searchParams: SearchParams }) {
  const { brand } = await requireBrand((await params).brand);
  const sp = await searchParams;
  const accounts = await brandAccounts(brand);
  const account = accounts.find(a => a.id === pick(sp.account)) ?? (pick(sp.account) === 'demo' ? null : accounts.find(a => readAllowed(a)) ?? null);
  const range = parseRange(pick(sp.range), pick(sp.since), pick(sp.until));
  const view = (DASH_VIEWS.find(([k]) => k === pick(sp.view))?.[0] ?? 'overview') as DashView;
  const scope = (['brand', 'all', 'none'].includes(pick(sp.scope)) ? pick(sp.scope) : 'brand') as 'brand' | 'all' | 'none';
  const kind = (BREAKDOWNS.find(([k]) => k === pick(sp.bd))?.[0] ?? 'age') as BreakdownKind;
  const target = numOrNull(pick(sp.target)) ?? 250;
  const idleMax = numOrNull(pick(sp.idle)) ?? 50;
  const ageLevel = (['campaign', 'adset', 'ad'].includes(pick(sp.lvl)) ? pick(sp.lvl) : 'adset') as 'campaign' | 'adset' | 'ad';
  const filters: RowFilters = {
    status: STATUS_FILTERS.some(([k]) => k === pick(sp.status)) ? pick(sp.status) : '',
    quick: QUICK_FILTERS.some(([k]) => k === pick(sp.quick)) ? pick(sp.quick) : '',
    minSpend: numOrNull(pick(sp.minSpend)),
    maxSpend: numOrNull(pick(sp.maxSpend)),
    minCpp: numOrNull(pick(sp.minCpp)),
    maxCpp: numOrNull(pick(sp.maxCpp)),
    q: pick(sp.q).toLowerCase(),
    campaignId: pick(sp.campaign),
    adsetId: pick(sp.adset)
  };
  const showMore = pick(sp.cols) === 'all';
  const sortKey = COLS.some(c => c.key === pick(sp.sort)) || ['name', 'flag', 'age', 'budget'].includes(pick(sp.sort)) ? pick(sp.sort) : 'spend';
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
    campaign: filters.campaignId,
    adset: filters.adsetId,
    q: pick(sp.q),
    cols: showMore ? 'all' : '',
    sort: sortKey === 'spend' ? '' : sortKey,
    dir: asc ? 'asc' : '',
    status: filters.status,
    quick: filters.quick,
    minSpend: pick(sp.minSpend),
    maxSpend: pick(sp.maxSpend),
    minCpp: pick(sp.minCpp),
    maxCpp: pick(sp.maxCpp),
    bd: kind === 'age' ? '' : kind,
    target: pick(sp.target),
    idle: pick(sp.idle),
    lvl: pick(sp.lvl),
    flags: pick(sp.flags)
  };
  const link = (patch: Record<string, string>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...current, ...patch })) if (v) qs.set(k, v);
    const s = qs.toString();
    return s ? `${base}?${s}` : base;
  };

  const mode = account && readAllowed(account) ? 'live' : 'demo';
  // Saved numbers open at once; the Refresh bar asks Meta again when they are old.
  const t0 = Date.now();
  const [{ value: data, oldest, fromSync }, sync] = await Promise.all([
    withFreshness('saved', () => fetchDashboard(brand, account, accounts, view, range, { breakdown: kind })),
    mode === 'live' && account ? syncState(account.metaAccountId) : Promise.resolve(null)
  ]);
  const loadMs = Date.now() - t0;
  const { main, error } = data;

  const inScope = (r: ScopedReport, id: string) => {
    const b = r.brandOf.get(id) ?? NOT_MATCHED;
    return scope === 'all' ? true : scope === 'none' ? b === NOT_MATCHED : b === brand.id;
  };
  const scoped = (r: ScopedReport | null) => (r ? r.rows.filter(x => inScope(r, x.id)) : []);
  const thumbOf = (r: ReportRow) => r.thumbnail ?? data.thumbs.get(r.id) ?? null;
  const flagOf = (r: ReportRow) => evaluateAd({ spend: r.m.spend, purchases: r.m.purchases, ctr: derived(r.m).ctr }, rules);

  const allRows = scoped(main);
  const rows = applyFilters(allRows, filters);
  const total = sumMetrics(rows.map(r => r.m));
  const td = derived(total);
  // the days just before, same filters, for the change arrows
  const prevRows = data.prev ? applyFilters(scoped(data.prev), { ...filters, status: '', quick: '' }) : null;
  const prevIds = new Set(rows.map(r => r.id));
  const prevTotal = prevRows ? sumMetrics(prevRows.filter(r => filters.status || filters.quick ? prevIds.has(r.id) : true).map(r => r.m)) : null;
  const pd = prevTotal ? derived(prevTotal) : null;
  const prevById = new Map((prevRows ?? []).map(r => [r.id, r.m]));
  const prevSpan = previousRange(range);

  // ---- sorting for tables
  const sortVal = (r: ReportRow): number | string => {
    if (sortKey === 'name') return r.name.toLowerCase();
    if (sortKey === 'flag') return ({ band: 0, review: 1, zinda: 2, watching: 3 } as const)[flagOf(r).flag];
    if (sortKey === 'age') return ageDays(r.createdTime) ?? 9999;
    if (sortKey === 'budget') return r.dailyBudget ?? -1;
    return COLS.find(c => c.key === sortKey)?.v(r.m) ?? -1;
  };
  const sorted = [...rows].sort((a, b) => {
    const va = sortVal(a);
    const vb = sortVal(b);
    const cmp = typeof va === 'string' || typeof vb === 'string' ? String(va).localeCompare(String(vb)) : (va as number) - (vb as number);
    return asc ? cmp : -cmp;
  });
  const cols = COLS.filter(c => showMore || !c.more);
  const head = (key: string, label: string, title?: string) => (
    <th key={key} title={title}>
      <Link href={link({ sort: key === 'spend' ? '' : key, dir: sortKey === key && !asc ? 'asc' : '' })}>{label}{sortKey === key ? (asc ? ' ↑' : ' ↓') : ''}</Link>
    </th>
  );
  const brandTag = (r: ScopedReport, id: string) => {
    if (scope !== 'all') return null;
    const b = r.brandOf.get(id);
    return <div className="muted">{b && b !== NOT_MATCHED ? r.brandNames.get(b) : 'Not matched'}</div>;
  };
  const exportHref = `${base}/export?${new URLSearchParams(Object.entries({ ...current, view }).filter(([, v]) => v) as Array<[string, string]>).toString()}`;

  // ---- overview extras
  let daily: Array<{ date: string; spend: number; purchases: number }> = [];
  let hints: Array<{ row: ReportRow; suggested: number; reason: string }> = [];
  let wasteRows: Array<{ row: ReportRow; flag: Flag; reason: string }> = [];
  const alerts: Array<{ tone: 'bad' | 'warn' | 'ok'; text: string; href?: string }> = [];
  if (view === 'overview') {
    const ids = new Set(rows.map(r => r.id));
    const byDay = new Map<string, Metrics>();
    for (const r of data.daily.rows) if (ids.has(r.campaignId)) byDay.set(r.date, addMetrics(byDay.get(r.date) ?? emptyMetrics(), r.m));
    daily = data.daily.since ? listDays(data.daily.since, data.daily.until).map(date => ({ date, spend: byDay.get(date)?.spend ?? 0, purchases: byDay.get(date)?.purchases ?? 0 })) : [];
    const todayBy = new Map(data.today.rows.map(r => [r.id, r.m.spend]));
    const sets = scoped(data.sets);
    hints = sets
      .filter(r => r.status === 'ACTIVE')
      .map(r => ({ row: r, s: evaluateScale({ dailyBudget: r.dailyBudget, spendToday: todayBy.get(r.id) ?? 0, spend: r.m.spend, purchases: r.m.purchases }, rules) }))
      .filter(x => x.s.scale && x.s.suggestedBudget)
      .map(x => ({ row: x.row, suggested: x.s.suggestedBudget as number, reason: x.s.reason }));
    wasteRows = scoped(data.ads).map(r => ({ row: r, ...flagOf(r) }));
    const band = wasteRows.filter(w => w.flag === 'band');
    if (band.length) alerts.push({ tone: 'bad', text: `${band.length} Band ad(s) spent ${rs(band.reduce((n, w) => n + w.row.m.spend, 0))} with no purchase`, href: link({ view: 'wastage' }) });
    const limited = sets.filter(r => r.status === 'ACTIVE' && r.learning === 'limited');
    if (limited.length) alerts.push({ tone: 'warn', text: `${limited.length} active ad set(s) are Learning limited`, href: link({ view: 'adsets', status: 'limited' }) });
    const costly = rows.filter(r => (derived(r.m).cpp ?? 0) > target * 1.4);
    if (costly.length) alerts.push({ tone: 'warn', text: `${costly.length} campaign(s) cost over ${rs(target * 1.4)} per purchase`, href: link({ view: 'campaigns', quick: 'custom', minCpp: String(Math.round(target * 1.4)) }) });
    const zero = rows.filter(r => r.m.spend > 200 && r.m.purchases === 0);
    if (zero.length) alerts.push({ tone: 'bad', text: `${zero.length} campaign(s) spent over ₹200 with 0 sales`, href: link({ view: 'campaigns', quick: 'zero' }) });
    const idle = scoped(data.ads).filter(r => r.status === 'ACTIVE' && (ageDays(r.createdTime) ?? 0) >= 2 && r.m.spend < idleMax);
    if (idle.length) alerts.push({ tone: 'warn', text: `${idle.length} active ad(s), 2+ days old, spent under ${rs(idleMax)}`, href: link({ view: 'idle' }) });
    if (hints.length) alerts.push({ tone: 'ok', text: `${hints.length} ad set(s) look ready for a bigger budget` });
    if (!alerts.length) alerts.push({ tone: 'ok', text: 'Nothing needs a look in these days.' });
  }
  if (view === 'wastage') wasteRows = rows.map(r => ({ row: r, ...flagOf(r) }));
  const band = wasteRows.filter(w => w.flag === 'band');
  const counts = { band: band.length, zinda: wasteRows.filter(w => w.flag === 'zinda').length, review: wasteRows.filter(w => w.flag === 'review').length, watching: wasteRows.filter(w => w.flag === 'watching').length };

  // ---- routes
  const routeGroups =
    view === 'routes'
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

  // ---- top ads (cost per purchase at or under the target), per route
  const winners = view === 'top' ? rows.filter(r => r.m.purchases > 0 && (derived(r.m).cpp ?? Infinity) <= target).sort((a, b) => (derived(a.m).cpp ?? 0) - (derived(b.m).cpp ?? 0)) : [];
  const winnersByRoute = Object.entries(
    winners.reduce<Record<string, ReportRow[]>>((acc, r) => {
      (acc[routeOf(r, main.routes) ?? '(no route)'] ??= []).push(r);
      return acc;
    }, {})
  ).sort((a, b) => b[1].length - a[1].length);
  const topSets = view === 'top' ? scoped(data.sets).filter(r => r.m.purchases > 0 && (derived(r.m).cpp ?? Infinity) <= target).sort((a, b) => b.m.purchases - a.m.purchases).slice(0, 15) : [];

  // ---- breakdowns
  const bdCampaigns = new Set(rows.map(r => r.id));
  const bdGroups =
    view === 'breakdowns'
      ? Object.entries(
          data.breakdown
            .filter(b => bdCampaigns.has(b.campaignId))
            .reduce<Record<string, Metrics>>((acc, b) => {
              acc[b.key] = addMetrics(acc[b.key] ?? emptyMetrics(), b.m);
              return acc;
            }, {})
        )
          .map(([key, m]) => ({ key, m }))
          .sort((a, b) => (kind === 'hour' || kind === 'age' ? a.key.localeCompare(b.key) : b.m.spend - a.m.spend))
      : [];

  // ---- day by day per ad set
  const days = data.daily.since ? listDays(data.daily.since, data.daily.until) : [];
  const dayGrid =
    view === 'daywise'
      ? sorted.map(r => {
          const cells = new Map<string, Metrics>();
          for (const d of data.daily.rows) if (d.adsetId === r.id) cells.set(d.date, addMetrics(cells.get(d.date) ?? emptyMetrics(), d.m));
          const cpp = derived(r.m).cpp;
          const age = ageDays(r.createdTime);
          const suggestion =
            r.status !== 'ACTIVE'
              ? { t: 'Paused', c: 'badge' }
              : r.m.spend >= target && r.m.purchases === 0
                ? { t: 'Stop?', c: 'badge in_review' }
                : cpp !== null && cpp <= target * 0.8 && r.m.purchases >= 2
                  ? { t: 'Scale?', c: 'badge approved' }
                  : cpp !== null && cpp > target * 1.4
                    ? { t: 'Watch cost', c: 'badge draft' }
                    : age !== null && age < 3
                      ? { t: 'Too new', c: 'badge' }
                      : { t: 'Keep', c: 'badge' };
          return { r, cells, suggestion };
        })
      : [];

  // ---- by age
  const ageSource = view === 'ages' ? (ageLevel === 'campaign' ? rows : ageLevel === 'adset' ? applyFilters(scoped(data.sets), filters) : applyFilters(scoped(data.ads), filters)) : [];
  const ageGroups = AGE_BUCKETS.map(b => {
    const list = ageSource.filter(r => ageBucket(r.createdTime) === b);
    return { bucket: b, count: list.length, live: list.filter(r => r.status === 'ACTIVE').length, m: sumMetrics(list.map(r => r.m)) };
  }).filter(g => g.count || g.bucket !== 'Unknown');

  // ---- not spending
  const idleRows = view === 'idle' ? allRows.filter(r => r.status === 'ACTIVE' && (ageDays(r.createdTime) ?? 99) >= 2 && r.m.spend < idleMax).sort((a, b) => a.m.spend - b.m.spend) : [];

  // ---- brands in this account
  const brandRows =
    view === 'brands'
      ? Object.entries(
          main.rows.reduce<Record<string, ReportRow[]>>((acc, r) => {
            (acc[main.brandOf.get(r.id) ?? NOT_MATCHED] ??= []).push(r);
            return acc;
          }, {})
        )
          .map(([id, list]) => ({ id, name: id === NOT_MATCHED ? 'Not matched' : main.brandNames.get(id) ?? id, campaigns: list.length, live: list.filter(r => r.status === 'ACTIVE').length, m: sumMetrics(list.map(r => r.m)) }))
          .sort((a, b) => b.m.spend - a.m.spend)
      : [];

  const breadcrumb = filters.campaignId || filters.adsetId;
  const crumbName = filters.adsetId ? main.rows.find(r => r.adsetId === filters.adsetId)?.adsetName : null;
  const tableView = view === 'campaigns' || view === 'adsets' || view === 'ads' || view === 'wastage';
  const level = VIEW_LEVEL[view];
  const showKpis = view !== 'funds' && view !== 'brands';
  const showFilters = !['overview', 'funds', 'brands', 'breakdowns'].includes(view);

  return (
    <>
      <div className="row" style={{ alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
        <h1 style={{ margin: 0 }}>Dashboard</h1>
        <span className="muted small">
          {mode === 'live' ? `Live numbers from Meta for ${account?.name}` : 'Demo numbers (made up, for trying the screens)'} · {rangeLabel(range)}
          {data.prev && ` · arrows compare with ${prevSpan.since} to ${prevSpan.until}`}
        </span>
      </div>
      <p className="muted small" style={{ marginTop: 4 }}>
        Flags, alerts and hints only suggest; nothing here changes an ad in Meta.
        {mode === 'live' && account && sync?.coveredSince && (
          <>
            {' '}
            <a href={`${base}/download?${new URLSearchParams(Object.entries({ account: account.id, range: current.range, since: current.since, until: current.until, scope: current.scope }).filter(([, v]) => v) as Array<[string, string]>).toString()}`}>
              Download ZIP of CSVs
            </a>{' '}
            <span title="Day by day and hour by hour for campaigns, ad sets and ads, plus the splits, read straight from the database">(daily, hourly, splits)</span>
          </>
        )}
      </p>
      <Flash searchParams={searchParams} />
      {mode === 'live' && account && sync && (
        <SyncBar
          brand={brand.slug}
          account={account.id}
          covered={!!sync.coveredSince}
          initial={{
            running: !!sync.running,
            lastOk: sync.lastOk?.toISOString() ?? null,
            failedInRow: sync.failedInRow,
            run: (() => {
              const r = sync.running ?? sync.last;
              return r ? { id: r.id, mode: r.mode, status: r.status, step: r.step, stepsDone: r.stepsDone, stepsTotal: r.stepsTotal, rows: r.rows, error: r.error, startedAt: r.startedAt.toISOString(), finishedAt: r.finishedAt?.toISOString() ?? null } : null;
            })()
          }}
        />
      )}
      {mode === 'live' && account && !fromSync && (
        <RefreshBar
          brand={brand.slug}
          account={account.id}
          view={view}
          range={'since' in range ? '' : range.preset}
          since={'since' in range ? range.since : ''}
          until={'since' in range ? range.until : ''}
          breakdown={kind}
          age={ageLabel(oldest)}
          stale={!oldest || Date.now() - oldest.getTime() > STALE_MS}
          loadMs={loadMs}
        />
      )}

      <div className="panel" style={{ paddingBottom: 12 }}>
        <nav className="subtabs">
        {DASH_VIEWS.map(([k, l]) => (
          <Link key={k} href={link({ view: k === 'overview' ? '' : k, campaign: k === 'adsets' || k === 'ads' ? filters.campaignId : '', adset: k === 'ads' ? filters.adsetId : '', sort: '', dir: '' })} className={view === k ? 'on' : ''}>{l}</Link>
        ))}
      </nav>
        <form className="filters">
          <input type="hidden" name="view" value={current.view} />
          {current.bd && <input type="hidden" name="bd" value={current.bd} />}
          <select name="account" defaultValue={current.account} style={{ maxWidth: 240 }}>
            <option value="demo">Demo account</option>
            {accounts.map(a => <option key={a.id} value={a.id}>{a.name}{readAllowed(a) ? '' : ' (demo: no token yet)'}</option>)}
          </select>
          <select name="range" defaultValue={current.range || 'last_7d'}>
            {PRESETS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <span className="small muted">or</span>
          <input type="date" name="since" defaultValue={current.since} />
          <input type="date" name="until" defaultValue={current.until} />
          <select name="scope" defaultValue={scope}>
            <option value="brand">Only {brand.name}</option>
            <option value="all">Every brand in this account</option>
            <option value="none">Not matched to a brand</option>
          </select>
          {showFilters && (
            <>
              <select name="status" defaultValue={filters.status}>{STATUS_FILTERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              <select name="quick" defaultValue={filters.quick}>{QUICK_FILTERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              {filters.quick === 'custom' && (
                <>
                  <input name="minSpend" defaultValue={current.minSpend} placeholder="Spend from ₹" style={{ maxWidth: 110 }} inputMode="numeric" />
                  <input name="maxSpend" defaultValue={current.maxSpend} placeholder="Spend to ₹" style={{ maxWidth: 110 }} inputMode="numeric" />
                  <input name="minCpp" defaultValue={current.minCpp} placeholder="Cost/purchase from ₹" style={{ maxWidth: 150 }} inputMode="numeric" />
                  <input name="maxCpp" defaultValue={current.maxCpp} placeholder="Cost/purchase to ₹" style={{ maxWidth: 140 }} inputMode="numeric" />
                </>
              )}
              <input type="search" name="q" defaultValue={current.q} placeholder="Search names" style={{ maxWidth: 170 }} />
            </>
          )}
          {(view === 'top' || view === 'daywise' || view === 'overview') && (
            <label className="inline small" style={{ margin: 0 }}>
              Target cost / purchase ₹ <input name="target" defaultValue={current.target || '250'} style={{ maxWidth: 80 }} inputMode="numeric" />
            </label>
          )}
          {view === 'idle' && (
            <label className="inline small" style={{ margin: 0 }}>
              Spent under ₹ <input name="idle" defaultValue={current.idle || '50'} style={{ maxWidth: 70 }} inputMode="numeric" />
            </label>
          )}
          {view === 'ages' && (
            <select name="lvl" defaultValue={ageLevel}>
              <option value="campaign">Campaigns</option>
              <option value="adset">Ad sets</option>
              <option value="ad">Ads</option>
            </select>
          )}
          <button>Show</button>
          {(filters.status || filters.quick || filters.q) && <Link className="small" href={link({ status: '', quick: '', q: '', minSpend: '', maxSpend: '', minCpp: '', maxCpp: '' })}>Clear filters</Link>}
        </form>
        {showFilters && (
          <div className="filters" style={{ marginTop: 8, marginBottom: 0 }}>
            <span className="small muted" style={{ fontWeight: 700 }}>Quick:</span>
            <Link className={`q-good${filters.status === 'active' ? ' on' : ''}`} href={link({ status: filters.status === 'active' ? '' : 'active' })}>Active only</Link>
            <Link className={`q-sky${filters.quick === 'low' ? ' on' : ''}`} href={link({ quick: filters.quick === 'low' ? '' : 'low' })}>Spend &lt; ₹50</Link>
            <Link className={`q-warn${filters.quick === 'cpt300' ? ' on' : ''}`} href={link({ quick: filters.quick === 'cpt300' ? '' : 'cpt300' })}>CPT &gt; ₹300</Link>
            <Link className={`q-bad${filters.quick === 'cpt350' ? ' on' : ''}`} href={link({ quick: filters.quick === 'cpt350' ? '' : 'cpt350' })}>CPT &gt; ₹350</Link>
            <Link className={`q-bad${filters.quick === 'zero' ? ' on' : ''}`} href={link({ quick: filters.quick === 'zero' ? '' : 'zero' })}>Spend &gt; ₹200, 0 sales</Link>
            <Link className={`q-good${filters.quick === 'winners' ? ' on' : ''}`} href={link({ quick: filters.quick === 'winners' ? '' : 'winners' })}>Winners</Link>
            <Link href={link({ status: '', quick: '', q: '', minSpend: '', maxSpend: '', minCpp: '', maxCpp: '' })}>Clear filters</Link>
          </div>
        )}
      </div>

      {error && <div className="flash err">Couldn&apos;t read numbers from Meta: {error}</div>}

      {showKpis && (
        <div className="kpis">
          <Kpi label="Spend" value={rs(total.spend)} now={total.spend} before={prevTotal?.spend} />
          <Kpi label={account?.purchaseAction ? 'Real orders' : 'Purchases'} value={num(total.purchases)} now={total.purchases} before={prevTotal?.purchases} title={account?.purchaseAction ? `Counted from ${account.purchaseAction}` : 'Meta pixel purchases'} />
          <Kpi label="Cost / purchase" value={rs(td.cpp)} now={td.cpp} before={pd?.cpp} lowGood />
          <Kpi label="ROAS" value={x2(td.roas)} now={td.roas} before={pd?.roas} title={`${rs(total.purchaseValue)} in sales`} />
          <Kpi label="Sales value" value={rs(total.purchaseValue)} now={total.purchaseValue} before={prevTotal?.purchaseValue} />
          <Kpi label="CTR (link)" value={pc(td.ctr)} now={td.ctr} before={pd?.ctr} />
          <Kpi label="CPC (link)" value={rs(td.cpc, true)} now={td.cpc} before={pd?.cpc} lowGood />
          <Kpi label="CPM" value={rs(td.cpm, true)} now={td.cpm} before={pd?.cpm} lowGood />
          <Kpi label="Conv. rate" value={pc(td.cvr)} now={td.cvr} before={pd?.cvr} title="Purchases ÷ link clicks" />
          <Kpi label="Order value" value={rs(td.aov)} now={td.aov} before={pd?.aov} />
          <Kpi label="Impressions" value={num(total.impressions)} now={total.impressions} before={prevTotal?.impressions} />
          <Kpi label="Frequency" value={(td.frequency ?? 0).toFixed(2)} now={td.frequency} before={pd?.frequency} lowGood title="Impressions ÷ reach (approximate when rows are added up)" />
          {account?.purchaseAction && <Kpi label="Meta purchases" value={num(total.metaPurchases ?? total.purchases)} title="Meta’s own pixel purchases, next to your real-order column" />}
        </div>
      )}

      {view === 'overview' && (
        <>
          <div className="panel">
            <h3>Spend (bars) and purchases (line) per day</h3>
            <TrendChart days={daily} />
          </div>
          <div className="three">
            <div className="panel">
              <h3>Needs a look</h3>
              <ul className="alerts">
                {alerts.map(a => (
                  <li key={a.text}>
                    <span className={a.tone === 'bad' ? 'err' : a.tone === 'warn' ? 'warn-text' : 'muted'}>{a.tone === 'bad' ? '●' : a.tone === 'warn' ? '▲' : '✓'}</span> {a.href ? <Link href={a.href}>{a.text}</Link> : a.text}
                  </li>
                ))}
              </ul>
            </div>
            <div className="panel">
              <h3>From view to purchase</h3>
              <Funnel
                steps={[
                  { label: 'Impressions', value: total.impressions },
                  { label: 'Link clicks', value: total.clicks },
                  { label: 'Page views', value: total.landingPageViews },
                  { label: 'Adds to cart', value: total.addToCart },
                  { label: 'Checkouts', value: total.initiateCheckout },
                  { label: 'Purchases', value: total.purchases }
                ]}
              />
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
                  {hints.slice(0, 5).map(h => (
                    <div key={h.row.id} className="small" style={{ marginBottom: 6 }}>
                      <b>{h.row.name}</b>: {rs(h.row.dailyBudget)} → <b>{rs(h.suggested)}</b>
                      <div className="muted">{h.reason}</div>
                    </div>
                  ))}
                </>
              )}
            </div>
          </div>
          <div className="two">
            <div className="panel">
              <h3>Top campaigns by spend</h3>
              <Bars items={[...rows].sort((a, b) => b.m.spend - a.m.spend).slice(0, 8).map(r => ({ label: r.name, value: r.m.spend, note: `${r.m.purchases} sales · ${rs(derived(r.m).cpp)}` }))} format={n => rs(n)} />
              {!rows.length && <p className="small muted">No campaigns in this view.</p>}
            </div>
            <div className="panel">
              <h3>Best ads by purchases</h3>
              {scoped(data.ads)
                .filter(r => r.m.purchases > 0)
                .sort((a, b) => b.m.purchases - a.m.purchases)
                .slice(0, 6)
                .map(r => (
                  <div key={r.id} className="namecell small" style={{ marginBottom: 8 }}>
                    <Thumb src={thumbOf(r)} size={40} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</div>
                      <div className="muted">{r.m.purchases} sales · {rs(derived(r.m).cpp)} each · {rs(r.m.spend)} spent</div>
                    </div>
                  </div>
                ))}
              {!scoped(data.ads).some(r => r.m.purchases > 0) && <p className="small muted">No ad has a sale in these days yet.</p>}
              <p className="small"><Link href={link({ view: 'creatives', sort: 'purchases' })}>See every creative</Link></p>
            </div>
          </div>
        </>
      )}

      {tableView && (
        <>
          <div className="row small" style={{ gap: 14, marginBottom: 6, flexWrap: 'wrap' }}>
            {breadcrumb && (
              <span>
                <Link href={link({ campaign: '', adset: '' })}>All</Link>
                {filters.campaignId && <> / <Link href={link({ adset: '', view: 'adsets' })}>{main.rows.find(r => r.campaignId === filters.campaignId)?.campaignName ?? 'Campaign'}</Link></>}
                {filters.adsetId && <> / {crumbName ?? 'Ad set'}</>}
              </span>
            )}
            <span className="muted">{rows.length} of {allRows.length} shown</span>
            {showMore ? <Link href={link({ cols: '' })}>Fewer columns</Link> : <Link href={link({ cols: 'all' })}>More columns</Link>}
            <a href={exportHref}>Download CSV (opens in Excel)</a>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead>
                <tr>
                  {level === 'ad' && head('flag', 'Flag')}
                  {head('name', view === 'campaigns' ? 'Campaign' : view === 'adsets' ? 'Ad set' : 'Ad')}
                  <th>Status</th>
                  {head('age', 'Age', 'Days since it was made')}
                  {level !== 'ad' && head('budget', 'Budget / day')}
                  {level === 'adset' && <th title="Bid strategy, bid cap or minimum ROAS goal">Bid</th>}
                  {cols.map(c => head(c.key, c.label, c.title))}
                  {data.prev && <th title="Spend against the days just before">Spend vs before</th>}
                  {view === 'wastage' && <th>Why</th>}
                </tr>
              </thead>
              <tbody>
                {(view === 'wastage' ? sorted.filter(r => flagOf(r).flag === 'band' || pick(sp.flags) === 'all') : sorted).map(r => {
                  const f = level === 'ad' ? flagOf(r) : null;
                  const before = prevById.get(r.id);
                  const d = before && before.spend > 0 ? Math.round(((r.m.spend - before.spend) / before.spend) * 100) : null;
                  return (
                    <tr key={r.id}>
                      {f && <td><span className={FLAG_CLASS[f.flag]}>{FLAG_LABEL[f.flag]}</span></td>}
                      <td className="small">
                        <div className="namecell">
                          {level === 'ad' && <Thumb src={thumbOf(r)} size={44} />}
                          <div>
                            {view === 'campaigns' ? <Link href={link({ view: 'adsets', campaign: r.id, adset: '', sort: '', dir: '' })}>{r.name}</Link> : view === 'adsets' ? <Link href={link({ view: 'ads', campaign: r.campaignId, adset: r.id, sort: '', dir: '' })}>{r.name}</Link> : r.name}
                            {view !== 'campaigns' && <div className="muted">{view === 'adsets' ? r.campaignName : r.adsetName}</div>}
                            {level === 'ad' && routeOf(r, main.routes) && <div className="muted">Route: {routeOf(r, main.routes)}</div>}
                            {brandTag(main, r.id)}
                          </div>
                        </div>
                      </td>
                      <td className="small">
                        <StatusPill status={r.status} />
                        {r.learning && <div><LearningBadge v={r.learning} /></div>}
                      </td>
                      <td className="small">{ago(r.createdTime)}</td>
                      {level !== 'ad' && <td className="small">{rs(r.dailyBudget)}</td>}
                      {level === 'adset' && <td className="small">{r.bid?.amount ? `Cap ${rs(r.bid.amount)}` : r.bid?.roasFloor ? `ROAS ${r.bid.roasFloor.toFixed(2)}×` : r.bid?.strategy ? r.bid.strategy.replace(/_/g, ' ').toLowerCase() : '–'}</td>}
                      {cols.map(c => (
                        <td key={c.key} className={`small ${c.key === 'cpp' ? cppTone(derived(r.m).cpp, r.m.spend, target) : ''}`}>{c.f(r.m)}</td>
                      ))}
                      {data.prev && <td className={`small ${d === null ? 'muted' : d > 0 ? '' : ''}`}>{d === null ? '–' : `${d > 0 ? '▲' : d < 0 ? '▼' : ''} ${Math.abs(d)}%`}</td>}
                      {view === 'wastage' && f && <td className="small muted">{f.reason}</td>}
                    </tr>
                  );
                })}
                {rows.length > 0 && (
                  <tr className="total">
                    {level === 'ad' && <td />}
                    <td className="small">Total ({rows.length})</td>
                    <td />
                    <td />
                    {level !== 'ad' && <td className="small">{rs(rows.reduce((n, r) => n + (r.dailyBudget ?? 0), 0))}</td>}
                    {level === 'adset' && <td />}
                    {cols.map(c => <td key={c.key} className="small">{c.f(total)}</td>)}
                    {data.prev && <td className="small">{prevTotal && prevTotal.spend > 0 ? `${Math.round(((total.spend - prevTotal.spend) / prevTotal.spend) * 100)}%` : '–'}</td>}
                    {view === 'wastage' && <td />}
                  </tr>
                )}
                {!rows.length && !error && (
                  <tr><td colSpan={cols.length + 6} className="small muted">Nothing here for these filters.{mode === 'demo' ? ' Build a demo launch to see demo numbers.' : ''}</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {view === 'wastage' && (
            <p className="small muted" style={{ marginTop: 8 }}>
              Showing {pick(sp.flags) === 'all' ? 'every ad' : `Band ads only (${counts.band})`}. <Link href={link({ flags: pick(sp.flags) === 'all' ? '' : 'all' })}>{pick(sp.flags) === 'all' ? 'Show Band only' : 'Show every ad'}</Link>.
              {' '}Band: spent {rs(rules.spendThreshold)}+ with no purchase and CTR under {rules.ctrBadBelow}%. Zinda: {rules.zindaMinPurchases}+ purchase(s) and CTR {rules.ctrGoodAtLeast}%+. Change these in Settings.
            </p>
          )}
        </>
      )}

      {view === 'creatives' && (
        <>
          <div className="row small" style={{ gap: 14, marginBottom: 8 }}>
            <span className="muted">{rows.length} ads · sorted by</span>
            {(['spend', 'purchases', 'cpp', 'roas', 'ctr'] as const).map(k => (
              <Link key={k} href={link({ sort: k === 'spend' ? '' : k, dir: k === 'cpp' ? 'asc' : '' })} className={sortKey === k ? 'on' : ''}>{COLS.find(c => c.key === k)?.label}</Link>
            ))}
            <a href={exportHref}>Download CSV</a>
          </div>
          <div className="gallery">
            {sorted.slice(0, 120).map(r => {
              const f = flagOf(r);
              const dd = derived(r.m);
              return (
                <div key={r.id} className="card">
                  <Thumb src={thumbOf(r)} size={210} alt={r.name} />
                  <div className="card-body">
                    <div className="small" style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.name}>{r.name}</div>
                    <div className="small muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.adsetName}</div>
                    <div className="row small" style={{ gap: 6 }}><span className={FLAG_CLASS[f.flag]}>{FLAG_LABEL[f.flag]}</span><StatusPill status={r.status} /></div>
                    <div className="card-grid">
                      <span>Spend</span><b>{rs(r.m.spend)}</b>
                      <span>Sales</span><b>{num(r.m.purchases)}</b>
                      <span>Cost / sale</span><b className={cppTone(dd.cpp, r.m.spend, target)}>{rs(dd.cpp)}</b>
                      <span>ROAS</span><b>{x2(dd.roas)}</b>
                      <span>CTR</span><b>{pc(dd.ctr)}</b>
                      <span>Age</span><b>{ago(r.createdTime)}</b>
                    </div>
                    {routeOf(r, main.routes) && <div className="small muted">Route: {routeOf(r, main.routes)}</div>}
                  </div>
                </div>
              );
            })}
          </div>
          {rows.length > 120 && <p className="small muted">Showing the first 120. Narrow the filters to see others.</p>}
          {!rows.length && <p className="small muted">No ads for these filters.</p>}
        </>
      )}

      {view === 'top' && (
        <>
          <p className="small muted">Ads with at least one sale and a cost per purchase of {rs(target)} or less in these days, grouped by creative route. {winners.length} winning ad(s).</p>
          <div className="two">
            {winnersByRoute.map(([route, list]) => (
              <div key={route} className="panel">
                <h3>{route} <span className="muted small">· {list.length} winner(s)</span></h3>
                {list.slice(0, 8).map(r => (
                  <div key={r.id} className="namecell small" style={{ marginBottom: 8 }}>
                    <Thumb src={thumbOf(r)} size={44} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.name}>{r.name}</div>
                      <div className="muted">{r.adsetName}</div>
                      <div><b>{rs(derived(r.m).cpp)}</b> per sale · {r.m.purchases} sales · {rs(r.m.spend)} · <StatusPill status={r.status} /></div>
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
          {!winners.length && <p className="small muted">No ad is at or under {rs(target)} per purchase in these days. Try a longer date range or a higher target.</p>}
          <div className="panel">
            <h3>Top ad sets (cost per purchase {rs(target)} or less)</h3>
            <table>
              <thead><tr><th>Ad set</th><th>Status</th><th>Budget</th><th>Spend</th><th>Sales</th><th>Cost / sale</th><th>ROAS</th></tr></thead>
              <tbody>
                {topSets.map(r => (
                  <tr key={r.id}>
                    <td className="small">{r.name}<div className="muted">{r.campaignName}</div></td>
                    <td className="small"><StatusPill status={r.status} /> <LearningBadge v={r.learning} /></td>
                    <td className="small">{rs(r.dailyBudget)}</td>
                    <td className="small">{rs(r.m.spend)}</td>
                    <td className="small">{num(r.m.purchases)}</td>
                    <td className={`small ${cppTone(derived(r.m).cpp, r.m.spend, target)}`}>{rs(derived(r.m).cpp)}</td>
                    <td className="small">{x2(derived(r.m).roas)}</td>
                  </tr>
                ))}
                {!topSets.length && <tr><td colSpan={7} className="small muted">None in these days.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}

      {view === 'breakdowns' && (
        <>
          <div className="subtabs">
            {BREAKDOWNS.map(([k, l]) => <Link key={k} href={link({ bd: k === 'age' ? '' : k })} className={kind === k ? 'on' : ''}>{l}</Link>)}
          </div>
          {kind === 'hour' ? (
            <div className="panel">
              <h3>Spend (bars) and purchases (line) by hour of day, account time</h3>
              <SlotChart slots={Array.from({ length: 24 }, (_, h) => String(h).padStart(2, '0')).map(h => { const g = bdGroups.find(x => x.key === h); return { label: h, spend: g?.m.spend ?? 0, purchases: g?.m.purchases ?? 0 }; })} />
            </div>
          ) : (
            <div className="two">
              <div className="panel">
                <h3>Where the money went</h3>
                <Share items={bdGroups.slice(0, 14).map(g => ({ label: nice(g.key), value: g.m.spend }))} format={n => rs(n)} />
              </div>
              <div className="panel">
                <h3>Cost per purchase</h3>
                <Share
                  items={bdGroups.filter(g => g.m.purchases > 0).slice(0, 14).map(g => { const c = derived(g.m).cpp ?? 0; return { label: nice(g.key), value: c, note: `${g.m.purchases} sales`, tone: c > target * 1.4 ? 'bad' : c > target ? 'warn' : '' }; })}
                  format={n => rs(n)}
                  note="Shorter is cheaper. Slices with no sale are left out."
                />
              </div>
            </div>
          )}
          <table>
            <thead><tr><th>{BREAKDOWNS.find(([k]) => k === kind)?.[1]}</th>{cols.map(c => <th key={c.key} title={c.title}>{c.label}</th>)}<th>Share of spend</th></tr></thead>
            <tbody>
              {bdGroups.map(g => (
                <tr key={g.key}>
                  <td className="small">{nice(g.key)}</td>
                  {cols.map(c => <td key={c.key} className={`small ${c.key === 'cpp' ? cppTone(derived(g.m).cpp, g.m.spend, target) : ''}`}>{c.f(g.m)}</td>)}
                  <td className="small">{total.spend ? `${((g.m.spend / Math.max(1, bdGroups.reduce((n, x) => n + x.m.spend, 0))) * 100).toFixed(1)}%` : '–'}</td>
                </tr>
              ))}
              {!bdGroups.length && <tr><td colSpan={cols.length + 2} className="small muted">No numbers for this split in these days.</td></tr>}
            </tbody>
          </table>
          <p className="small muted" style={{ marginTop: 8 }}>Meta sends these splits per campaign; only the campaigns in this view are added up. Meta may model some age, gender and region numbers.</p>
        </>
      )}

      {view === 'daywise' && (
        <>
          <p className="small muted">Each ad set&apos;s spend and sales per day. Colours compare cost per purchase with your target of {rs(target)}: green under, amber near, red over, grey no sale yet. The suggestion is a hint only.</p>
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead>
                <tr>
                  {head('name', 'Ad set')}
                  {head('age', 'Age')}
                  {days.map(d => <th key={d} className="small" style={{ whiteSpace: 'nowrap' }}>{new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' })}</th>)}
                  {head('spend', 'Total')}
                  {head('cpp', 'Cost / sale')}
                  <th>Hint</th>
                </tr>
              </thead>
              <tbody>
                {dayGrid.map(({ r, cells, suggestion }) => (
                  <tr key={r.id}>
                    <td className="small" style={{ minWidth: 220 }}>{r.name}<div className="muted">{r.campaignName}</div><StatusPill status={r.status} /> <LearningBadge v={r.learning} /></td>
                    <td className="small">{ago(r.createdTime)}</td>
                    {days.map(d => {
                      const m = cells.get(d);
                      return (
                        <td key={d} className={`heat ${m ? cppTone(derived(m).cpp, m.spend, target) : 'heat-0'}`}>
                          {m && m.spend > 0 ? <>{rs(m.spend)}<br />{m.purchases} sale{m.purchases === 1 ? '' : 's'}</> : '–'}
                        </td>
                      );
                    })}
                    <td className="small">{rs(r.m.spend)}<div className="muted">{r.m.purchases} sales</div></td>
                    <td className={`small ${cppTone(derived(r.m).cpp, r.m.spend, target)}`}>{rs(derived(r.m).cpp)}</td>
                    <td><span className={suggestion.c}>{suggestion.t}</span></td>
                  </tr>
                ))}
                {!dayGrid.length && <tr><td colSpan={days.length + 5} className="small muted">No ad sets for these filters.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}

      {view === 'ages' && (
        <>
          <p className="small muted">Grouped by how many days ago each {ageLevel === 'campaign' ? 'campaign' : ageLevel === 'adset' ? 'ad set' : 'ad'} was made (India time), with its numbers in these days.</p>
          <div className="two">
            <div className="panel">
              <h3>Spend by age</h3>
              <Share items={ageGroups.map(g => ({ label: g.bucket, value: g.m.spend, note: `${g.count}` }))} format={n => rs(n)} />
            </div>
            <div className="panel">
              <h3>Cost per purchase by age</h3>
              <Share items={ageGroups.filter(g => g.m.purchases).map(g => { const c = derived(g.m).cpp ?? 0; return { label: g.bucket, value: c, note: `${g.m.purchases} sales`, tone: c > target * 1.4 ? 'bad' : c > target ? 'warn' : '' }; })} format={n => rs(n)} />
            </div>
          </div>
          <table>
            <thead><tr><th>Age</th><th>How many</th><th>Live now</th>{cols.map(c => <th key={c.key} title={c.title}>{c.label}</th>)}</tr></thead>
            <tbody>
              {ageGroups.map(g => (
                <tr key={g.bucket}>
                  <td className="small">{g.bucket}</td>
                  <td className="small">{g.count}</td>
                  <td className="small">{g.live}</td>
                  {cols.map(c => <td key={c.key} className={`small ${c.key === 'cpp' ? cppTone(derived(g.m).cpp, g.m.spend, target) : ''}`}>{c.f(g.m)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {view === 'idle' && (
        <>
          <p className="small muted">Active ads made 2 or more days ago that spent under {rs(idleMax)} in these days. Meta often stops delivering these; pausing them or swapping in a new creative is worth a look.</p>
          <table>
            <thead><tr><th>Ad</th><th>Status</th><th>Age</th><th>Spend</th><th>Impressions</th><th>Sales</th></tr></thead>
            <tbody>
              {idleRows.map(r => (
                <tr key={r.id}>
                  <td className="small"><div className="namecell"><Thumb src={thumbOf(r)} size={40} /><div>{r.name}<div className="muted">{r.adsetName} · {r.campaignName}</div>{routeOf(r, main.routes) && <div className="muted">Route: {routeOf(r, main.routes)}</div>}</div></div></td>
                  <td className="small"><StatusPill status={r.status} /></td>
                  <td className="small">{ago(r.createdTime)}</td>
                  <td className="small">{rs(r.m.spend)}</td>
                  <td className="small">{num(r.m.impressions)}</td>
                  <td className="small">{num(r.m.purchases)}</td>
                </tr>
              ))}
              {!idleRows.length && <tr><td colSpan={6} className="small muted">Every active ad older than 2 days spent at least {rs(idleMax)}.</td></tr>}
            </tbody>
          </table>
        </>
      )}

      {view === 'routes' && (
        <>
          <div className="two">
            <div className="panel">
              <h3>Cost per purchase by creative route</h3>
              <Bars items={routeGroups.filter(g => g.m.purchases).map(g => ({ label: g.route, value: derived(g.m).cpp ?? 0, note: `${g.m.purchases} purchases` }))} format={n => rs(n)} />
              {!routeGroups.some(g => g.m.purchases) && <p className="small muted">No purchases yet in this view.</p>}
            </div>
            <div className="panel">
              <h3>Spend by route</h3>
              <Share items={routeGroups.map(g => ({ label: g.route, value: g.m.spend, note: `${g.ads} ads` }))} format={n => rs(n)} />
            </div>
          </div>
          <table>
            <thead><tr><th>Route</th><th>Ads</th>{cols.map(c => <th key={c.key} title={c.title}>{c.label}</th>)}</tr></thead>
            <tbody>
              {routeGroups.map(g => (
                <tr key={g.route}>
                  <td className="small">{g.route}</td>
                  <td className="small">{g.ads}</td>
                  {cols.map(c => <td key={c.key} className={`small ${c.key === 'cpp' ? cppTone(derived(g.m).cpp, g.m.spend, target) : ''}`}>{c.f(g.m)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="small muted" style={{ marginTop: 8 }}>An ad&apos;s route comes from the Creative Studio image it used, or from &quot;| R:route&quot; at the end of its name.</p>
        </>
      )}

      {view === 'brands' && (
        <>
          <p className="small muted">Every campaign in {account?.name ?? 'the demo account'}, split by brand (by each ad&apos;s Facebook Page, then the brand code in the campaign name).</p>
          <div className="two">
            <div className="panel">
              <h3>Spend by brand</h3>
              <Share items={brandRows.map(b => ({ label: b.name, value: b.m.spend, note: `${b.m.purchases} sales` }))} format={n => rs(n)} />
            </div>
            <div className="panel">
              <h3>Cost per purchase by brand</h3>
              <Bars items={brandRows.filter(b => b.m.purchases).map(b => ({ label: b.name, value: derived(b.m).cpp ?? 0 }))} format={n => rs(n)} />
            </div>
          </div>
          <table>
            <thead><tr><th>Brand</th><th>Campaigns</th><th>Live</th>{cols.map(c => <th key={c.key} title={c.title}>{c.label}</th>)}</tr></thead>
            <tbody>
              {brandRows.map(b => (
                <tr key={b.id}>
                  <td className="small">{b.id === NOT_MATCHED ? <Link href={link({ view: 'campaigns', scope: 'none' })}>{b.name}</Link> : b.name}</td>
                  <td className="small">{b.campaigns}</td>
                  <td className="small">{b.live}</td>
                  {cols.map(c => <td key={c.key} className="small">{c.f(b.m)}</td>)}
                </tr>
              ))}
              <tr className="total">
                <td className="small">Whole account</td>
                <td className="small">{main.rows.length}</td>
                <td className="small">{main.rows.filter(r => r.status === 'ACTIVE').length}</td>
                {cols.map(c => <td key={c.key} className="small">{c.f(sumMetrics(main.rows.map(r => r.m)))}</td>)}
              </tr>
            </tbody>
          </table>
        </>
      )}

      {view === 'funds' && (
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))' }}>
          {data.funds.map(x => (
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

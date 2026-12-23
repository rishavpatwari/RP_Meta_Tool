import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { adAccounts, brandAdAccounts } from '@/db/schema';
import { requireBrand } from '@/lib/auth';
import { accountCtx, liveAllowed, providerFor, type DatePreset } from '@/lib/meta';
import { evaluateAd, evaluateScale, normalizeRules, type Flag } from '@/lib/rules/wastage';
import { Flash, type SearchParams } from '@/components/ui';

const RANGES: Array<[DatePreset, string]> = [
  ['today', 'Today'],
  ['yesterday', 'Yesterday'],
  ['last_3d', 'Last 3 days'],
  ['last_7d', 'Last 7 days'],
  ['last_14d', 'Last 14 days'],
  ['last_30d', 'Last 30 days']
];
const FLAG_LABEL: Record<Flag, string> = { band: 'Band', zinda: 'Zinda', watching: 'Watching', review: 'Review' };
const FLAG_CLASS: Record<Flag, string> = { band: 'badge in_review', zinda: 'badge approved', watching: 'badge draft', review: 'badge' };
const rs = (n: number) => `\u20b9${Math.round(n).toLocaleString('en-IN')}`;

function pick(v: string | string[] | undefined) {
  return typeof v === 'string' ? v : '';
}

export default async function DashboardPage({ params, searchParams }: { params: Promise<{ brand: string }>; searchParams: SearchParams }) {
  const { brand } = await requireBrand((await params).brand);
  const sp = await searchParams;
  const accounts = (
    await db
      .select({ a: adAccounts })
      .from(brandAdAccounts)
      .innerJoin(adAccounts, eq(adAccounts.id, brandAdAccounts.adAccountId))
      .where(eq(brandAdAccounts.brandId, brand.id))
  ).map(r => r.a);
  const range = (RANGES.find(([k]) => k === pick(sp.range))?.[0] ?? 'last_7d') as DatePreset;
  const chosen = accounts.find(a => a.id === pick(sp.account)) ?? null;
  const mode: 'demo' | 'live' = chosen && liveAllowed(chosen) ? 'live' : 'demo';
  const onlyBrand = pick(sp.all) !== '1';
  const rules = normalizeRules(brand.adRules);

  let error: string | null = null;
  let data: Awaited<ReturnType<ReturnType<typeof providerFor>['insights']>> = { ads: [], adsets: [] };
  try {
    data = await providerFor(mode).insights(accountCtx(brand, chosen, mode), { datePreset: range, purchaseAction: chosen?.purchaseAction ?? null });
  } catch (e) {
    error = (e as Error).message;
  }
  const prefix = `${brand.code} `;
  const mine = (name: string) => !onlyBrand || name.toUpperCase().startsWith(prefix.toUpperCase()) || name.toUpperCase().startsWith(`${brand.code} |`);
  const ads = data.ads.filter(a => mine(a.campaignName) || mine(a.adsetName)).map(a => ({ ...a, flag: evaluateAd(a, rules) }));
  const adsets = data.adsets.filter(a => mine(a.name)).map(a => ({ ...a, scale: evaluateScale(a, rules) }));
  const band = ads.filter(a => a.flag.flag === 'band');
  const totals = ads.reduce((t, a) => ({ spend: t.spend + a.spend, purchases: t.purchases + a.purchases, clicks: t.clicks + a.linkClicks, impressions: t.impressions + a.impressions }), { spend: 0, purchases: 0, clicks: 0, impressions: 0 });
  const order: Record<Flag, number> = { band: 0, review: 1, zinda: 2, watching: 3 };
  ads.sort((a, b) => order[a.flag.flag] - order[b.flag.flag] || b.spend - a.spend);
  const scaleList = adsets.filter(a => a.scale.scale);

  return (
    <>
      <h1>Dashboard</h1>
      <p className="muted small">
        {mode === 'live' ? `Live numbers from Meta for ${chosen?.name}.` : 'Demo numbers from the demo account (made up, for trying the screens).'} Flags and hints only suggest; nothing here changes an ad.
      </p>
      <Flash searchParams={searchParams} />
      <form className="row" style={{ marginBottom: 12 }}>
        <select name="account" defaultValue={chosen?.id ?? ''} style={{ maxWidth: 260 }}>
          <option value="">Demo account</option>
          {accounts.map(a => <option key={a.id} value={a.id}>{a.name}{liveAllowed(a) ? '' : ' (demo)'}</option>)}
        </select>
        <select name="range" defaultValue={range} style={{ maxWidth: 180 }}>
          {RANGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <label className="small" style={{ margin: 0 }}>
          <input type="checkbox" name="all" value="1" defaultChecked={!onlyBrand} /> Show every brand in this account
        </label>
        <button>Show</button>
      </form>
      {error && <div className="flash err">Couldn&apos;t read numbers from Meta: {error}</div>}

      <div className="stats">
        <div className="stat"><b>{rs(totals.spend)}</b><span className="small muted">spend</span></div>
        <div className="stat"><b>{totals.purchases}</b><span className="small muted">purchases{chosen?.purchaseAction ? ` (${chosen.purchaseAction})` : ''}</span></div>
        <div className="stat"><b>{totals.purchases ? rs(totals.spend / totals.purchases) : '\u2013'}</b><span className="small muted">cost per purchase</span></div>
        <div className="stat"><b>{totals.impressions ? `${((totals.clicks / totals.impressions) * 100).toFixed(2)}%` : '\u2013'}</b><span className="small muted">link CTR</span></div>
        <div className="stat" style={band.length ? { borderColor: 'var(--err)' } : undefined}><b>{rs(band.reduce((n, a) => n + a.spend, 0))}</b><span className="small muted">spent on {band.length} Band ad(s)</span></div>
        <div className="stat"><b>{scaleList.length}</b><span className="small muted">ad sets ready for +{rules.scale.pct}%</span></div>
      </div>

      {scaleList.length > 0 && (
        <div className="panel">
          <h3>Budget hints</h3>
          <table>
            <thead><tr><th>Ad set</th><th>Budget now</th><th>Suggested</th><th>Why</th></tr></thead>
            <tbody>
              {scaleList.map(a => (
                <tr key={a.id}>
                  <td className="small">{a.name}</td>
                  <td className="small">{a.dailyBudget ? rs(a.dailyBudget) : ''}</td>
                  <td className="small"><b>{a.scale.suggestedBudget ? rs(a.scale.suggestedBudget) : ''}</b></td>
                  <td className="small muted">{a.scale.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="small muted">Change budgets in Ads Manager for now; editing from here comes later.</p>
        </div>
      )}

      <h2>Ads ({ads.length})</h2>
      <table>
        <thead><tr><th>Flag</th><th>Ad</th><th>Spend</th><th>Purchases</th><th>Cost / purchase</th><th>CTR</th><th>Why</th></tr></thead>
        <tbody>
          {ads.map(a => (
            <tr key={a.id}>
              <td><span className={FLAG_CLASS[a.flag.flag]}>{FLAG_LABEL[a.flag.flag]}</span></td>
              <td className="small">{a.name}<div className="muted">{a.adsetName}</div></td>
              <td className="small">{rs(a.spend)}</td>
              <td className="small">{a.purchases}</td>
              <td className="small">{a.purchases ? rs(a.spend / a.purchases) : ''}</td>
              <td className="small">{a.ctr === null ? '' : `${a.ctr.toFixed(2)}%`}</td>
              <td className="small muted">{a.flag.reason}</td>
            </tr>
          ))}
          {!ads.length && !error && (
            <tr><td colSpan={7} className="small muted">No ads with numbers in this range{onlyBrand ? ` whose campaign or ad set name starts with "${brand.code}"` : ''}. Build a launch to see demo numbers.</td></tr>
          )}
        </tbody>
      </table>
      <p className="small muted" style={{ marginTop: 8 }}>
        Band: spent {rs(rules.spendThreshold)}+ with no purchase and CTR under {rules.ctrBadBelow}%. Zinda: {rules.zindaMinPurchases}+ purchase(s) and CTR {rules.ctrGoodAtLeast}%+. Change these in Settings.
      </p>
    </>
  );
}

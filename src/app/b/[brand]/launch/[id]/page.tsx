import Link from 'next/link';
import { notFound } from 'next/navigation';
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import { db } from '@/db';
import { adAccounts, demoObjects, launches, products } from '@/db/schema';
import { canEdit, requireBrand } from '@/lib/auth';
import { IN_REGION_KEYS } from '@/lib/meta';
import { loadPlanContext } from '@/lib/launch/run';
import { planLaunch } from '@/lib/launch/plan';
import { duplicateLaunchAction, launchAction } from '@/app/actions';
import { Flash, type SearchParams } from '@/components/ui';
import { LaunchEditSettings, RowTargeting } from '@/components/launch-edit';
import { cleanItems } from '@/lib/launch/settings';

const STATES = Object.keys(IN_REGION_KEYS).sort();

export default async function LaunchPage({ params, searchParams }: { params: Promise<{ brand: string; id: string }>; searchParams: SearchParams }) {
  const { brand: slug, id } = await params;
  const { brand, role } = await requireBrand(slug);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [launch] = await db.select().from(launches).where(and(eq(launches.id, id), eq(launches.brandId, brand.id))).limit(1);
  if (!launch) notFound();
  const ctx = await loadPlanContext(brand, launch.map);
  const plan = planLaunch(launch.input, ctx);
  const productList = await db
    .select({ id: products.id, title: products.title, advertise: products.advertise })
    .from(products)
    .where(and(eq(products.brandId, brand.id), isNull(products.removedAt)))
    .orderBy(desc(products.advertise), asc(products.title));
  const groups = Array.from(ctx.interestGroups.values()).sort((a, b) => a.name.localeCompare(b.name));
  const [account] = launch.adAccountId ? await db.select().from(adAccounts).where(eq(adAccounts.id, launch.adAccountId)).limit(1) : [];
  const languages = brand.languages.length ? brand.languages : ['English', 'Hindi'];
  const routes = Array.from(new Set(ctx.assets.map(a => a.route).filter((r): r is string => !!r))).sort();
  // A build that stopped without finishing (a closed tab, a server restart) must not lock the page.
  const stuck = launch.status === 'building' && launch.updatedAt.getTime() < Date.now() - 5 * 60_000;
  const editable = canEdit(role) && (launch.status !== 'building' || stuck);
  const canBuild = (role === 'admin' || role === 'reviewer') && (launch.mode === 'demo' || role === 'admin');
  const built = !!launch.map.campaignId;
  const builtIds = [launch.map.campaignId, ...Object.values(launch.map.adsets ?? {}), ...Object.values(launch.map.ads ?? {})].filter(Boolean) as string[];
  const demo = launch.mode === 'demo' && builtIds.length ? await db.select().from(demoObjects).where(inArray(demoObjects.id, builtIds)) : [];

  return (
    <>
      <p className="small"><Link href={`/b/${brand.slug}/launch`}>Launch</Link> /</p>
      <h1>{launch.input.campaignName || 'New launch'}</h1>
      <p className="small muted">
        {launch.mode === 'live' ? `Live Meta · ${account?.name ?? 'no account'}` : 'Demo account: nothing is sent to Meta'} · {plan.counts.adsets} ad sets · {plan.counts.ads} ads
        {plan.counts.alreadyBuilt ? ` · ${plan.counts.alreadyBuilt} already built` : ''} · everything is created paused
      </p>
      <Flash searchParams={searchParams} />
      {launch.status === 'building' && !stuck && <div className="warn">Building now. This page unlocks when it finishes; reload in a minute.</div>}
      {plan.campaignErrors.map(e => <div key={e} className="flash err">{e}</div>)}
      {(() => {
        // Meta's refusals from the last Validate or Build, at the top where they're seen.
        const start = launch.log.map(l => l.text).findLastIndex(t => /^(Validate|Build) started/.test(t));
        const last = start >= 0 ? launch.log.slice(start).filter(l => l.level !== 'info' && !/^Build finished|^Validate found problems/.test(l.text)) : [];
        return last.length ? (
          <div className="panel small">
            <b>From the last {launch.log[start].text.startsWith('Build') ? 'Build' : 'Validate'}:</b>
            <ul className="ql-log">{last.slice(0, 30).map((l, i) => <li key={i} className={l.level}>{l.text}</li>)}</ul>
          </div>
        ) : null;
      })()}
      {plan.campaignWarnings.map(w => <div key={w} className="warn">{w}</div>)}
      <div className="panel small" style={{ display: 'flex', gap: 18, flexWrap: 'wrap', alignItems: 'center' }}>
        <span><b>Budget:</b> {plan.settings.campaign.budgetMode === 'cbo' ? `Campaign budget (CBO) ₹${plan.settings.campaign.campaignBudget.toLocaleString('en-IN')} a day; the ad sets carry no budget of their own, so the ad set budget boxes below are ignored` : 'Ad set budgets (ABO), as in each ad set below'}</span>
        <span><b>Bid:</b> {(() => { const c = plan.settings.campaign.budgetMode === 'cbo' ? plan.settings.campaign : plan.settings.adset; return c.bidStrategy === 'COST_CAP' ? `Cost per result goal ₹${c.bidAmount}` : c.bidStrategy === 'LOWEST_COST_WITH_BID_CAP' ? `Bid cap ₹${c.bidAmount}` : c.bidStrategy === 'LOWEST_COST_WITH_MIN_ROAS' ? `ROAS goal ${c.roasGoal}` : 'Highest volume'; })()}</span>
        <span><b>Advantage+ creative edits on:</b> {Object.entries(plan.settings.ad.enhancements).filter(([, v]) => v).map(([k]) => k.replace(/_/g, ' ')).join(', ') || 'none'}</span>
        {canEdit(role) && (
          <form action={duplicateLaunchAction} style={{ display: 'flex', gap: 6, alignItems: 'center', marginLeft: 'auto' }}>
            <input type="hidden" name="brand" value={brand.slug} />
            <input type="hidden" name="id" value={launch.id} />
            <select name="productId" defaultValue="" style={{ maxWidth: 260 }} aria-label="Product for the copy">
              <option value="">Same product</option>
              {productList.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
            </select>
            <button>Duplicate launch</button>
          </form>
        )}
        {launch.mode === 'demo' && canBuild && role === 'admin' && (
          <form action={launchAction}>
            <input type="hidden" name="brand" value={brand.slug} />
            <input type="hidden" name="id" value={launch.id} />
            <button name="op" value="copylive" className="primary">Copy to live Meta (paused)</button>
          </form>
        )}
      </div>

      <form action={launchAction}>
        <input type="hidden" name="brand" value={brand.slug} />
        <input type="hidden" name="id" value={launch.id} />
        <fieldset disabled={!editable} style={{ border: 0, padding: 0, margin: 0 }}>
          <div className="panel">
            <div className="row">
              <div style={{ flex: 2 }}>
                <label>Campaign name {built && '(already created)'}</label>
                <input type="text" name="campaignName" defaultValue={launch.input.campaignName} readOnly={built} />
              </div>
              <div style={{ flex: 3 }}>
                <label>URL parameters on every ad</label>
                <input type="text" name="urlTags" defaultValue={launch.input.urlTags} />
              </div>
            </div>
          </div>

          <LaunchEditSettings
            initial={plan.settings}
            adsetCount={plan.rows.length}
            perAdsetTotal={plan.rows.reduce((n, r) => n + (r.input.dailyBudget || 0), 0)}
            brand={brand.slug}
            accountId={launch.adAccountId ?? ''}
            campaignBuilt={built}
          />

          {plan.rows.map((r, i) => {
            const k = r.key;
            const row = r.input;
            return (
              <div key={k} className="panel">
                <input type="hidden" name="rowKey" value={k} />
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <h3>Ad set {i + 1}{r.built ? ' · built' : ''}</h3>
                  {!r.built && <button name="op" value={`remove:${k}`} className="danger">Remove</button>}
                </div>
                <div className="row">
                  <div style={{ flex: 3, minWidth: 220 }}>
                    <label>Product</label>
                    <select name={`row_${k}_productId`} defaultValue={row.productId}>
                      <option value="">Pick a product</option>
                      {productList.map(p => <option key={p.id} value={p.id}>{p.title}{p.advertise ? '' : ' (not marked to advertise)'}</option>)}
                    </select>
                  </div>
                  <div style={{ flex: 1, minWidth: 120 }}>
                    <label>Language</label>
                    <select name={`row_${k}_language`} defaultValue={row.language}>
                      {Array.from(new Set([...languages, row.language])).map(l => <option key={l} value={l}>{l}</option>)}
                    </select>
                  </div>
                  {(routes.length > 0 || row.route) && (
                    <div style={{ flex: 1, minWidth: 150 }}>
                      <label>Creative route</label>
                      <select name={`row_${k}_route`} defaultValue={row.route ?? ''}>
                        <option value="">Any route</option>
                        {Array.from(new Set([...routes, ...(row.route ? [row.route] : [])])).map(r => <option key={r} value={r}>{r}</option>)}
                      </select>
                    </div>
                  )}
                  <RowTargeting
                    rowKey={k}
                    brand={brand.slug}
                    accountId={launch.adAccountId ?? ''}
                    groups={groups.filter(g => g.keywords.length || g.items?.length).map(g => ({ id: g.id, name: g.name, items: g.items ?? [] }))}
                    groupId={row.interestGroupId ?? ''}
                    items={cleanItems(row.items)}
                    theme={row.route ?? `Ad set ${i + 1}`}
                    disabled={!editable || r.built}
                  />
                </div>
                <div className="row">
                  <div style={{ flex: 1 }}><label>Daily budget (₹){plan.settings.campaign.budgetMode === 'cbo' ? ' (not used under CBO)' : ''}</label><input type="number" name={`row_${k}_dailyBudget`} defaultValue={row.dailyBudget} min={0} /></div>
                  <div style={{ flex: 1 }}><label>Ads</label><input type="number" name={`row_${k}_adsCount`} defaultValue={row.adsCount} min={1} max={10} /></div>
                  <div style={{ flex: 1 }}><label>Age from</label><input type="number" name={`row_${k}_ageMin`} defaultValue={row.ageMin} min={18} max={65} /></div>
                  <div style={{ flex: 1 }}><label>Age to</label><input type="number" name={`row_${k}_ageMax`} defaultValue={row.ageMax} min={18} max={65} /></div>
                  <div style={{ flex: 1 }}>
                    <label>Gender</label>
                    <select name={`row_${k}_gender`} defaultValue={row.gender}>
                      <option value="all">All</option><option value="female">Women</option><option value="male">Men</option>
                    </select>
                  </div>
                </div>
                <div className="row" style={{ alignItems: 'flex-start' }}>
                  <div style={{ flex: 1, minWidth: 200 }}>
                    <label>States (none = all India)</label>
                    <select name={`row_${k}_states`} multiple defaultValue={row.states} style={{ height: 110 }}>
                      {STATES.map(s => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </div>
                  <div style={{ flex: 2, minWidth: 220 }}>
                    <label>Or pincodes (comma or new line; replaces states)</label>
                    <textarea name={`row_${k}_pincodes`} defaultValue={row.pincodes.join(', ')} style={{ minHeight: 110 }} />
                  </div>
                </div>

                <div style={{ marginTop: 10 }}>
                  <div className="small"><b>{r.name}</b></div>
                  {r.errors.map(e => <div key={e} className="flash err" style={{ margin: '6px 0', padding: '6px 10px' }}>{e}</div>)}
                  {r.warnings.map(w => <div key={w} className="warn">{w}</div>)}
                  {r.interestGroup && <div className="small muted">Interests: {r.interestGroup.items?.length ? r.interestGroup.items.map(x => x.name).join(', ') : r.interestGroup.keywords.join(', ')}</div>}
                  {r.ads.length > 0 && (
                    <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', marginTop: 8 }}>
                      {r.ads.map(ad => (
                        <div key={ad.key} className="card">
                          <div className="thumb">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={`/api/files/${ad.asset.storageKey}`} alt={ad.asset.title} loading="lazy" />
                          </div>
                          <div className="body">
                            <div><b>#{ad.n}</b> {ad.built ? '· built' : ''} <span className="muted">{ad.asset.aspect}</span></div>
                            <div className="muted" style={{ maxHeight: 54, overflow: 'hidden' }}>{ad.copy.primaryText}</div>
                            <div><b>{ad.copy.headline}</b></div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {editable && (
            <div className="panel">
              <h3>Fill from image groups</h3>
              <p className="small muted">
                Makes one ad set for every group of approved images of this product (set the group when you upload on the Assets page). Each ad set gets as many ads as its group has images, and copies the location, age and gender of the last ad set above. Use the list below to give each ad set its own interest group, or pick one in each ad set afterwards. The total budget is split evenly.
              </p>
              <div className="row">
                <div style={{ flex: 3 }}>
                  <label>Product</label>
                  <select name="gProduct" defaultValue={plan.rows.at(-1)?.input.productId ?? ''}>
                    <option value="">Choose…</option>
                    {productList.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
                  </select>
                </div>
                <div style={{ flex: 1 }}>
                  <label>Language</label>
                  <select name="gLanguage" defaultValue={plan.rows.at(-1)?.input.language ?? languages[0]}>
                    {languages.map(l => <option key={l} value={l}>{l}</option>)}
                  </select>
                </div>
                <div style={{ flex: 1 }}>
                  <label>Total daily budget ₹ (optional)</label>
                  <input type="number" name="gBudget" min={0} step={1} placeholder="e.g. 2500" />
                </div>
              </div>
              <label>Interest group for each ad set (optional): one name per line, line 1 for the first group, line 2 for the second</label>
              <textarea name="gInterests" rows={5} placeholder={'Fitness\nHealthy cooking\nDiabetes care'} />
            </div>
          )}
          {editable && (
            <div className="row" style={{ position: 'sticky', bottom: 0, background: 'var(--bg)', padding: '10px 0' }}>
              <button name="op" value="add">Add ad set</button>
              <button name="op" value="groups" title="One ad set for every image group of the product below">One ad set per group</button>
              <button name="op" value="save">Save and preview</button>
              <button name="op" value="validate">Validate (creates nothing)</button>
              {canBuild && (
                <button name="op" value="build" className="primary">
                  {built ? 'Build the rest (paused)' : 'Build (paused)'}
                </button>
              )}
              <span className="small muted">Every button saves your changes first. Build checks with Meta again before it creates anything.</span>
            </div>
          )}
        </fieldset>
      </form>

      {demo.length > 0 && (
        <div className="panel">
          <h3>In the demo account</h3>
          <table>
            <tbody>
              {demo
                .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
                .map(o => (
                  <tr key={o.id}><td className="small">{o.kind}</td><td className="small">{o.name}</td><td className="small muted">{o.status}</td><td className="small muted">{o.id}</td></tr>
                ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="panel">
        <h3>Log</h3>
        {launch.log.length ? (
          <table>
            <tbody>
              {[...launch.log].reverse().slice(0, 100).map((l, i) => (
                <tr key={i}>
                  <td className="small muted" style={{ whiteSpace: 'nowrap' }}>{new Date(l.at).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })}</td>
                  <td className="small" style={{ color: l.level === 'error' ? 'var(--err)' : l.level === 'warn' ? 'var(--warn)' : undefined }}>{l.text}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="small muted">Nothing yet. Validate asks Meta to check the launch without creating anything.</p>
        )}
      </div>
    </>
  );
}

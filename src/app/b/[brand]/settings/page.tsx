import { DEFAULT_COLORS } from '@/lib/creative/templates';
import { and, asc, eq, isNull, or } from 'drizzle-orm';
import { db } from '@/db';
import { adAccounts, brandAdAccounts, brandMembers, brands, interestGroups, users, BRAND_ROLES } from '@/db/schema';
import { requireBrand, canEdit } from '@/lib/auth';
import { addInterestGroupAction, addInterestGroupsBulkAction, checkMetaAccessAction, linkAdAccountAction, saveBrandSettingsAction, saveRulesAction, setMemberAction } from '@/app/actions';
import { normalizeRules } from '@/lib/rules/wastage';
import { liveAllowed } from '@/lib/meta';
import { Flash, type SearchParams } from '@/components/ui';
import { isShopifyConfigured } from '@/lib/shopify';

export default async function SettingsPage({ params, searchParams }: { params: Promise<{ brand: string }>; searchParams: SearchParams }) {
  const { brand, role, user } = await requireBrand((await params).brand);
  const isBrandAdmin = role === 'admin';
  const accounts = await db
    .select({ a: adAccounts })
    .from(brandAdAccounts)
    .innerJoin(adAccounts, eq(adAccounts.id, brandAdAccounts.adAccountId))
    .where(eq(brandAdAccounts.brandId, brand.id));
  const sharing = accounts.length
    ? await db
        .select({ accountId: brandAdAccounts.adAccountId, name: brands.name, brandId: brands.id })
        .from(brandAdAccounts)
        .innerJoin(brands, eq(brands.id, brandAdAccounts.brandId))
    : [];
  const members = await db
    .select({ email: users.email, name: users.name, role: brandMembers.role })
    .from(brandMembers)
    .innerJoin(users, eq(users.id, brandMembers.userId))
    .where(eq(brandMembers.brandId, brand.id))
    .orderBy(asc(users.name));
  const groups = await db
    .select()
    .from(interestGroups)
    .where(and(eq(interestGroups.active, true), or(isNull(interestGroups.brandId), eq(interestGroups.brandId, brand.id))))
    .orderBy(asc(interestGroups.source), asc(interestGroups.name));
  const tokenSet = isShopifyConfigured({ shopifyDomain: brand.shopifyDomain || 'x', shopifyTokenEnv: brand.shopifyTokenEnv });
  const webhookUrl = `/api/shopify/webhook/${brand.slug}`;
  const rules = normalizeRules(brand.adRules);

  return (
    <>
      <h1>Settings</h1>
      <Flash searchParams={searchParams} />
      <div className="panel">
        <h3>Brand</h3>
        <p className="small muted">
          Secrets are never typed here. Put each token in the server&apos;s environment or Google Secret Manager and enter only its name, for example SHOPIFY_TOKEN_AKSHAYAVEDA.
        </p>
        <form action={saveBrandSettingsAction}>
          <input type="hidden" name="brand" value={brand.slug} />
          <fieldset disabled={!isBrandAdmin} style={{ border: 0, padding: 0, margin: 0 }}>
            <div className="row">
              <div style={{ flex: 2 }}><label>Name</label><input type="text" name="name" defaultValue={brand.name} /></div>
              <div style={{ flex: 1 }}><label>Code in campaign names</label><input type="text" name="code" defaultValue={brand.code} /></div>
              <div style={{ flex: 2 }}><label>Website</label><input type="text" name="website" defaultValue={brand.website ?? ''} placeholder="https://" /></div>
            </div>
            <div className="row">
              <div style={{ flex: 2 }}><label>Shopify store domain</label><input type="text" name="shopifyDomain" defaultValue={brand.shopifyDomain ?? ''} placeholder="your-store.myshopify.com" /></div>
              <div style={{ flex: 2 }}>
                <label>Shopify credentials name {brand.shopifyTokenEnv && <span>({tokenSet ? 'found on server' : 'not found on server'})</span>}</label>
                <input type="text" name="shopifyTokenEnv" defaultValue={brand.shopifyTokenEnv ?? ''} placeholder="SHOPIFY_TOKEN_AKSHAYAVEDA" />
              </div>
              <div style={{ flex: 2 }}><label>Webhook secret name (optional)</label><input type="text" name="shopifyWebhookSecretEnv" defaultValue={brand.shopifyWebhookSecretEnv ?? ''} placeholder="SHOPIFY_WEBHOOK_SECRET_AKSHAYAVEDA" /></div>
            </div>
            <div className="row">
              <div style={{ flex: 1 }}><label>Facebook Page ID</label><input type="text" name="facebookPageId" defaultValue={brand.facebookPageId ?? ''} /></div>
              <div style={{ flex: 1 }}><label>Instagram account ID</label><input type="text" name="instagramId" defaultValue={brand.instagramId ?? ''} /></div>
              <div style={{ flex: 1 }}><label>Pixel ID</label><input type="text" name="pixelId" defaultValue={brand.pixelId ?? ''} /></div>
            </div>
            <label>Ad languages (comma-separated)</label>
            <input type="text" name="languages" defaultValue={brand.languages.join(', ')} />
            <label>Brand voice (how ads should sound)</label>
            <textarea name="voice" defaultValue={brand.voice ?? ''} />
            <label>Colours for ad images (leave blank for the default green and gold)</label>
            <div className="row">
              {([['primary', 'Main'], ['accent', 'Button'], ['background', 'Background'], ['text', 'Text'], ['onPrimary', 'Text on main colour']] as const).map(([k, label]) => (
                <div key={k} style={{ flex: 1 }}>
                  <label className="small">{label}</label>
                  <input type="text" name={`color_${k}`} defaultValue={(brand.colors as Record<string, string>)[k] ?? ''} placeholder={DEFAULT_COLORS[k]} pattern="#[0-9a-fA-F]{6}" />
                </div>
              ))}
            </div>
            <label>Extra warning words (comma-separated; flagged, never blocked)</label>
            <input type="text" name="warningWords" defaultValue={brand.warningWords.join(', ')} />
            {isBrandAdmin && <p><button className="primary">Save brand</button></p>}
          </fieldset>
        </form>
        <p className="small muted">
          Shopify webhook address for products create, update and delete: <code>{webhookUrl}</code> on this tool&apos;s domain.
        </p>
      </div>

      <div className="two">
        <div className="panel">
          <h3>Meta ad accounts</h3>
          <p className="small muted">
            One account can serve several brands: link the same account here and in the other brand, and give each brand its own Facebook Page and Instagram account above. The dashboard tells brands apart by the Page each ad runs from, then by the brand code at the start of the campaign name. An account is used live only when the server has its token and META_LIVE_ENABLED=1; otherwise launches use the demo account.
          </p>
          <table>
            <tbody>
              {accounts.map(({ a }) => (
                <tr key={a.id}>
                  <td className="small">{a.name}</td>
                  <td className="small muted">act_{a.metaAccountId}</td>
                  <td className="small muted">
                    {a.tokenEnv ?? 'no token name'} · {liveAllowed(a) ? 'live: reads numbers and builds paused campaigns' : a.tokenEnv && process.env[a.tokenEnv] ? 'token found: reads numbers; launches stay demo until live is on' : 'no token yet: demo'}
                    {a.purchaseAction ? ` · purchases: ${a.purchaseAction}` : ''}
                    {sharing.filter(x => x.accountId === a.id && x.brandId !== brand.id).length > 0 && <div>Also used by {sharing.filter(x => x.accountId === a.id && x.brandId !== brand.id).map(x => x.name).join(', ')}</div>}
                  </td>
                  <td>
                    {isBrandAdmin && (
                      <form action={checkMetaAccessAction}>
                        <input type="hidden" name="brand" value={brand.slug} />
                        <input type="hidden" name="account" value={a.id} />
                        <button className="small">Check Meta access</button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
              {!accounts.length && <tr><td className="small muted">None linked.</td></tr>}
            </tbody>
          </table>
          {isBrandAdmin && (
            <form action={linkAdAccountAction}>
              <input type="hidden" name="brand" value={brand.slug} />
              <div className="row">
                <div style={{ flex: 1 }}><label>Ad account ID</label><input type="text" name="metaAccountId" placeholder="act_123..." required /></div>
                <div style={{ flex: 1 }}><label>Name</label><input type="text" name="name" /></div>
                <div style={{ flex: 1 }}><label>Token name</label><input type="text" name="tokenEnv" placeholder="META_TOKEN_MAIN" /></div>
              </div>
              <label>Purchase column (optional): Meta action type counted as a purchase, e.g. a custom conversion</label>
              <input type="text" name="purchaseAction" placeholder="offsite_conversion.custom.123456789" />
              <p><button>Link account</button></p>
            </form>
          )}
        </div>
        <div className="panel">
          <h3>Who can use {brand.name}</h3>
          <table>
            <tbody>
              {members.map(m => (
                <tr key={m.email}><td className="small">{m.name}</td><td className="small muted">{m.email}</td><td className="small">{m.role}</td></tr>
              ))}
              {!members.length && <tr><td className="small muted">Only admins so far.</td></tr>}
            </tbody>
          </table>
          {user.isAdmin && (
            <form action={setMemberAction}>
              <input type="hidden" name="brand" value={brand.slug} />
              <div className="row">
                <div style={{ flex: 2 }}><label>Email</label><input type="email" name="email" required /></div>
                <div style={{ flex: 1 }}>
                  <label>Role</label>
                  <select name="role" defaultValue="editor">
                    {BRAND_ROLES.map(r => <option key={r} value={r}>{r}</option>)}
                    <option value="remove">remove access</option>
                  </select>
                </div>
              </div>
              <p className="small muted">Viewer reads. Editor uploads and writes. Reviewer also approves. Admin also changes settings.</p>
              <p><button>Save access</button></p>
            </form>
          )}
        </div>
      </div>

      <div className="panel">
        <h3>Dashboard rules</h3>
        <p className="small muted">Used for the Band / Zinda flags and budget hints. They only suggest; nothing is paused or raised by itself.</p>
        <form action={saveRulesAction}>
          <input type="hidden" name="brand" value={brand.slug} />
          <fieldset disabled={!isBrandAdmin} style={{ border: 0, padding: 0, margin: 0 }}>
            <div className="row">
              <div style={{ flex: 1 }}><label>Judge after spend (₹)</label><input type="number" name="spendThreshold" defaultValue={rules.spendThreshold} min={0} /></div>
              <div style={{ flex: 1 }}><label>Band: CTR under (%)</label><input type="number" step="0.01" name="ctrBadBelow" defaultValue={rules.ctrBadBelow} min={0} /></div>
              <div style={{ flex: 1 }}><label>Zinda: CTR at least (%)</label><input type="number" step="0.01" name="ctrGoodAtLeast" defaultValue={rules.ctrGoodAtLeast} min={0} /></div>
              <div style={{ flex: 1 }}><label>Zinda: purchases at least</label><input type="number" name="zindaMinPurchases" defaultValue={rules.zindaMinPurchases} min={0} /></div>
            </div>
            <div className="row">
              <div style={{ flex: 1 }}><label>Scale: cost/purchase from (₹)</label><input type="number" name="cppMin" defaultValue={rules.scale.cppMin} min={0} /></div>
              <div style={{ flex: 1 }}><label>to (₹)</label><input type="number" name="cppMax" defaultValue={rules.scale.cppMax} min={0} /></div>
              <div style={{ flex: 1 }}><label>Today&apos;s budget spent from (%)</label><input type="number" name="spentPctMin" defaultValue={rules.scale.spentPctMin} min={0} /></div>
              <div style={{ flex: 1 }}><label>to (%)</label><input type="number" name="spentPctMax" defaultValue={rules.scale.spentPctMax} min={0} /></div>
              <div style={{ flex: 1 }}><label>Purchases at least</label><input type="number" name="minPurchases" defaultValue={rules.scale.minPurchases} min={0} /></div>
              <div style={{ flex: 1 }}><label>Raise by (%)</label><input type="number" name="pct" defaultValue={rules.scale.pct} min={0} /></div>
            </div>
            {isBrandAdmin && <p><button>Save rules</button></p>}
          </fieldset>
        </form>
      </div>

      <div className="panel">
        <h3>Interest groups ({groups.length})</h3>
        <p className="small muted">
          The 36 groups from meta-unified-studio are the starting point for every brand. Add {brand.name}&apos;s own groups as tests find better ones.
        </p>
        <table>
          <thead><tr><th>Name</th><th>Interests</th><th>From</th></tr></thead>
          <tbody>
            {groups.map(g => (
              <tr key={g.id}>
                <td className="small">{g.name}</td>
                <td className="small">{g.keywords.join(', ') || <span className="muted">Broad, no interests</span>}</td>
                <td className="small muted">{g.brandId ? brand.name : 'Shared (old tool)'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {canEdit(role) && (
          <form action={addInterestGroupAction} style={{ marginTop: 12 }}>
            <input type="hidden" name="brand" value={brand.slug} />
            <div className="row">
              <div style={{ flex: 1 }}><label>New group name</label><input type="text" name="name" required /></div>
              <div style={{ flex: 3 }}><label>Interests (comma-separated)</label><input type="text" name="keywords" /></div>
            </div>
            <label>Notes</label>
            <input type="text" name="notes" />
            <p><button>Add group</button></p>
          </form>
        )}
        {canEdit(role) && (
          <form action={addInterestGroupsBulkAction} style={{ marginTop: 12 }}>
            <input type="hidden" name="brand" value={brand.slug} />
            <label>Add many at once: one group per line, as Name: interest, interest</label>
            <textarea name="bulk" rows={6} placeholder={'Fitness: Physical fitness, Gym, Bodybuilding\nHealthy cooking: Healthy diet, Whole grains, Recipes'} />
            <p className="small muted">A name that already exists for {brand.name} gets its interests replaced. Validate in a launch shows which Meta interest each word matched.</p>
            <p><button>Add groups</button></p>
          </form>
        )}
      </div>
    </>
  );
}

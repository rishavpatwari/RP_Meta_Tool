import { and, asc, eq, isNull, or } from 'drizzle-orm';
import { db } from '@/db';
import { adAccounts, brandAdAccounts, brandMembers, interestGroups, users, BRAND_ROLES } from '@/db/schema';
import { requireBrand, canEdit } from '@/lib/auth';
import { addInterestGroupAction, linkAdAccountAction, saveBrandSettingsAction, setMemberAction } from '@/app/actions';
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
          <p className="small muted">Linked for Phase 2. This tool sends nothing to Meta yet. One account can serve several brands.</p>
          <table>
            <tbody>
              {accounts.map(({ a }) => (
                <tr key={a.id}>
                  <td className="small">{a.name}</td>
                  <td className="small muted">act_{a.metaAccountId}</td>
                  <td className="small muted">{a.tokenEnv ?? 'no token name'}</td>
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
      </div>
    </>
  );
}

import Link from 'next/link';
import { notFound } from 'next/navigation';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { assets, copyVariants, products, LICENCE_TYPES } from '@/db/schema';
import { canEdit, requireBrand } from '@/lib/auth';
import { htmlToText } from '@/lib/shopify';
import { importShopifyImagesAction, saveProductAdFieldsAction } from '@/app/actions';
import { Flash, StatusBadge, money, type SearchParams } from '@/components/ui';

export default async function ProductPage({ params, searchParams }: { params: Promise<{ brand: string; id: string }>; searchParams: SearchParams }) {
  const { brand: slug, id } = await params;
  const { brand, role } = await requireBrand(slug);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [p] = await db.select().from(products).where(and(eq(products.id, id), eq(products.brandId, brand.id))).limit(1);
  if (!p) notFound();
  const pAssets = await db.select().from(assets).where(eq(assets.productId, p.id)).orderBy(desc(assets.createdAt)).limit(60);
  const pCopy = await db.select().from(copyVariants).where(eq(copyVariants.productId, p.id)).orderBy(desc(copyVariants.createdAt)).limit(30);
  const editable = canEdit(role);

  return (
    <>
      <p className="small"><Link href={`/b/${brand.slug}/products`}>Products</Link> /</p>
      <h1>{p.title}</h1>
      <p className="muted small">
        {money(p.priceMin, p.currency)}
        {p.compareAtMax && <> (was <s>{money(p.compareAtMax, p.currency)}</s>)</>} · Shopify {p.shopifyStatus.toLowerCase()}
        {p.onlineUrl && <> · <a href={p.onlineUrl} target="_blank" rel="noreferrer">View on store</a></>}
        {p.removedAt && <span style={{ color: 'var(--err)' }}> · No longer in Shopify</span>}
      </p>
      <Flash searchParams={searchParams} />
      <div className="two">
        <div className="panel">
          <h3>Ad details</h3>
          <p className="small muted">Kept by this tool. Shopify syncs never change these.</p>
          <form action={saveProductAdFieldsAction}>
            <input type="hidden" name="brand" value={brand.slug} />
            <input type="hidden" name="id" value={p.id} />
            <label>
              <input type="checkbox" name="advertise" defaultChecked={p.advertise} disabled={!editable} /> Advertise this product
            </label>
            <div className="row">
              <div style={{ flex: 1 }}>
                <label htmlFor="adCode">Code in campaign names</label>
                <input id="adCode" name="adCode" type="text" defaultValue={p.adCode ?? ''} placeholder="e.g. DBK" disabled={!editable} />
              </div>
              <div style={{ flex: 1 }}>
                <label htmlFor="priority">Priority (0 to 100)</label>
                <input id="priority" name="priority" type="number" min={0} max={100} defaultValue={p.priority} disabled={!editable} />
              </div>
              <div style={{ flex: 1 }}>
                <label htmlFor="licenceType">Licence</label>
                <select id="licenceType" name="licenceType" defaultValue={p.licenceType ?? ''} disabled={!editable}>
                  <option value="">Not set</option>
                  {LICENCE_TYPES.map(l => <option key={l} value={l}>{l}</option>)}
                </select>
              </div>
            </div>
            <label htmlFor="claimsToTest">Claims to test (one per line)</label>
            <textarea id="claimsToTest" name="claimsToTest" defaultValue={p.claimsToTest.join('\n')} disabled={!editable} />
            <label htmlFor="heroIngredients">Hero ingredients (one per line or comma-separated)</label>
            <textarea id="heroIngredients" name="heroIngredients" defaultValue={p.heroIngredients.join('\n')} disabled={!editable} style={{ minHeight: 60 }} />
            <label htmlFor="audienceNotes">Audience notes</label>
            <textarea id="audienceNotes" name="audienceNotes" defaultValue={p.audienceNotes ?? ''} disabled={!editable} />
            {editable && <p><button className="primary">Save</button></p>}
          </form>
        </div>
        <div className="panel">
          <h3>From Shopify</h3>
          <div className="row">
            {p.images.slice(0, 8).map(img => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={img.id} src={`${img.url}${img.url.includes('?') ? '&' : '?'}width=200`} alt={img.altText ?? ''} width={88} height={88} style={{ objectFit: 'cover', borderRadius: 6 }} />
            ))}
          </div>
          {editable && p.images.length > 0 && (
            <form action={importShopifyImagesAction} style={{ marginTop: 8 }}>
              <input type="hidden" name="brand" value={brand.slug} />
              <input type="hidden" name="id" value={p.id} />
              <button>Copy {p.images.length} Shopify photo(s) into the asset library</button>
            </form>
          )}
          <p className="small" style={{ whiteSpace: 'pre-wrap' }}>{htmlToText(p.descriptionHtml).slice(0, 1500)}</p>
          {p.tags.length > 0 && <p className="small muted">Tags: {p.tags.join(', ')}</p>}
          {p.variants.length > 1 && (
            <table>
              <tbody>
                {p.variants.map(v => (
                  <tr key={v.id}>
                    <td className="small">{v.title}</td>
                    <td className="small">{money(v.price, p.currency)}</td>
                    <td className="small muted">{v.available ? 'in stock' : 'out of stock'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
      <h2>Assets for this product ({pAssets.length})</h2>
      <div className="grid">
        {pAssets.map(a => (
          <div key={a.id} className="card">
            <div className="thumb">
              {a.kind === 'image' ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={`/api/files/${a.storageKey}`} alt={a.title} loading="lazy" />
              ) : (
                <video src={`/api/files/${a.storageKey}`} preload="metadata" muted />
              )}
            </div>
            <div className="body">
              <div>{a.title}</div>
              <div className="row"><StatusBadge status={a.status} /><span className="muted">{a.aspect} · {a.source}</span></div>
            </div>
          </div>
        ))}
      </div>
      {!pAssets.length && <p className="small muted">None yet. Copy the Shopify photos above, or upload on the Assets tab.</p>}
      <h2>Copy for this product ({pCopy.length})</h2>
      {pCopy.map(c => (
        <div key={c.id} className="panel">
          <div className="row"><StatusBadge status={c.status} /><span className="small muted">{c.language}{c.angle ? ` · ${c.angle}` : ''} · v{c.version}</span></div>
          <div className="copytext">{c.primaryText}</div>
          <div className="small"><b>{c.headline}</b> {c.description}</div>
        </div>
      ))}
      {!pCopy.length && <p className="small muted">None yet. Write some on the Copy tab.</p>}
    </>
  );
}

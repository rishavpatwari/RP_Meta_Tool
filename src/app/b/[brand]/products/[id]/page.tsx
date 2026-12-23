import Link from 'next/link';
import { notFound } from 'next/navigation';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { assets, copyVariants, creativeInbox, products, LICENCE_TYPES } from '@/db/schema';
import { StudioInbox } from '@/components/inbox';
import { canEdit, requireBrand } from '@/lib/auth';
import { htmlToText } from '@/lib/shopify';
import { generateCopyAction, generateImagesAction, importShopifyImagesAction, saveProductAdFieldsAction, suggestFieldsAction } from '@/app/actions';
import { SubmitButton } from '@/components/submit';
import { ANGLES, CTAS } from '@/lib/constants';
import { aiConfigured, MAX_DRAFTS_PER_REQUEST, writerLabel } from '@/lib/ai/copywriter';
import { LAYOUTS, LAYOUT_KEYS, SIZES, SIZE_KEYS } from '@/lib/creative/templates';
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
  const inbox = await db
    .select()
    .from(creativeInbox)
    .where(and(eq(creativeInbox.productId, p.id), eq(creativeInbox.status, 'new')))
    .orderBy(desc(creativeInbox.createdAt))
    .limit(200);
  const ai = aiConfigured();
  const languages = brand.languages.length ? brand.languages : ['English'];
  const photoAssets = pAssets.filter(a => a.kind === 'image' && a.source !== 'template').slice(0, 12);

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
          {editable && (
            <form action={suggestFieldsAction}>
              <input type="hidden" name="brand" value={brand.slug} />
              <input type="hidden" name="id" value={p.id} />
              <SubmitButton working="Reading the description…">Fill empty fields from the Shopify description</SubmitButton>
              <span className="small muted"> Only empty fields are filled; check them before saving.</span>
            </form>
          )}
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

      {editable && (
        <div className="two">
          <div className="panel">
            <h3>Write ad copy with AI</h3>
            <p className="small muted">
              {ai ? `${writerLabel()} writes drafts from the product details above.` : 'Demo mode: sample wording until Gemini is turned on in the deploy settings.'} Every draft goes to Review; nothing goes to Meta.
            </p>
            <form action={generateCopyAction}>
              <input type="hidden" name="brand" value={brand.slug} />
              <input type="hidden" name="id" value={p.id} />
              <label>Languages</label>
              <div className="row">
                {languages.map((l, i) => (
                  <label key={l} className="small"><input type="checkbox" name="languages" value={l} defaultChecked={i < 2} /> {l}</label>
                ))}
              </div>
              <label>Angles</label>
              <div className="row">
                {ANGLES.map((a, i) => (
                  <label key={a} className="small"><input type="checkbox" name="angles" value={a} defaultChecked={i < 2} /> {a}</label>
                ))}
              </div>
              <div className="row">
                <div style={{ flex: 1 }}>
                  <label htmlFor="perAngle">Drafts per language and angle</label>
                  <select id="perAngle" name="perAngle" defaultValue="2">
                    <option value="1">1</option>
                    <option value="2">2</option>
                    <option value="3">3</option>
                  </select>
                </div>
                <div style={{ flex: 2 }}>
                  <label htmlFor="offer">Current offer (optional)</label>
                  <input id="offer" name="offer" type="text" placeholder="e.g. Flat 30% off, free delivery" />
                </div>
              </div>
              <label htmlFor="notes">Notes for the writer (optional)</label>
              <textarea id="notes" name="notes" placeholder="e.g. Aim at people over 40 who take a morning walk" style={{ minHeight: 50 }} />
              <p className="small muted">At most {MAX_DRAFTS_PER_REQUEST} drafts at once (languages × angles × drafts).</p>
              <SubmitButton className="primary" working="Writing…">Write drafts</SubmitButton>
            </form>
          </div>
          <div className="panel">
            <h3>Make ad images</h3>
            <p className="small muted">Uses the product photo, brand colours from Settings, the price from Shopify, and the newest headline for the language unless you type one.</p>
            <form action={generateImagesAction}>
              <input type="hidden" name="brand" value={brand.slug} />
              <input type="hidden" name="id" value={p.id} />
              <label htmlFor="photo">Photo</label>
              <select id="photo" name="photo" defaultValue="">
                <option value="">First Shopify photo</option>
                {p.images.slice(0, 12).map((img, i) => <option key={img.id} value={`shopify:${img.id}`}>Shopify photo {i + 1}{img.altText ? `: ${img.altText.slice(0, 40)}` : ''}</option>)}
                {photoAssets.map(a => <option key={a.id} value={`asset:${a.id}`}>Library: {a.title.slice(0, 50)}</option>)}
              </select>
              <label>Layouts</label>
              <div className="row">
                {LAYOUT_KEYS.map((l, i) => (
                  <label key={l} className="small"><input type="checkbox" name="layouts" value={l} defaultChecked={i === 0} /> {LAYOUTS[l]}</label>
                ))}
              </div>
              <label>Sizes</label>
              <div className="row">
                {SIZE_KEYS.map(sz => (
                  <label key={sz} className="small"><input type="checkbox" name="sizes" value={sz} defaultChecked={sz !== '1:1'} /> {SIZES[sz].label}</label>
                ))}
              </div>
              <div className="row">
                <div style={{ flex: 1 }}>
                  <label htmlFor="language">Language</label>
                  <select id="language" name="language" defaultValue={languages[0]}>
                    {languages.map(l => <option key={l} value={l}>{l}</option>)}
                  </select>
                </div>
                <div style={{ flex: 1 }}>
                  <label htmlFor="cta">Button</label>
                  <select id="cta" name="cta" defaultValue="ORDER_NOW">
                    {CTAS.map(c => <option key={c} value={c}>{c.replace('_', ' ').toLowerCase()}</option>)}
                  </select>
                </div>
                <div style={{ flex: 1 }}>
                  <label htmlFor="angle">Angle tag</label>
                  <select id="angle" name="angle" defaultValue="">
                    <option value="">None</option>
                    {ANGLES.map(a => <option key={a} value={a}>{a}</option>)}
                  </select>
                </div>
              </div>
              <label htmlFor="headline">Headline on the image (optional)</label>
              <input id="headline" name="headline" type="text" maxLength={120} />
              <label htmlFor="subline">Line under it (optional)</label>
              <input id="subline" name="subline" type="text" maxLength={120} />
              <label htmlFor="imgOffer">Big offer text, for the offer layout (optional)</label>
              <input id="imgOffer" name="offer" type="text" maxLength={60} placeholder="e.g. Flat 30% off today" />
              <label htmlFor="benefits">Three points, for the benefits layout (one per line; blank uses the claims to test)</label>
              <textarea id="benefits" name="benefits" style={{ minHeight: 60 }} />
              <p><SubmitButton className="primary" working="Drawing…">Make images</SubmitButton></p>
            </form>
          </div>
        </div>
      )}
      <h2>New from Creative Studio ({inbox.length})</h2>
      {inbox.length ? (
        <StudioInbox slug={brand.slug} items={inbox} backTo={`/b/${brand.slug}/products/${p.id}`} editable={editable} />
      ) : (
        <p className="small muted">Nothing new. Images that Ad Creative Studio sends for this product appear here, grouped by route.</p>
      )}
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
              <div className="row"><StatusBadge status={a.status} /><span className="muted">{a.aspect} · {a.source}{a.route ? ` · ${a.route}` : ''}</span></div>
            </div>
          </div>
        ))}
      </div>
      {!pAssets.length && <p className="small muted">None yet. Copy the Shopify photos above, or upload on the Assets tab.</p>}
      <h2>Copy for this product ({pCopy.length})</h2>
      {pCopy.map(c => (
        <div key={c.id} className="panel">
          <div className="row"><StatusBadge status={c.status} /><span className="small muted">{c.language}{c.angle ? ` · ${c.angle}` : ''} · v{c.version} · {c.source === 'ai' ? 'written by AI' : c.source === 'ai-demo' ? 'demo sample' : c.source}</span></div>
          <div className="copytext">{c.primaryText}</div>
          <div className="small"><b>{c.headline}</b> {c.description}</div>
          {c.backTranslation && <div className="small muted">English: {c.backTranslation}</div>}
        </div>
      ))}
      {!pCopy.length && <p className="small muted">None yet. Write some on the Copy tab.</p>}
    </>
  );
}

import { canTransition } from '@/lib/status';
import { and, asc, desc, eq, isNull, type SQL } from 'drizzle-orm';
import { db } from '@/db';
import { assets, products, ITEM_STATUSES, ASPECTS } from '@/db/schema';
import { canEdit, requireBrand } from '@/lib/auth';
import { STATUS_LABEL } from '@/lib/status';
import { ANGLES } from '@/lib/constants';
import { importDriveAction, updateAssetTagsAction, uploadAssetsAction } from '@/app/actions';
import { Flash, StatusBadge, StatusButtons, type SearchParams } from '@/components/ui';

function pick(v: string | string[] | undefined) {
  return typeof v === 'string' ? v : '';
}

export default async function AssetsPage({ params, searchParams }: { params: Promise<{ brand: string }>; searchParams: SearchParams }) {
  const { brand, role } = await requireBrand((await params).brand);
  const sp = await searchParams;
  const f = { status: pick(sp.status), product: pick(sp.product), aspect: pick(sp.aspect), language: pick(sp.language), source: pick(sp.source) };
  const where: SQL[] = [eq(assets.brandId, brand.id)];
  if ((ITEM_STATUSES as readonly string[]).includes(f.status)) where.push(eq(assets.status, f.status as (typeof ITEM_STATUSES)[number]));
  if (f.product === 'none') where.push(isNull(assets.productId));
  else if (/^[0-9a-f-]{36}$/i.test(f.product)) where.push(eq(assets.productId, f.product));
  if (f.aspect) where.push(eq(assets.aspect, f.aspect));
  if (f.language) where.push(eq(assets.language, f.language));
  if (f.source) where.push(eq(assets.source, f.source));
  const rows = await db.select().from(assets).where(and(...where)).orderBy(desc(assets.createdAt)).limit(200);
  const productList = await db
    .select({ id: products.id, title: products.title })
    .from(products)
    .where(and(eq(products.brandId, brand.id), isNull(products.removedAt)))
    .orderBy(desc(products.advertise), asc(products.title));
  const productName = new Map(productList.map(p => [p.id, p.title]));
  const editable = canEdit(role);
  const canApprove = canTransition('in_review', 'approved', role);
  const returnTo = `/b/${brand.slug}/assets`;
  const languages = brand.languages.length ? brand.languages : ['English', 'Hindi'];

  return (
    <>
      <h1>Assets</h1>
      <p className="muted small">Every image and video for {brand.name}. Each file is stored once; new uploads start as drafts.</p>
      <Flash searchParams={searchParams} />
      {editable && (
        <div className="two">
          <div className="panel">
            <h3>Upload</h3>
            <form action={uploadAssetsAction}>
              <input type="hidden" name="brand" value={brand.slug} />
              <input type="file" name="files" multiple accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm" required />
              <div className="row">
                <div style={{ flex: 1 }}>
                  <label>Product</label>
                  <select name="productId">
                    <option value="">Not linked</option>
                    {productList.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
                  </select>
                </div>
                <div style={{ flex: 1 }}>
                  <label>Language</label>
                  <select name="language">
                    <option value="">None</option>
                    {languages.map(l => <option key={l} value={l}>{l}</option>)}
                  </select>
                </div>
              </div>
              <div className="row">
                <div style={{ flex: 1 }}>
                  <label>Angle</label>
                  <select name="angle">
                    <option value="">None</option>
                    {ANGLES.map(a => <option key={a} value={a}>{a}</option>)}
                  </select>
                </div>
                <div style={{ flex: 1 }}>
                  <label>Source</label>
                  <select name="source" defaultValue="upload">
                    <option value="upload">Upload</option>
                    <option value="designer">Designer</option>
                    <option value="ugc">Creator / customer</option>
                    <option value="ai">AI</option>
                  </select>
                </div>
              </div>
              <div className="row">
                <div style={{ flex: 2 }}>
                  <label>Ad set group (optional)</label>
                  <input type="text" name="group" placeholder="e.g. Atta 30 set" maxLength={80} />
                </div>
                <div style={{ flex: 1 }}>
                  <label>Split into groups of</label>
                  <input type="number" name="groupSize" min={1} max={50} placeholder="4" />
                </div>
              </div>
              <p className="small muted" style={{ margin: '4px 0' }}>
                Files are sorted by name. With a group of 4, the first 4 become &ldquo;Atta 30 set 01&rdquo;, the next 4 &ldquo;… 02&rdquo; and so on. In a launch, &ldquo;One ad set per group&rdquo; then makes one ad set from each group.
              </p>
              {canApprove && (
                <label className="inline small" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input type="checkbox" name="approve" value="1" style={{ width: 'auto' }} /> Approve them straight away (you have the right to approve)
                </label>
              )}
              <p><button className="primary">Upload</button></p>
            </form>
          </div>
          <div className="panel">
            <h3>Import from Google Drive</h3>
            <p className="small muted">
              Paste a folder shared as &ldquo;anyone with the link&rdquo;. Language subfolders become language tags, like the old tool&apos;s layout. Up to 300 files per run.
            </p>
            <form action={importDriveAction}>
              <input type="hidden" name="brand" value={brand.slug} />
              <input type="url" name="folder" placeholder="https://drive.google.com/drive/folders/..." required />
              <label>Product</label>
              <select name="productId">
                <option value="">Not linked</option>
                {productList.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
              </select>
              <p><button>Import</button></p>
            </form>
          </div>
        </div>
      )}
      <form className="row" style={{ margin: '12px 0' }}>
        <select name="status" defaultValue={f.status} style={{ maxWidth: 160 }}>
          <option value="">Any status</option>
          {ITEM_STATUSES.map(s => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
        </select>
        <select name="product" defaultValue={f.product} style={{ maxWidth: 240 }}>
          <option value="">Any product</option>
          <option value="none">Not linked</option>
          {productList.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
        </select>
        <select name="aspect" defaultValue={f.aspect} style={{ maxWidth: 140 }}>
          <option value="">Any size</option>
          {ASPECTS.map(a => <option key={a} value={a}>{a}</option>)}
        </select>
        <select name="language" defaultValue={f.language} style={{ maxWidth: 160 }}>
          <option value="">Any language</option>
          {languages.map(l => <option key={l} value={l}>{l}</option>)}
        </select>
        <select name="source" defaultValue={f.source} style={{ maxWidth: 160 }}>
          <option value="">Any source</option>
          {['shopify', 'upload', 'drive', 'designer', 'ugc', 'ai'].map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <button>Filter</button>
        <span className="small muted">{rows.length} shown</span>
      </form>
      <div className="grid">
        {rows.map(a => (
          <div key={a.id} className="card">
            <div className="thumb">
              {a.kind === 'image' ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={`/api/files/${a.storageKey}`} alt={a.title} loading="lazy" />
              ) : (
                <video src={`/api/files/${a.storageKey}`} preload="metadata" controls muted />
              )}
            </div>
            <div className="body">
              <div><b>{a.title}</b></div>
              <div className="row">
                <StatusBadge status={a.status} />
                <span className="muted">{a.aspect}{a.width ? ` · ${a.width}×${a.height}` : ''} · {a.source}{a.version > 1 ? ` · v${a.version}` : ''}</span>
              </div>
              <div className="muted">
                {a.productId ? productName.get(a.productId) ?? 'Product' : 'No product'}
                {a.language ? ` · ${a.language}` : ''}
                {a.angle ? ` · ${a.angle}` : ''}
              </div>
              {editable && (
                <details>
                  <summary>Edit tags</summary>
                  <form action={updateAssetTagsAction}>
                    <input type="hidden" name="brand" value={brand.slug} />
                    <input type="hidden" name="id" value={a.id} />
                    <input type="hidden" name="returnTo" value={returnTo} />
                    <label>Title</label>
                    <input type="text" name="title" defaultValue={a.title} />
                    <label>Product</label>
                    <select name="productId" defaultValue={a.productId ?? ''}>
                      <option value="">Not linked</option>
                      {productList.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
                    </select>
                    <label>Language</label>
                    <select name="language" defaultValue={a.language ?? ''}>
                      <option value="">None</option>
                      {Array.from(new Set([...languages, ...(a.language ? [a.language] : [])])).map(l => <option key={l} value={l}>{l}</option>)}
                    </select>
                    <label>Angle</label>
                    <select name="angle" defaultValue={a.angle ?? ''}>
                      <option value="">None</option>
                      {Array.from(new Set([...ANGLES, ...(a.angle ? [a.angle] : [])])).map(x => <option key={x} value={x}>{x}</option>)}
                    </select>
                    <label>Notes</label>
                    <input type="text" name="notes" defaultValue={a.notes ?? ''} />
                    <p><button>Save tags</button></p>
                  </form>
                </details>
              )}
              <StatusButtons brandSlug={brand.slug} role={role} itemType="asset" id={a.id} status={a.status} returnTo={returnTo} />
            </div>
          </div>
        ))}
      </div>
      {!rows.length && <p className="muted small">No assets match.</p>}
    </>
  );
}

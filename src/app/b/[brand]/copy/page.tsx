import { and, asc, desc, eq, isNull, type SQL } from 'drizzle-orm';
import { db } from '@/db';
import { copyVariants, products, ITEM_STATUSES } from '@/db/schema';
import { canEdit, requireBrand } from '@/lib/auth';
import { STATUS_LABEL } from '@/lib/status';
import { ANGLES, CTAS } from '@/lib/constants';
import { lengthNotes } from '@/lib/warnings';
import { copyWarnings } from '@/lib/services/review';
import { saveCopyAction } from '@/app/actions';
import { Flash, StatusBadge, StatusButtons, type SearchParams } from '@/components/ui';

const UUID = /^[0-9a-f-]{36}$/i;
function pick(v: string | string[] | undefined) {
  return typeof v === 'string' ? v : '';
}

type CopyRow = typeof copyVariants.$inferSelect;

function CopyForm(props: {
  brandSlug: string;
  productList: Array<{ id: string; title: string }>;
  languages: string[];
  c?: CopyRow;
}) {
  const c = props.c;
  return (
    <form action={saveCopyAction}>
      <input type="hidden" name="brand" value={props.brandSlug} />
      {c && <input type="hidden" name="id" value={c.id} />}
      <div className="row">
        <div style={{ flex: 2 }}>
          <label>Product</label>
          <select name="productId" defaultValue={c?.productId ?? ''}>
            <option value="">Not linked</option>
            {props.productList.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
          </select>
        </div>
        <div style={{ flex: 1 }}>
          <label>Language</label>
          <select name="language" defaultValue={c?.language ?? props.languages[0]}>
            {Array.from(new Set([...props.languages, ...(c ? [c.language] : [])])).map(l => <option key={l} value={l}>{l}</option>)}
          </select>
        </div>
        <div style={{ flex: 1 }}>
          <label>Angle</label>
          <select name="angle" defaultValue={c?.angle ?? ''}>
            <option value="">None</option>
            {Array.from(new Set([...ANGLES, ...(c?.angle ? [c.angle] : [])])).map(a => <option key={a} value={a}>{a}</option>)}
          </select>
        </div>
      </div>
      <label>Primary text (about 125 characters show before &ldquo;See more&rdquo;)</label>
      <textarea name="primaryText" required defaultValue={c?.primaryText ?? ''} />
      <div className="row">
        <div style={{ flex: 2 }}>
          <label>Headline</label>
          <input type="text" name="headline" defaultValue={c?.headline ?? ''} />
        </div>
        <div style={{ flex: 2 }}>
          <label>Description</label>
          <input type="text" name="description" defaultValue={c?.description ?? ''} />
        </div>
        <div style={{ flex: 1 }}>
          <label>Button</label>
          <select name="cta" defaultValue={c?.cta ?? 'ORDER_NOW'}>
            {CTAS.map(x => <option key={x} value={x}>{x.replace(/_/g, ' ').toLowerCase()}</option>)}
          </select>
        </div>
      </div>
      <label>English back-translation (for reviewers, if not in English)</label>
      <textarea name="backTranslation" defaultValue={c?.backTranslation ?? ''} style={{ minHeight: 50 }} />
      <label>Claims this copy makes (one per line)</label>
      <textarea name="claims" defaultValue={c?.claims.join('\n') ?? ''} style={{ minHeight: 50 }} />
      <p>
        <button className="primary">{c && c.status !== 'draft' ? 'Save as new version' : 'Save draft'}</button>
      </p>
    </form>
  );
}

export default async function CopyPage({ params, searchParams }: { params: Promise<{ brand: string }>; searchParams: SearchParams }) {
  const { brand, role } = await requireBrand((await params).brand);
  const sp = await searchParams;
  const f = { status: pick(sp.status), product: pick(sp.product), language: pick(sp.language) };
  const where: SQL[] = [eq(copyVariants.brandId, brand.id)];
  if ((ITEM_STATUSES as readonly string[]).includes(f.status)) where.push(eq(copyVariants.status, f.status as (typeof ITEM_STATUSES)[number]));
  if (UUID.test(f.product)) where.push(eq(copyVariants.productId, f.product));
  if (f.language) where.push(eq(copyVariants.language, f.language));
  const rows = await db.select().from(copyVariants).where(and(...where)).orderBy(desc(copyVariants.updatedAt)).limit(200);
  const productList = await db
    .select({ id: products.id, title: products.title })
    .from(products)
    .where(and(eq(products.brandId, brand.id), isNull(products.removedAt)))
    .orderBy(desc(products.advertise), asc(products.title));
  const productName = new Map(productList.map(p => [p.id, p.title]));
  const editable = canEdit(role);
  const languages = brand.languages.length ? brand.languages : ['English', 'Hindi'];
  const returnTo = `/b/${brand.slug}/copy`;

  return (
    <>
      <h1>Copy</h1>
      <p className="muted small">
        Ad text per product, angle and language. Words Meta often rejects are flagged as a warning only; the reviewer decides.
      </p>
      <Flash searchParams={searchParams} />
      {editable && (
        <details className="panel" open={rows.length === 0}>
          <summary>Write new copy</summary>
          <CopyForm brandSlug={brand.slug} productList={productList} languages={languages} />
        </details>
      )}
      <form className="row" style={{ margin: '12px 0' }}>
        <select name="status" defaultValue={f.status} style={{ maxWidth: 160 }}>
          <option value="">Any status</option>
          {ITEM_STATUSES.map(s => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
        </select>
        <select name="product" defaultValue={f.product} style={{ maxWidth: 240 }}>
          <option value="">Any product</option>
          {productList.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
        </select>
        <select name="language" defaultValue={f.language} style={{ maxWidth: 160 }}>
          <option value="">Any language</option>
          {languages.map(l => <option key={l} value={l}>{l}</option>)}
        </select>
        <button>Filter</button>
      </form>
      {rows.map(c => {
        const warnings = copyWarnings(brand, c);
        const notes = lengthNotes(c);
        return (
          <div key={c.id} className="panel">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div className="row">
                <StatusBadge status={c.status} />
                <span className="small muted">
                  {c.productId ? productName.get(c.productId) ?? 'Product' : 'No product'} · {c.language}
                  {c.angle ? ` · ${c.angle}` : ''} · v{c.version} · {c.source}
                </span>
              </div>
              <StatusButtons brandSlug={brand.slug} role={role} itemType="copy" id={c.id} status={c.status} returnTo={returnTo} />
            </div>
            <div className="copytext" style={{ marginTop: 8 }}>{c.primaryText}</div>
            <div className="small" style={{ marginTop: 6 }}>
              <b>{c.headline}</b> {c.description} <span className="muted">· {c.cta.replace(/_/g, ' ').toLowerCase()}</span>
            </div>
            {c.backTranslation && <div className="small muted" style={{ marginTop: 6 }}>English: {c.backTranslation}</div>}
            {c.claims.length > 0 && <div className="small muted">Claims: {c.claims.join(' · ')}</div>}
            {warnings.map(w => <div key={w.term} className="warn">Warning: {w.term}. {w.reason}.</div>)}
            {notes.map(n => <div key={n} className="small muted">{n}</div>)}
            {editable && (
              <details>
                <summary>Edit</summary>
                <CopyForm brandSlug={brand.slug} productList={productList} languages={languages} c={c} />
              </details>
            )}
          </div>
        );
      })}
      {!rows.length && <p className="muted small">No copy yet.</p>}
    </>
  );
}

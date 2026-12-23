import { and, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { assets, copyVariants, products, reviews, users } from '@/db/schema';
import { requireBrand } from '@/lib/auth';
import { copyWarnings } from '@/lib/services/review';
import { changeStatusAction } from '@/app/actions';
import { Flash, StatusBadge, type SearchParams } from '@/components/ui';

function Decide({ brandSlug, itemType, id, canApprove }: { brandSlug: string; itemType: 'asset' | 'copy'; id: string; canApprove: boolean }) {
  const returnTo = `/b/${brandSlug}/review`;
  return (
    <div className="row" style={{ marginTop: 6 }}>
      {canApprove && (
        <form action={changeStatusAction} className="row">
          <input type="hidden" name="brand" value={brandSlug} />
          <input type="hidden" name="itemType" value={itemType} />
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="to" value="approved" />
          <input type="hidden" name="returnTo" value={returnTo} />
          <button className="primary">Approve</button>
        </form>
      )}
      <form action={changeStatusAction} className="row">
        <input type="hidden" name="brand" value={brandSlug} />
        <input type="hidden" name="itemType" value={itemType} />
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="to" value="draft" />
        <input type="hidden" name="returnTo" value={returnTo} />
        <input type="text" name="note" placeholder="What to change" style={{ maxWidth: 220 }} />
        <button>Send back</button>
      </form>
    </div>
  );
}

export default async function ReviewPage({ params, searchParams }: { params: Promise<{ brand: string }>; searchParams: SearchParams }) {
  const { brand, role } = await requireBrand((await params).brand);
  const canApprove = role === 'admin' || role === 'reviewer';
  const canAct = canApprove || role === 'editor';
  const pendingAssets = await db
    .select({ a: assets, product: products.title })
    .from(assets)
    .leftJoin(products, eq(products.id, assets.productId))
    .where(and(eq(assets.brandId, brand.id), eq(assets.status, 'in_review')))
    .orderBy(assets.updatedAt);
  const pendingCopy = await db
    .select({ c: copyVariants, product: products.title })
    .from(copyVariants)
    .leftJoin(products, eq(products.id, copyVariants.productId))
    .where(and(eq(copyVariants.brandId, brand.id), eq(copyVariants.status, 'in_review')))
    .orderBy(copyVariants.updatedAt);
  const history = await db
    .select({ r: reviews, who: users.name })
    .from(reviews)
    .leftJoin(users, eq(users.id, reviews.userId))
    .where(eq(reviews.brandId, brand.id))
    .orderBy(desc(reviews.createdAt))
    .limit(30);

  return (
    <>
      <h1>Review</h1>
      <p className="muted small">
        Nothing reaches Meta without approval here. {canApprove ? 'You can approve.' : 'Only reviewers and admins can approve; you can send items back.'}
      </p>
      <Flash searchParams={searchParams} />
      <h2>Copy waiting ({pendingCopy.length})</h2>
      {pendingCopy.map(({ c, product }) => (
        <div key={c.id} className="panel">
          <div className="small muted">{product ?? 'No product'} · {c.language}{c.angle ? ` · ${c.angle}` : ''} · v{c.version}</div>
          <div className="copytext" style={{ marginTop: 6 }}>{c.primaryText}</div>
          <div className="small"><b>{c.headline}</b> {c.description}</div>
          {c.backTranslation && <div className="small muted">English: {c.backTranslation}</div>}
          {c.claims.length > 0 && <div className="small muted">Claims: {c.claims.join(' · ')}</div>}
          {copyWarnings(brand, c).map(w => <div key={w.term} className="warn">Warning: {w.term}. {w.reason}.</div>)}
          {canAct && <Decide brandSlug={brand.slug} itemType="copy" id={c.id} canApprove={canApprove} />}
        </div>
      ))}
      <h2>Assets waiting ({pendingAssets.length})</h2>
      <div className="grid">
        {pendingAssets.map(({ a, product }) => (
          <div key={a.id} className="card">
            <div className="thumb">
              {a.kind === 'image' ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={`/api/files/${a.storageKey}`} alt={a.title} />
              ) : (
                <video src={`/api/files/${a.storageKey}`} controls muted preload="metadata" />
              )}
            </div>
            <div className="body">
              <b>{a.title}</b>
              <span className="muted">{product ?? 'No product'} · {a.aspect}{a.language ? ` · ${a.language}` : ''}</span>
              {canAct && <Decide brandSlug={brand.slug} itemType="asset" id={a.id} canApprove={canApprove} />}
            </div>
          </div>
        ))}
      </div>
      <h2>Recent decisions</h2>
      <table>
        <tbody>
          {history.map(({ r, who }) => (
            <tr key={r.id}>
              <td className="small muted">{r.createdAt.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</td>
              <td className="small">{who ?? 'Someone'}</td>
              <td className="small">{r.itemType} <StatusBadge status={r.fromStatus} /> to <StatusBadge status={r.toStatus} /></td>
              <td className="small">{r.note}{r.warnings.length ? <span className="muted"> · {r.warnings.length} warning(s) shown</span> : null}</td>
            </tr>
          ))}
          {!history.length && (
            <tr><td className="small muted">No decisions yet.</td></tr>
          )}
        </tbody>
      </table>
    </>
  );
}

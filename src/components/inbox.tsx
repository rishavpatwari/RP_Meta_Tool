import { inboxAction } from '@/app/actions';
import { groupByRoute } from '@/lib/services/inbox';
import type { creativeInbox } from '@/db/schema';

type Item = typeof creativeInbox.$inferSelect & { productTitle?: string | null };

/** "New from Creative Studio": images grouped by route, tick and accept or dismiss. */
export function StudioInbox({
  slug,
  items,
  backTo,
  editable,
  products
}: {
  slug: string;
  items: Item[];
  backTo: string;
  editable: boolean;
  /** When given, shows a product picker for images that couldn't be matched. */
  products?: Array<{ id: string; title: string }>;
}) {
  if (!items.length) return null;
  const groups = groupByRoute(items);
  return (
    <form action={inboxAction} className="panel">
      <input type="hidden" name="brand" value={slug} />
      <input type="hidden" name="back" value={backTo} />
      {groups.map(g => (
        <div key={g.route} style={{ marginBottom: 16 }}>
          <h3 style={{ marginBottom: 6 }}>
            {g.route} <span className="small muted">({g.items.length})</span>
          </h3>
          <div className="grid">
            {g.items.map(it => (
              <label key={it.id} className="card" style={{ cursor: editable ? 'pointer' : 'default' }}>
                <div className="thumb">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/api/files/${it.storageKey}`} alt={it.title ?? it.route} loading="lazy" />
                </div>
                <div className="body small">
                  <div className="row">
                    {editable && <input type="checkbox" name="ids" value={it.id} />}
                    <span>{it.title || it.route}</span>
                  </div>
                  <div className="muted">
                    {[it.language, it.aspect !== 'other' ? it.aspect : it.width && it.height ? `${it.width}×${it.height}` : null, it.createdAt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })].filter(Boolean).join(' · ')}
                  </div>
                  {it.productTitle !== undefined && <div className={it.productId ? '' : 'muted'}>{it.productTitle ?? `Not matched${it.productRef ? `: ${it.productRef}` : ''}`}</div>}
                  {Object.entries(it.details)
                    .filter(([, v]) => v !== null && v !== '')
                    .slice(0, 4)
                    .map(([k, v]) => (
                      <div key={k} className="muted" style={{ overflowWrap: 'anywhere' }}>
                        {k}: {String(v).slice(0, 120)}
                      </div>
                    ))}
                </div>
              </label>
            ))}
          </div>
        </div>
      ))}
      {editable && (
        <div className="row">
          <button className="primary" name="op" value="accept">Move ticked to the asset library</button>
          <button name="op" value="dismiss">Dismiss ticked</button>
          {products && products.length > 0 && (
            <>
              <select name="productId" defaultValue="" style={{ maxWidth: 260 }}>
                <option value="">Pick a product…</option>
                {products.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
              </select>
              <button name="op" value="assign">Match ticked to this product</button>
            </>
          )}
        </div>
      )}
    </form>
  );
}

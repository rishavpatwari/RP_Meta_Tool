import { SubmitButton } from '@/components/submit';
import Link from 'next/link';
import { and, asc, desc, eq, ilike, isNotNull, isNull } from 'drizzle-orm';
import { db } from '@/db';
import { products } from '@/db/schema';
import { canEdit, requireBrand } from '@/lib/auth';
import { syncCatalogAction, generateCatalogAction } from '@/app/actions';
import { Flash, money, type SearchParams } from '@/components/ui';

export default async function ProductsPage({ params, searchParams }: { params: Promise<{ brand: string }>; searchParams: SearchParams }) {
  const { brand, role } = await requireBrand((await params).brand);
  const sp = await searchParams;
  const q = typeof sp.q === 'string' ? sp.q.trim() : '';
  const show = typeof sp.show === 'string' ? sp.show : 'current';
  const where = [eq(products.brandId, brand.id)];
  if (q) where.push(ilike(products.title, `%${q}%`));
  if (show === 'current') where.push(isNull(products.removedAt));
  if (show === 'removed') where.push(isNotNull(products.removedAt));
  if (show === 'advertise') where.push(eq(products.advertise, true));
  const rows = await db
    .select()
    .from(products)
    .where(and(...where))
    .orderBy(desc(products.advertise), desc(products.priority), asc(products.title))
    .limit(500);

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div>
          <h1>Products</h1>
          <p className="muted small">Read from Shopify. Shopify fields refresh on every sync; your ad fields are kept.</p>
        </div>
        {canEdit(role) && (
          <div className="row">
            <form action={generateCatalogAction}>
              <input type="hidden" name="brand" value={brand.slug} />
              <SubmitButton working="Drafting, this takes a minute or two…">Draft copy and images for products marked Advertise</SubmitButton>
            </form>
            <form action={syncCatalogAction}>
              <input type="hidden" name="brand" value={brand.slug} />
              <button className="primary" disabled={!brand.shopifyDomain}>Sync from Shopify now</button>
            </form>
          </div>
        )}
      </div>
      <Flash searchParams={searchParams} />
      {!brand.shopifyDomain && (
        <div className="panel small">Shopify isn&apos;t connected for {brand.name} yet. Add the store and token name in <Link href={`/b/${brand.slug}/settings`}>Settings</Link>.</div>
      )}
      <form className="row" style={{ marginBottom: 12 }}>
        <input type="text" name="q" defaultValue={q} placeholder="Search products" style={{ maxWidth: 280 }} />
        <select name="show" defaultValue={show} style={{ maxWidth: 200 }}>
          <option value="current">In Shopify now</option>
          <option value="advertise">To advertise</option>
          <option value="removed">No longer in Shopify</option>
          <option value="all">All</option>
        </select>
        <button>Filter</button>
      </form>
      <table>
        <thead>
          <tr>
            <th></th>
            <th>Product</th>
            <th>Price</th>
            <th>Shopify</th>
            <th>Advertise</th>
            <th>Claims to test</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(p => (
            <tr key={p.id}>
              <td style={{ width: 56 }}>
                {p.featuredImageUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={`${p.featuredImageUrl}${p.featuredImageUrl.includes('?') ? '&' : '?'}width=96`} alt="" width={48} height={48} style={{ objectFit: 'cover', borderRadius: 6 }} />
                )}
              </td>
              <td>
                <Link href={`/b/${brand.slug}/products/${p.id}`}>{p.title}</Link>
                {p.adCode && <span className="small muted"> · {p.adCode}</span>}
                {p.removedAt && <div className="small" style={{ color: 'var(--err)' }}>No longer in Shopify</div>}
              </td>
              <td>
                {money(p.priceMin, p.currency)}
                {p.priceMax && p.priceMax !== p.priceMin ? ` to ${money(p.priceMax, p.currency)}` : ''}
                {p.compareAtMax && <div className="small muted"><s>{money(p.compareAtMax, p.currency)}</s></div>}
              </td>
              <td className="small">{p.shopifyStatus.toLowerCase()}</td>
              <td>{p.advertise ? 'Yes' : ''}</td>
              <td className="small">{p.claimsToTest.length || ''}</td>
            </tr>
          ))}
          {!rows.length && (
            <tr>
              <td colSpan={6} className="muted small">No products here yet.</td>
            </tr>
          )}
        </tbody>
      </table>
    </>
  );
}

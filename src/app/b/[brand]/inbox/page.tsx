import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import { db } from '@/db';
import { creativeInbox, products } from '@/db/schema';
import { canEdit, requireBrand } from '@/lib/auth';
import { StudioInbox } from '@/components/inbox';
import { Flash, type SearchParams } from '@/components/ui';

export default async function InboxPage({ params, searchParams }: { params: Promise<{ brand: string }>; searchParams: SearchParams }) {
  const { brand, role } = await requireBrand((await params).brand);
  const editable = canEdit(role);
  const rows = await db
    .select({ item: creativeInbox, productTitle: products.title })
    .from(creativeInbox)
    .leftJoin(products, eq(products.id, creativeInbox.productId))
    .where(and(eq(creativeInbox.brandId, brand.id), eq(creativeInbox.status, 'new')))
    .orderBy(desc(creativeInbox.createdAt))
    .limit(500);
  const items = rows.map(r => ({ ...r.item, productTitle: r.productTitle }));
  const unmatched = items.filter(i => !i.productId);
  const matched = items.filter(i => i.productId);
  const productList = await db
    .select({ id: products.id, title: products.title })
    .from(products)
    .where(and(eq(products.brandId, brand.id), isNull(products.removedAt)))
    .orderBy(asc(products.title));
  const studioOn = (process.env.CREATIVE_STUDIO_SECRET ?? '').length >= 32;

  return (
    <>
      <h1>Inbox</h1>
      <p className="muted small">
        Images Ad Creative Studio sent for {brand.name}, waiting for a pick. Moving one to the asset library makes it a Draft for review; nothing here reaches Meta.
        {!studioOn && ' The Creative Studio link is not switched on for this server yet.'}
      </p>
      <Flash searchParams={searchParams} />
      {unmatched.length > 0 && (
        <>
          <h2>Not matched to a product ({unmatched.length})</h2>
          <p className="small muted">The studio named a product this tool couldn&apos;t find. Tick them, pick the product, and press Match.</p>
          <StudioInbox slug={brand.slug} items={unmatched} backTo={`/b/${brand.slug}/inbox`} editable={editable} products={productList} />
        </>
      )}
      <h2>Waiting by product ({matched.length})</h2>
      {matched.length ? (
        <StudioInbox slug={brand.slug} items={matched} backTo={`/b/${brand.slug}/inbox`} editable={editable} />
      ) : (
        <p className="small muted">Nothing waiting.</p>
      )}
    </>
  );
}

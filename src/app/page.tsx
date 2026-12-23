import Link from 'next/link';
import { sql, eq } from 'drizzle-orm';
import { db } from '@/db';
import { assets, copyVariants } from '@/db/schema';
import { brandsForUser, requireUser } from '@/lib/auth';
import { catalogStats } from '@/lib/services/catalog';
import { TopBar } from '@/components/ui';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const user = await requireUser();
  const list = await brandsForUser(user);
  const cards = await Promise.all(
    list.map(async ({ brand, role }) => {
      const stats = await catalogStats(brand.id);
      const [a] = await db
        .select({ review: sql<number>`count(*) filter (where ${assets.status} = 'in_review')::int`, total: sql<number>`count(*)::int` })
        .from(assets)
        .where(eq(assets.brandId, brand.id));
      const [c] = await db
        .select({ review: sql<number>`count(*) filter (where ${copyVariants.status} = 'in_review')::int`, total: sql<number>`count(*)::int` })
        .from(copyVariants)
        .where(eq(copyVariants.brandId, brand.id));
      return { brand, role, stats, a, c };
    })
  );
  return (
    <>
      <TopBar user={user} />
      <main>
        <h1>Brands</h1>
        <p className="muted">Pick a brand. Each one has its own products, assets, copy and settings.</p>
        {!cards.length && <div className="panel">You have no brands yet. Ask an admin to give you access.</div>}
        <div className="grid">
          {cards.map(({ brand, role, stats, a, c }) => (
            <Link key={brand.id} href={`/b/${brand.slug}`} className="panel" style={{ color: 'inherit' }}>
              <h3>{brand.name}</h3>
              <div className="small muted">Code {brand.code} · your role: {role}</div>
              <p className="small">
                {stats.total} products · {a.total} assets · {c.total} copy
                <br />
                {a.review + c.review} waiting for review
                {!brand.shopifyDomain && (
                  <>
                    <br />
                    <span className="muted">Shopify not connected yet</span>
                  </>
                )}
              </p>
            </Link>
          ))}
        </div>
      </main>
    </>
  );
}

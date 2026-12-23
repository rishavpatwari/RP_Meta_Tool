import Link from 'next/link';
import { desc, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { assets, auditLog, copyVariants, syncRuns, users } from '@/db/schema';
import { requireBrand } from '@/lib/auth';
import { catalogStats } from '@/lib/services/catalog';

export default async function BrandOverview({ params }: { params: Promise<{ brand: string }> }) {
  const { brand } = await requireBrand((await params).brand);
  const stats = await catalogStats(brand.id);
  const statusCount = (col: typeof assets.status | typeof copyVariants.status) => ({
    draft: sql<number>`count(*) filter (where ${col} = 'draft')::int`,
    in_review: sql<number>`count(*) filter (where ${col} = 'in_review')::int`,
    approved: sql<number>`count(*) filter (where ${col} = 'approved')::int`
  });
  const [a] = await db.select(statusCount(assets.status)).from(assets).where(eq(assets.brandId, brand.id));
  const [c] = await db.select(statusCount(copyVariants.status)).from(copyVariants).where(eq(copyVariants.brandId, brand.id));
  const [lastSync] = await db.select().from(syncRuns).where(eq(syncRuns.brandId, brand.id)).orderBy(desc(syncRuns.startedAt)).limit(1);
  const recent = await db
    .select({ at: auditLog.createdAt, action: auditLog.action, entityType: auditLog.entityType, who: users.name })
    .from(auditLog)
    .leftJoin(users, eq(users.id, auditLog.userId))
    .where(eq(auditLog.brandId, brand.id))
    .orderBy(desc(auditLog.createdAt))
    .limit(12);

  const setup: string[] = [];
  if (!brand.shopifyDomain || !brand.shopifyTokenEnv) setup.push('Connect the Shopify store in Settings');
  if (stats.total > 0 && stats.advertise === 0) setup.push('Pick the products to advertise on the Products tab');
  if (stats.noClaims > 0) setup.push(`${stats.noClaims} product(s) to advertise have no claims to test yet`);

  return (
    <>
      <h1>{brand.name}</h1>
      <p className="muted small">
        Phase 1: catalog, library and review. Nothing in this tool sends anything to Meta yet.
      </p>
      {setup.length > 0 && (
        <div className="panel">
          <h3>Next steps</h3>
          <ul className="small">{setup.map(s => <li key={s}>{s}</li>)}</ul>
        </div>
      )}
      <div className="stats">
        <div className="stat"><b>{stats.total}</b><span className="small muted">products ({stats.advertise} to advertise)</span></div>
        <div className="stat"><b>{stats.removed}</b><span className="small muted">no longer in Shopify</span></div>
        <div className="stat"><b>{a.in_review + c.in_review}</b><span className="small muted"><Link href={`/b/${brand.slug}/review`}>waiting for review</Link></span></div>
        <div className="stat"><b>{a.approved}</b><span className="small muted">approved assets</span></div>
        <div className="stat"><b>{c.approved}</b><span className="small muted">approved copy</span></div>
        <div className="stat"><b>{a.draft + c.draft}</b><span className="small muted">drafts</span></div>
      </div>
      <div className="two">
        <div className="panel">
          <h3>Last Shopify sync</h3>
          {lastSync ? (
            <p className="small">
              {lastSync.startedAt.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} ·{' '}
              {lastSync.ok === false ? <span style={{ color: 'var(--err)' }}>failed: {lastSync.error}</span> : lastSync.ok ? `${lastSync.counts.seen ?? 0} products read` : 'running'}
            </p>
          ) : (
            <p className="small muted">Never synced.</p>
          )}
        </div>
        <div className="panel">
          <h3>Recent changes</h3>
          {recent.length ? (
            <table>
              <tbody>
                {recent.map((r, i) => (
                  <tr key={i}>
                    <td className="small muted">{r.at.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</td>
                    <td className="small">{r.who ?? 'System'}</td>
                    <td className="small">{r.action.replace(/_/g, ' ')} · {r.entityType}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="small muted">Nothing yet.</p>
          )}
        </div>
      </div>
    </>
  );
}

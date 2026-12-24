import Link from 'next/link';
import { desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { adAccounts, brandAdAccounts, launches, users } from '@/db/schema';
import { canEdit, requireBrand } from '@/lib/auth';
import { liveAllowed } from '@/lib/meta';
import { createLaunchAction } from '@/app/actions';
import { Flash, type SearchParams } from '@/components/ui';

const STATUS_TEXT: Record<string, string> = {
  draft: 'Draft',
  ready: 'Checked',
  building: 'Building',
  built: 'Built (paused)',
  partial: 'Partly built',
  failed: 'Failed'
};

export default async function LaunchListPage({ params, searchParams }: { params: Promise<{ brand: string }>; searchParams: SearchParams }) {
  const { brand, role } = await requireBrand((await params).brand);
  const accounts = await db
    .select({ a: adAccounts })
    .from(brandAdAccounts)
    .innerJoin(adAccounts, eq(adAccounts.id, brandAdAccounts.adAccountId))
    .where(eq(brandAdAccounts.brandId, brand.id));
  const list = await db
    .select({ l: launches, who: users.name, acct: adAccounts.name })
    .from(launches)
    .leftJoin(users, eq(users.id, launches.createdBy))
    .leftJoin(adAccounts, eq(adAccounts.id, launches.adAccountId))
    .where(eq(launches.brandId, brand.id))
    .orderBy(desc(launches.createdAt))
    .limit(100);
  const anyLive = accounts.some(({ a }) => liveAllowed(a));

  return (
    <>
      <h1>Launch</h1>
      <p className="muted small">
        Plan campaigns from approved images and copy. Every launch can be checked by Meta first, and everything it builds is paused.
        {!anyLive && ' Live Meta is switched off on this server, so launches run against the demo account.'}
      </p>
      <Flash searchParams={searchParams} />
      {canEdit(role) && (
        <div className="panel ql-start">
          <div>
            <h3 style={{ margin: 0 }}>New campaign</h3>
            <p className="small muted" style={{ margin: '4px 0 0' }}>One screen: pick the product, drop your creatives folder (each folder becomes an ad set), choose interests, create paused.</p>
          </div>
          <Link className="button primary" href={`/b/${brand.slug}/launch/new`}>New campaign</Link>
        </div>
      )}
      {canEdit(role) && (
        <details className="panel">
          <summary>Advanced: build ad set by ad set</summary>
          <form action={createLaunchAction} className="row" style={{ alignItems: 'flex-end' }}>
            <input type="hidden" name="brand" value={brand.slug} />
            <div style={{ flex: 2, minWidth: 220 }}>
              <label>Campaign name</label>
              <input type="text" name="campaignName" placeholder={`${brand.code} | date | Launch`} />
            </div>
            <div style={{ flex: 1, minWidth: 180 }}>
              <label>Ad account</label>
              <select name="adAccountId">
                <option value="">None yet</option>
                {accounts.map(({ a }) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </div>
            <div style={{ flex: 1, minWidth: 160 }}>
              <label>Where to build</label>
              <select name="mode" defaultValue="demo">
                <option value="demo">Demo account (safe)</option>
                {anyLive && <option value="live">Live Meta (paused)</option>}
              </select>
            </div>
            <button>Start</button>
          </form>
        </details>
      )}
      <table>
        <thead>
          <tr><th>Campaign</th><th>Where</th><th>Ad sets</th><th>Status</th><th>By</th><th>Started</th></tr>
        </thead>
        <tbody>
          {list.map(({ l, who, acct }) => (
            <tr key={l.id}>
              <td><Link href={`/b/${brand.slug}/launch/${l.id}`}>{l.input.campaignName}</Link></td>
              <td className="small">{l.mode === 'live' ? `Live · ${acct ?? ''}` : 'Demo'}</td>
              <td className="small">{l.input.rows.length}</td>
              <td className="small">{STATUS_TEXT[l.status] ?? l.status}</td>
              <td className="small">{who ?? ''}</td>
              <td className="small muted">{l.createdAt.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</td>
            </tr>
          ))}
          {!list.length && <tr><td colSpan={6} className="small muted">No launches yet.</td></tr>}
        </tbody>
      </table>
    </>
  );
}

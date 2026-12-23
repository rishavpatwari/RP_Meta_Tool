import Link from 'next/link';
import type { BrandRole, ItemStatus } from '@/db/schema';
import { allowedNextStatuses, STATUS_LABEL } from '@/lib/status';
import { changeStatusAction, logoutAction } from '@/app/actions';
import { brandsForUser, type SessionUser } from '@/lib/auth';

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export async function Flash({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const ok = typeof sp.ok === 'string' ? sp.ok : null;
  const err = typeof sp.err === 'string' ? sp.err : null;
  if (!ok && !err) return null;
  return <div className={`flash ${err ? 'err' : 'ok'}`}>{err ?? ok}</div>;
}

export function StatusBadge({ status }: { status: string }) {
  return <span className={`badge ${status}`}>{STATUS_LABEL[status as ItemStatus] ?? status}</span>;
}

const ACTION_LABEL: Record<ItemStatus, string> = {
  draft: 'Back to draft',
  in_review: 'Send for review',
  approved: 'Approve',
  live: 'Live',
  retired: 'Retire'
};

export function StatusButtons(props: {
  brandSlug: string;
  role: BrandRole;
  itemType: 'asset' | 'copy';
  id: string;
  status: string;
  returnTo: string;
}) {
  const next = allowedNextStatuses(props.status as ItemStatus, props.role);
  if (!next.length) return null;
  return (
    <div className="row">
      {next.map(to => (
        <form key={to} action={changeStatusAction}>
          <input type="hidden" name="brand" value={props.brandSlug} />
          <input type="hidden" name="itemType" value={props.itemType} />
          <input type="hidden" name="id" value={props.id} />
          <input type="hidden" name="to" value={to} />
          <input type="hidden" name="returnTo" value={props.returnTo} />
          <button className={to === 'approved' ? 'primary' : to === 'retired' ? 'danger' : ''}>{ACTION_LABEL[to]}</button>
        </form>
      ))}
    </div>
  );
}

export async function TopBar({ user, currentSlug }: { user: SessionUser; currentSlug?: string }) {
  const list = await brandsForUser(user);
  return (
    <div className="topbar">
      <Link href="/" className="logo">RP Meta Tool</Link>
      <div className="brands">
        {list.map(({ brand }) => (
          <Link key={brand.id} href={`/b/${brand.slug}`} className={brand.slug === currentSlug ? 'on' : ''}>
            {brand.name}
          </Link>
        ))}
      </div>
      <div className="spacer" />
      {user.isAdmin && <Link href="/team" className="small">Team</Link>}
      <span className="small muted">{user.name}</span>
      <form action={logoutAction}>
        <button className="small">Sign out</button>
      </form>
    </div>
  );
}

export function money(v: string | null, currency: string | null) {
  if (v === null || v === undefined) return '';
  const n = Number(v);
  const sym = currency === 'INR' || !currency ? '\u20b9' : `${currency} `;
  return `${sym}${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

import { asc } from 'drizzle-orm';
import { db } from '@/db';
import { users } from '@/db/schema';
import { requireAdmin } from '@/lib/auth';
import { createUserAction } from '@/app/actions';
import { Flash, TopBar, type SearchParams } from '@/components/ui';

export const dynamic = 'force-dynamic';

export default async function TeamPage({ searchParams }: { searchParams: SearchParams }) {
  const admin = await requireAdmin();
  const list = await db.select({ email: users.email, name: users.name, isAdmin: users.isAdmin, active: users.active }).from(users).orderBy(asc(users.name));
  return (
    <>
      <TopBar user={admin} />
      <main>
        <h1>Team</h1>
        <Flash searchParams={searchParams} />
        <table>
          <thead><tr><th>Name</th><th>Email</th><th>Access</th></tr></thead>
          <tbody>
            {list.map(u => (
              <tr key={u.email}><td>{u.name}</td><td className="small">{u.email}</td><td className="small">{u.isAdmin ? 'All brands (admin)' : 'Per brand'}{u.active ? '' : ' · inactive'}</td></tr>
            ))}
          </tbody>
        </table>
        <div className="panel" style={{ marginTop: 16, maxWidth: 520 }}>
          <h3>New login</h3>
          <form action={createUserAction}>
            <label>Name</label>
            <input type="text" name="name" />
            <label>Email</label>
            <input type="email" name="email" required />
            <label>First password (at least 10 characters; share it privately)</label>
            <input type="password" name="password" required minLength={10} autoComplete="new-password" />
            <label><input type="checkbox" name="isAdmin" /> Admin of every brand</label>
            <p><button className="primary">Create login</button></p>
          </form>
        </div>
      </main>
    </>
  );
}

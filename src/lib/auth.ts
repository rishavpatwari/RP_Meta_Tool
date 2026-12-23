import 'server-only';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { brands, brandMembers, users, type BrandRole } from '@/db/schema';
import { readSession, signSession } from './passwords';

const COOKIE = 'rpm_session';
const SESSION_DAYS = 7;

function secret(): string {
  const s = process.env.SESSION_SECRET || '';
  if (s.length < 32) throw new Error('SESSION_SECRET must be set to at least 32 characters');
  return s;
}

export type SessionUser = { id: string; email: string; name: string; isAdmin: boolean };

export async function startSession(userId: string) {
  const exp = Date.now() + SESSION_DAYS * 864e5;
  const jar = await cookies();
  jar.set(COOKIE, signSession({ uid: userId, exp }, secret()), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_DAYS * 86400
  });
}

export async function endSession() {
  const jar = await cookies();
  jar.set(COOKIE, '', { path: '/', maxAge: 0 });
}

export async function currentUser(): Promise<SessionUser | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  const s = readSession(token, secret());
  if (!s) return null;
  const [u] = await db.select().from(users).where(eq(users.id, s.uid)).limit(1);
  if (!u || !u.active) return null;
  return { id: u.id, email: u.email, name: u.name, isAdmin: u.isAdmin };
}

export async function requireUser(): Promise<SessionUser> {
  const u = await currentUser();
  if (!u) redirect('/login');
  return u;
}

export async function requireAdmin(): Promise<SessionUser> {
  const u = await requireUser();
  if (!u.isAdmin) redirect('/');
  return u;
}

/** Brands this user can open, with their role on each. Admins see every brand as admin. */
export async function brandsForUser(user: SessionUser) {
  if (user.isAdmin) {
    const all = await db.select().from(brands).orderBy(brands.name);
    return all.map(b => ({ brand: b, role: 'admin' as BrandRole }));
  }
  return db
    .select({ brand: brands, role: brandMembers.role })
    .from(brandMembers)
    .innerJoin(brands, eq(brands.id, brandMembers.brandId))
    .where(eq(brandMembers.userId, user.id))
    .orderBy(brands.name);
}

/** Opens a brand by slug for the current user, or sends them home if they have no access. */
export async function requireBrand(slug: string) {
  const user = await requireUser();
  const [b] = await db.select().from(brands).where(eq(brands.slug, slug)).limit(1);
  if (!b) redirect('/');
  if (user.isAdmin) return { user, brand: b, role: 'admin' as BrandRole };
  const [m] = await db
    .select()
    .from(brandMembers)
    .where(and(eq(brandMembers.userId, user.id), eq(brandMembers.brandId, b.id)))
    .limit(1);
  if (!m) redirect('/');
  return { user, brand: b, role: m.role };
}

export function canEdit(role: BrandRole) {
  return role === 'admin' || role === 'editor' || role === 'reviewer';
}

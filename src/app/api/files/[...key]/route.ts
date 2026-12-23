import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { assets, brands, creativeInbox } from '@/db/schema';
import { brandsForUser, currentUser } from '@/lib/auth';
import { getStorage } from '@/lib/storage';

/** Serves a stored asset to a signed-in user who can open its brand. */
export async function GET(_req: Request, { params }: { params: Promise<{ key: string[] }> }) {
  const user = await currentUser();
  if (!user) return new NextResponse('Sign in first', { status: 401 });
  const key = (await params).key.join('/');
  let [row] = await db
    .select({ mime: assets.mimeType, brandId: assets.brandId, slug: brands.slug })
    .from(assets)
    .innerJoin(brands, eq(brands.id, assets.brandId))
    .where(eq(assets.storageKey, key))
    .limit(1);
  if (!row) {
    // Images still waiting in the Creative Studio inbox
    [row] = await db
      .select({ mime: creativeInbox.mimeType, brandId: creativeInbox.brandId, slug: brands.slug })
      .from(creativeInbox)
      .innerJoin(brands, eq(brands.id, creativeInbox.brandId))
      .where(eq(creativeInbox.storageKey, key))
      .limit(1);
  }
  if (!row) return new NextResponse('Not found', { status: 404 });
  const allowed = (await brandsForUser(user)).some(b => b.brand.id === row.brandId);
  if (!allowed) return new NextResponse('Not found', { status: 404 });
  const data = await getStorage().get(key);
  if (!data) return new NextResponse('Not found', { status: 404 });
  return new NextResponse(new Uint8Array(data), {
    headers: {
      'Content-Type': row.mime,
      'Cache-Control': 'private, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

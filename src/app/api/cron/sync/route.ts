import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { brands } from '@/db/schema';
import { isShopifyConfigured } from '@/lib/shopify';
import { syncBrandCatalog } from '@/lib/services/catalog';
import { autoCopyForCatalog } from '@/lib/services/auto-copy';

/** Nightly full Shopify sync for every brand that is connected. Call with header x-cron-secret. */
export async function POST(req: Request) {
  const want = process.env.CRON_SECRET ?? '';
  const got = req.headers.get('x-cron-secret') ?? '';
  const ok = want.length >= 8 && got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
  if (!ok) return new NextResponse('Forbidden', { status: 403 });
  const list = await db.select().from(brands).where(eq(brands.active, true));
  const results: Record<string, unknown> = {};
  for (const b of list) {
    if (!isShopifyConfigured(b)) {
      results[b.slug] = 'not connected';
      continue;
    }
    try {
      results[b.slug] = { catalog: await syncBrandCatalog(b), adTexts: await autoCopyForCatalog(b) };
    } catch (err) {
      results[b.slug] = { error: (err as Error).message };
    }
  }
  return NextResponse.json(results);
}

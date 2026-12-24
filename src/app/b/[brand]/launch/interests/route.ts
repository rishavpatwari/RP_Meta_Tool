import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { adAccounts, brandAdAccounts } from '@/db/schema';
import { requireBrand } from '@/lib/auth';
import { accountCtx, liveAllowed, readAllowed, providerFor } from '@/lib/meta';

/** Search Meta's interests by word (read-only). */
export async function GET(req: Request, { params }: { params: Promise<{ brand: string }> }) {
  const { brand } = await requireBrand((await params).brand);
  const q = new URL(req.url).searchParams;
  const word = (q.get('q') ?? '').trim().slice(0, 80);
  if (word.length < 2) return NextResponse.json({ results: [] });
  const accountId = q.get('account') ?? '';
  let account: typeof adAccounts.$inferSelect | null = null;
  if (/^[0-9a-f-]{36}$/i.test(accountId)) {
    const [a] = await db.select({ a: adAccounts }).from(brandAdAccounts).innerJoin(adAccounts, eq(adAccounts.id, brandAdAccounts.adAccountId)).where(and(eq(brandAdAccounts.brandId, brand.id), eq(adAccounts.id, accountId))).limit(1);
    account = a?.a ?? null;
  }
  // Read-only: the account's token is enough, live launching need not be on.
  const mode = liveAllowed(account) || readAllowed(account) ? 'live' : 'demo';
  try {
    const results = await providerFor(mode).searchInterests(accountCtx(brand, account, mode), word);
    return NextResponse.json({ mode, results });
  } catch (e) {
    return NextResponse.json({ mode, results: [], error: (e as Error).message });
  }
}

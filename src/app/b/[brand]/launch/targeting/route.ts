import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { adAccounts, brandAdAccounts } from '@/db/schema';
import { requireBrand } from '@/lib/auth';
import { accountCtx, liveAllowed, providerFor, readAllowed } from '@/lib/meta';

/**
 * Meta's detailed targeting, read-only: search (interests, behaviours, demographics), browse the
 * category tree, or suggestions next to the picked interests. Reading needs only the account's token.
 */
export async function GET(req: Request, { params }: { params: Promise<{ brand: string }> }) {
  const { brand } = await requireBrand((await params).brand);
  const q = new URL(req.url).searchParams;
  const mode = q.get('mode') ?? 'search';
  const accountId = q.get('account') ?? '';
  let account: typeof adAccounts.$inferSelect | null = null;
  if (/^[0-9a-f-]{36}$/i.test(accountId)) {
    const [a] = await db.select({ a: adAccounts }).from(brandAdAccounts).innerJoin(adAccounts, eq(adAccounts.id, brandAdAccounts.adAccountId)).where(and(eq(brandAdAccounts.brandId, brand.id), eq(adAccounts.id, accountId))).limit(1);
    account = a?.a ?? null;
  }
  // Looking things up changes nothing in Meta, so a token is enough (live launching not needed).
  const where = liveAllowed(account) || readAllowed(account) ? 'live' : 'demo';
  const provider = providerFor(where);
  const acct = accountCtx(brand, account, where);
  try {
    if (mode === 'browse') return NextResponse.json({ mode: where, results: await provider.targetingBrowse(acct) });
    if (mode === 'suggest') {
      const names = (q.get('names') ?? '').split('|').map(s => s.trim()).filter(Boolean).slice(0, 10);
      return NextResponse.json({ mode: where, results: await provider.targetingSuggestions(acct, names) });
    }
    const word = (q.get('q') ?? '').trim().slice(0, 80);
    if (word.length < 2) return NextResponse.json({ mode: where, results: [] });
    return NextResponse.json({ mode: where, results: await provider.targetingSearch(acct, word) });
  } catch (e) {
    return NextResponse.json({ mode: where, results: [], error: (e as Error).message });
  }
}

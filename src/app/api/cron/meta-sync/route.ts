import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { hasBackfill, runMetaSync, syncableAccounts, type SyncMode } from '@/lib/sync/meta-sync';

export const maxDuration = 3600;

/**
 * Meta sync for every ad account with a token. Reads Meta only.
 * ?mode=quick (every 30 min: today and yesterday), nightly (last 28 days and the splits) or backfill (last 30 days).
 * A quick run on an account that has never had a full sync does the 30-day backfill instead.
 * Call with header x-cron-secret.
 */
export async function POST(req: Request) {
  const want = process.env.CRON_SECRET ?? '';
  const got = req.headers.get('x-cron-secret') ?? '';
  const ok = want.length >= 8 && got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
  if (!ok) return new NextResponse('Forbidden', { status: 403 });
  const asked = new URL(req.url).searchParams.get('mode');
  const mode: SyncMode = asked === 'nightly' || asked === 'backfill' ? asked : 'quick';
  const results: Record<string, unknown> = {};
  for (const a of await syncableAccounts()) {
    try {
      const m = mode === 'quick' && !(await hasBackfill(a.metaAccountId)) ? 'backfill' : mode;
      results[a.name] = { mode: m, ...(await runMetaSync(a, m, 'schedule')) };
    } catch (e) {
      results[a.name] = { status: 'failed', error: (e as Error).message };
    }
  }
  return NextResponse.json(results);
}

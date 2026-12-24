import { NextResponse } from 'next/server';
import { requireBrand } from '@/lib/auth';
import { brandAccounts } from '@/lib/report/service';
import { syncState } from '@/lib/sync/read';

/** Where the Meta sync for one of the brand's accounts stands, for the progress bar. */
export async function GET(req: Request, { params }: { params: Promise<{ brand: string }> }) {
  const { brand } = await requireBrand((await params).brand);
  const id = new URL(req.url).searchParams.get('account') ?? '';
  const account = (await brandAccounts(brand)).find(a => a.id === id);
  if (!account) return NextResponse.json({ error: 'unknown account' }, { status: 404 });
  const s = await syncState(account.metaAccountId);
  const run = s.running ?? s.last;
  return NextResponse.json(
    {
      running: !!s.running,
      lastOk: s.lastOk?.toISOString() ?? null,
      failedInRow: s.failedInRow,
      run: run && { id: run.id, mode: run.mode, status: run.status, step: run.step, stepsDone: run.stepsDone, stepsTotal: run.stepsTotal, rows: run.rows, error: run.error, startedAt: run.startedAt, finishedAt: run.finishedAt }
    },
    { headers: { 'cache-control': 'no-store' } }
  );
}

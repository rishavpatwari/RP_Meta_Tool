import { db } from '@/db';
import { brands } from '@/db/schema';
import { requireBrand } from '@/lib/auth';
import { parseRange, rangeDays } from '@/lib/report/metrics';
import { brandAccounts } from '@/lib/report/service';
import { exportEntries } from '@/lib/sync/export';
import { syncState } from '@/lib/sync/read';
import { zipStream } from '@/lib/zip';

/**
 * ZIP of CSV files straight from the saved Meta numbers (not from the dashboard's screens):
 * day by day and hour by hour for campaigns, ad sets and ads, the splits, and every object's settings.
 */
export async function GET(req: Request, { params }: { params: Promise<{ brand: string }> }) {
  const { brand } = await requireBrand((await params).brand);
  const q = new URL(req.url).searchParams;
  const accounts = await brandAccounts(brand);
  const account = accounts.find(a => a.id === q.get('account')) ?? accounts[0];
  if (!account) return new Response('No ad account is linked to this brand yet.', { status: 404 });
  const { since, until } = rangeDays(parseRange(q.get('range') ?? 'last_30d', q.get('since') ?? '', q.get('until') ?? ''));
  const scope = q.get('scope');
  const all = await db.select({ id: brands.id, name: brands.name }).from(brands);
  const state = await syncState(account.metaAccountId);
  const stream = zipStream(
    exportEntries({
      accountKey: account.metaAccountId,
      accountName: account.name,
      since,
      until,
      brand: scope === 'all' ? 'all' : scope === 'none' ? 'none' : brand.id,
      brandNames: new Map(all.map(b => [b.id, b.name])),
      lastSync: state.lastOk
    })
  );
  const who = scope === 'all' ? 'all-brands' : scope === 'none' ? 'not-matched' : brand.slug;
  return new Response(stream, {
    headers: {
      'content-type': 'application/zip',
      'content-disposition': `attachment; filename="meta-${who}-${since}_to_${until}.zip"`,
      'cache-control': 'no-store'
    }
  });
}

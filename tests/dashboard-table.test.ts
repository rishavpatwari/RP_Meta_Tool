import { describe, expect, it } from 'vitest';
import type { ReportRow } from '@/lib/meta';
import { ageDays, change, emptyMetrics, previousRange } from '@/lib/report/metrics';
import { ageBucket, applyFilters, rowsToCsv, toCsv, type RowFilters } from '@/lib/report/table';

const row = (id: string, spend: number, purchases: number, status = 'ACTIVE', extra: Partial<ReportRow> = {}): ReportRow => ({
  level: 'campaign', id, name: `Camp ${id}`, status, campaignId: id, campaignName: `Camp ${id}`, adsetId: null, adsetName: null, dailyBudget: 500,
  m: { ...emptyMetrics(), spend, purchases, clicks: 100, impressions: 10000 }, ...extra
});
const none: RowFilters = { status: '', quick: '', minSpend: null, maxSpend: null, minCpp: null, maxCpp: null, q: '', campaignId: '', adsetId: '' };

describe('dashboard filters', () => {
  const rows = [row('a', 40, 0), row('b', 900, 2), row('c', 300, 0, 'PAUSED'), row('d', 500, 3, 'WITH_ISSUES', { learning: 'limited' }), row('e', 1000, 5)];
  it('quick filters match the other tools', () => {
    expect(applyFilters(rows, { ...none, quick: 'low' }).map(r => r.id)).toEqual(['a']);
    expect(applyFilters(rows, { ...none, quick: 'cpt300' }).map(r => r.id)).toEqual(['b']);
    expect(applyFilters(rows, { ...none, quick: 'zero' }).map(r => r.id)).toEqual(['c']);
    expect(applyFilters(rows, { ...none, quick: 'winners' }).map(r => r.id)).toEqual(['d', 'e']);
  });
  it('status filters', () => {
    expect(applyFilters(rows, { ...none, status: 'paused' }).map(r => r.id)).toEqual(['c']);
    expect(applyFilters(rows, { ...none, status: 'issues' }).map(r => r.id)).toEqual(['d']);
    expect(applyFilters(rows, { ...none, status: 'limited' }).map(r => r.id)).toEqual(['d']);
  });
  it('own limits', () => {
    expect(applyFilters(rows, { ...none, quick: 'custom', minSpend: 400, maxCpp: 200 }).map(r => r.id)).toEqual(['d', 'e']);
    expect(applyFilters(rows, { ...none, quick: 'custom', minSpend: 950 }).map(r => r.id)).toEqual(['e']);
  });
});

describe('dates for comparisons and ages', () => {
  it('previous range is the same length just before', () => {
    expect(previousRange({ since: '2026-12-10', until: '2026-12-16' })).toEqual({ since: '2026-12-03', until: '2026-12-09' });
  });
  it('change in percent', () => {
    expect(change(150, 100)).toBe(50);
    expect(change(50, 0)).toBeNull();
  });
  it('age buckets in India days', () => {
    const now = new Date('2026-12-24T10:00:00Z');
    expect(ageDays('2026-12-24T02:00:00Z', now)).toBe(0);
    expect(ageBucket('2026-12-22T10:00:00Z', now)).toBe('2 days');
    expect(ageBucket('2026-12-01T10:00:00Z', now)).toBe('5+ days');
    expect(ageBucket(null, now)).toBe('Unknown');
  });
});

describe('CSV download', () => {
  it('opens in Excel and keeps formulas out', () => {
    const csv = toCsv(['Name', 'Spend'], [['=HYPERLINK("x")', 10], ['A, "quoted"', 5]]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain('"A, ""quoted"""');
  });
  it('one line per row with brand and route', () => {
    const csv = rowsToCsv([row('a', 100, 1)], () => 'AkshayaVeda', () => 'Doctor talk');
    const lines = csv.trim().split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('AkshayaVeda');
    expect(lines[1]).toContain('Doctor talk');
  });
});

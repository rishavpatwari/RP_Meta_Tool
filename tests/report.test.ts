import { describe, expect, it } from 'vitest';
import { attribute, brandByName, brandByPage, type BrandKey } from '@/lib/report/attribution';
import { derived, metricsFromInsight, parseRange, rangeDays, sumMetrics, listDays } from '@/lib/report/metrics';
import { fundsFromMeta, parseAvailable } from '@/lib/report/funds';
import { groupByRoute } from '@/lib/services/inbox';

const brands: BrandKey[] = [
  { id: 'av', code: 'AV', name: 'AkshayaVeda', pageId: '111', instagramId: 'ig1' },
  { id: 'dn', code: 'DN', name: 'Dr Nourish', pageId: '1302281089625752', instagramId: 'ig2' }
];

describe('telling brands apart in a shared ad account', () => {
  it('uses the Page or Instagram account first', () => {
    expect(brandByPage({ pageId: '111', instagramId: null }, brands)).toBe('av');
    expect(brandByPage({ pageId: null, instagramId: 'ig2' }, brands)).toBe('dn');
    expect(brandByPage({ pageId: '999', instagramId: null }, brands)).toBeNull();
  });

  it('then the brand code or name in the campaign name', () => {
    expect(brandByName('AV | Sugar care | Dec', brands)).toBe('av');
    expect(brandByName('dn_retargeting', brands)).toBe('dn');
    expect(brandByName('Dr. Nourish - Liver', brands)).toBe('dn');
    expect(brandByName('Winter sale', brands)).toBeNull();
  });

  it('lets the Page outvote a misleading name, and leaves ties unmatched', () => {
    const r = attribute(
      [
        { id: 'c1', name: 'AV | test' },
        { id: 'c2', name: 'Winter sale' },
        { id: 'c3', name: 'Mixed' }
      ],
      [
        { adId: 'a1', adsetId: 's1', campaignId: 'c1', pageId: '1302281089625752', instagramId: null },
        { adId: 'a2', adsetId: 's1', campaignId: 'c1', pageId: '1302281089625752', instagramId: null },
        { adId: 'a3', adsetId: 's2', campaignId: 'c2', pageId: null, instagramId: null },
        { adId: 'a4', adsetId: 's3', campaignId: 'c3', pageId: '111', instagramId: null },
        { adId: 'a5', adsetId: 's4', campaignId: 'c3', pageId: '1302281089625752', instagramId: null }
      ],
      brands
    );
    expect(r.campaign.get('c1')).toBe('dn');
    expect(r.campaign.get('c2')).toBeNull();
    expect(r.ad.get('a3')).toBeNull();
    expect(r.campaign.get('c3')).toBeNull();
    expect(r.ad.get('a4')).toBe('av');
    expect(r.adset.get('s4')).toBe('dn');
  });
});

describe('report numbers', () => {
  it('reads the account purchase column first, without adding duplicates', () => {
    const m = metricsFromInsight(
      {
        spend: '500.5',
        impressions: '10000',
        inline_link_clicks: '120',
        actions: [
          { action_type: 'offsite_conversion.fb_pixel_purchase', value: '3' },
          { action_type: 'purchase', value: '3' },
          { action_type: 'offsite_conversion.custom.9', value: '5' },
          { action_type: 'landing_page_view', value: '90' }
        ],
        action_values: [{ action_type: 'purchase', value: '2400' }]
      },
      'offsite_conversion.custom.9'
    );
    expect(m.purchases).toBe(5);
    expect(m.landingPageViews).toBe(90);
    m.purchases = 3;
    const d = derived({ ...m, purchaseValue: 2400 });
    expect(d.ctr).toBe(1.2);
    expect(d.cpp).toBeCloseTo(166.83, 1);
    expect(d.roas).toBeCloseTo(4.8, 1);
    expect(derived(sumMetrics([])).cpp).toBeNull();
  });

  it('turns presets into India dates', () => {
    const now = new Date('2026-12-23T20:00:00Z'); // 1:30 AM on the 24th in India
    expect(rangeDays({ preset: 'today' }, now)).toEqual({ since: '2026-12-24', until: '2026-12-24' });
    expect(rangeDays({ preset: 'last_7d' }, now)).toEqual({ since: '2026-12-17', until: '2026-12-23' });
    expect(rangeDays({ preset: 'last_month' }, now)).toEqual({ since: '2026-11-01', until: '2026-11-30' });
    expect(listDays('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect(parseRange('nope')).toEqual({ preset: 'last_7d' });
    expect(parseRange(undefined, '2026-12-01', '2026-12-10')).toEqual({ since: '2026-12-01', until: '2026-12-10' });
    expect(parseRange(undefined, '2026-12-10', '2026-12-01')).toEqual({ preset: 'last_7d' });
  });

  it('reads money left from Meta account fields', () => {
    expect(parseAvailable('Available balance (₹1,23,456.78 INR)')).toBe(123456.78);
    expect(parseAvailable('Visa *1234')).toBeNull();
    const f = fundsFromMeta({ name: 'Shared', currency: 'INR', account_status: 1, amount_spent: '5000000', spend_cap: '10000000', is_prepay_account: true, funding_source_details: { display_string: 'Available balance (₹2,000.00 INR)' } }, 'x');
    expect(f.availableFunds).toBe(2000);
    expect(f.amountSpent).toBe(50000);
    expect(f.capLeft).toBe(50000);
    expect(f.amountDue).toBeNull();
  });

  it('groups inbox images by route, newest group first', () => {
    const g = groupByRoute([
      { route: 'A', createdAt: new Date('2026-12-01') },
      { route: 'B', createdAt: new Date('2026-12-03') },
      { route: 'A', createdAt: new Date('2026-12-02') }
    ]);
    expect(g.map(x => x.route)).toEqual(['B', 'A']);
    expect(g[1].items[0].createdAt.toISOString().slice(0, 10)).toBe('2026-12-02');
  });
});

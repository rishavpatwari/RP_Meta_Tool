import { describe, expect, it } from 'vitest';
import { planLaunch, newRow, geoFor, type PlanContext, type PlanAsset } from '@/lib/launch/plan';
import { adsetBody, creativeBody, geoToMeta } from '@/lib/meta/live';

const P = '11111111-1111-1111-1111-111111111111';
function asset(i: number, extra: Partial<PlanAsset> = {}): PlanAsset {
  return { id: `a${i}`, productId: P, language: 'Hindi', kind: 'image', aspect: '4:5', sha256: `sha${i}`.padEnd(20, '0'), title: `img ${i}`, storageKey: `k/${i}.jpg`, ...extra };
}
function ctx(over: Partial<PlanContext> = {}): PlanContext {
  return {
    brandCode: 'AV',
    products: new Map([[P, { id: P, title: 'Herbal Chai', handle: 'herbal-chai', adCode: 'HC', onlineUrl: 'https://akshayaveda.example/products/herbal-chai', advertise: true, removed: false }]]),
    assets: [asset(1), asset(2), asset(3)],
    copies: [{ id: 'c1', productId: P, language: 'Hindi', primaryText: 'Roz ki chai', headline: 'Order now', description: '', cta: 'ORDER_NOW' }],
    interestGroups: new Map([['g1', { id: 'g1', name: '5', keywords: ['herbal tea', 'green tea'] }]]),
    ...over
  };
}
const row = (o = {}) => ({ ...newRow('r1', P, 'Hindi'), ...o });

describe('launch planner', () => {
  it('starts campaign names with the brand code so a shared account can be split', () => {
    expect(planLaunch({ campaignName: 'Winter push', objective: 'OUTCOME_SALES', urlTags: '', rows: [row()] }, ctx()).campaignName).toBe('AV | Winter push');
    expect(planLaunch({ campaignName: 'AV test', objective: 'OUTCOME_SALES', urlTags: '', rows: [row()] }, ctx()).campaignName).toBe('AV test');
  });
  it('can use only one Creative Studio route, and names the ads after it', () => {
    const c = ctx({ assets: [asset(1, { route: 'Before-after' }), asset(2, { route: 'Doctor' }), asset(3)] });
    const plan = planLaunch({ campaignName: 'x', objective: 'OUTCOME_SALES', urlTags: '', rows: [row({ adsCount: 3, route: 'Doctor' })] }, c);
    expect(plan.rows[0].ads.map(a => a.asset.id)).toEqual(['a2']);
    expect(plan.rows[0].ads[0].name).toMatch(/\| R:Doctor$/);
    const none = planLaunch({ campaignName: 'x', objective: 'OUTCOME_SALES', urlTags: '', rows: [row({ route: 'Missing' })] }, c);
    expect(none.rows[0].warnings.join(' ')).toMatch(/No approved images from the route "Missing"/);
  });
  it('plans one ad per distinct approved image, up to the count asked', () => {
    const plan = planLaunch({ campaignName: 'AV test', objective: 'OUTCOME_SALES', urlTags: '', rows: [row({ adsCount: 2 })] }, ctx());
    expect(plan.buildable).toBe(true);
    expect(plan.rows[0].ads.map(a => a.asset.id)).toEqual(['a1', 'a2']);
    expect(plan.rows[0].name).toBe('AV | HC | Hindi | India | Broad');
  });
  it('never repeats the same file in one ad set and reports the shortfall', () => {
    const c = ctx({ assets: [asset(1), asset(2, { sha256: asset(1).sha256 })] });
    const plan = planLaunch({ campaignName: 'x', objective: 'OUTCOME_SALES', urlTags: '', rows: [row({ adsCount: 4 })] }, c);
    expect(plan.rows[0].ads).toHaveLength(1);
    expect(plan.rows[0].shortfall).toBe(3);
    expect(plan.rows[0].warnings.join(' ')).toMatch(/never repeated/);
  });
  it('blocks a row with no approved copy in its language', () => {
    const plan = planLaunch({ campaignName: 'x', objective: 'OUTCOME_SALES', urlTags: '', rows: [row({ language: 'Tamil' })] }, ctx());
    expect(plan.buildable).toBe(false);
    expect(plan.rows[0].errors.join(' ')).toMatch(/No approved Tamil copy/);
  });
  it('uses language-free images (like packshots) but prefers the row language', () => {
    const c = ctx({ assets: [asset(9, { language: null }), asset(1)] });
    const plan = planLaunch({ campaignName: 'x', objective: 'OUTCOME_SALES', urlTags: '', rows: [row({ adsCount: 2 })] }, c);
    expect(plan.rows[0].ads.map(a => a.asset.id)).toEqual(['a1', 'a9']);
  });
  it('skips videos for now and says so', () => {
    const c = ctx({ assets: [asset(1, { kind: 'video' })] });
    const plan = planLaunch({ campaignName: 'x', objective: 'OUTCOME_SALES', urlTags: '', rows: [row()] }, c);
    expect(plan.rows[0].warnings.join(' ')).toMatch(/video/);
    expect(plan.buildable).toBe(false);
  });
  it('marks built ads so a rebuild skips them', () => {
    const first = planLaunch({ campaignName: 'x', objective: 'OUTCOME_SALES', urlTags: '', rows: [row({ adsCount: 2 })] }, ctx());
    const key = first.rows[0].ads[0].key;
    const again = planLaunch({ campaignName: 'x', objective: 'OUTCOME_SALES', urlTags: '', rows: [row({ adsCount: 2 })] }, ctx({ map: { adsets: { r1: 'as1' }, ads: { [key]: 'ad1' }, creatives: {}, images: {} } }));
    expect(again.rows[0].built).toBe(true);
    expect(again.counts.alreadyBuilt).toBe(1);
  });
  it('checks budget, removed products and the store link', () => {
    const c = ctx();
    c.products.set(P, { ...c.products.get(P)!, removed: true, onlineUrl: null });
    const plan = planLaunch({ campaignName: '', objective: 'OUTCOME_SALES', urlTags: '', rows: [row({ dailyBudget: 50 })] }, c);
    const errs = plan.rows[0].errors.join(' ');
    expect(errs).toMatch(/no longer in Shopify/);
    expect(errs).toMatch(/https store link/);
    expect(errs).toMatch(/at least/);
    expect(plan.campaignErrors).toContain('Give the campaign a name');
  });
});

describe('locations', () => {
  it('maps states to Meta region keys and checks pincodes', () => {
    const g = geoFor(row({ states: ['Maharashtra'], pincodes: ['400001', '12345'] }));
    expect(g.geo.regions).toEqual(['1735']);
    expect(g.geo.pincodes).toEqual(['400001']);
    expect(g.errors.join(' ')).toMatch(/12345/);
    expect(geoToMeta(g.geo)).toEqual({ zips: [{ key: 'IN:400001' }], regions: [{ key: '1735' }] });
  });
  it('targets all India when nothing is picked', () => {
    expect(geoToMeta(geoFor(row()).geo)).toEqual({ countries: ['IN'] });
  });
});

describe('live request bodies', () => {
  const acct = { accountId: '1', token: 't', pageId: 'p1', instagramId: 'ig1', pixelId: 'px1' };
  it('creates ad sets paused, with the pixel and interests', () => {
    const b = adsetBody({ name: 'n', campaignId: 'c', dailyBudget: 300, geo: { countries: ['IN'], regions: [], pincodes: [] }, ageMin: 25, ageMax: 60, gender: 'female', interests: [{ id: '6003', name: 'Tea' }] }, acct);
    expect(b.status).toBe('PAUSED');
    expect(b.daily_budget).toBe(30000);
    expect(b.promoted_object).toEqual({ pixel_id: 'px1', custom_event_type: 'PURCHASE' });
    expect((b.targeting as Record<string, unknown>).genders).toEqual([2]);
  });
  it('builds the creative from the page, Instagram account and copy', () => {
    const b = creativeBody({ name: 'ad', adsetId: 'a', imageHash: 'h', link: 'https://x', urlTags: 'utm_source=facebook', primaryText: 'p', headline: 'h1', description: 'd', cta: 'SHOP_NOW' }, acct);
    const oss = b.object_story_spec as Record<string, any>;
    expect(oss.page_id).toBe('p1');
    expect(oss.instagram_user_id).toBe('ig1');
    expect(oss.link_data.call_to_action.type).toBe('SHOP_NOW');
    expect(b.url_tags).toBe('utm_source=facebook');
  });
});

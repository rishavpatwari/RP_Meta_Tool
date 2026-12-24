import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, adsetFields, attributionSpec, campaignFields, creativeFeatures, enhancementDiff, normalizeSettings, settingsErrors, textOptions } from '../src/lib/launch/settings';
import { adsetBody, creativeBody } from '../src/lib/meta/live';

const acct = { accountId: '1', token: 't', pageId: 'P', instagramId: 'I', pixelId: 'PX' } as never;
const base = { name: 'x', campaignId: 'c', dailyBudget: 300, geo: { countries: ['IN'], regions: [], pincodes: [] }, ageMin: 25, ageMax: 55, gender: 'all' as const, interests: [{ id: '1', name: 'Gym' }] };

describe('launch settings', () => {
  it('fills every field from junk', () => {
    const s = normalizeSettings({ campaign: { budgetMode: 'nope' }, adset: { platforms: ['facebook', 'tiktok'] } });
    expect(s.campaign.budgetMode).toBe('abo');
    expect(s.adset.platforms).toEqual(['facebook']);
    expect(Object.keys(s.ad.enhancements).length).toBeGreaterThan(5);
  });
  it('CBO puts the budget and strategy on the campaign, none on the ad set', () => {
    const s = normalizeSettings({ campaign: { budgetMode: 'cbo', campaignBudget: 4000, bidStrategy: 'COST_CAP', bidAmount: 300 } });
    const c = campaignFields(s);
    expect(c.daily_budget).toBe(400000);
    expect(c.bid_strategy).toBe('COST_CAP');
    expect(c.is_adset_budget_sharing_enabled).toBeUndefined();
    const a = adsetBody({ ...base, settings: s }, acct);
    expect(a.daily_budget).toBeUndefined();
    expect(a.bid_strategy).toBeUndefined();
    expect(a.bid_amount).toBe(30000);
  });
  it('ABO with a cost goal puts it on each ad set', () => {
    const s = normalizeSettings({ adset: { bidStrategy: 'COST_CAP', bidAmount: 300 } });
    const a = adsetBody({ ...base, settings: s }, acct);
    expect(a.daily_budget).toBe(30000);
    expect(a.bid_strategy).toBe('COST_CAP');
    expect(a.bid_amount).toBe(30000);
    expect(campaignFields(s).is_adset_budget_sharing_enabled).toBe(false);
  });
  it('ROAS goal switches the optimisation to value', () => {
    const s = normalizeSettings({ adset: { bidStrategy: 'LOWEST_COST_WITH_MIN_ROAS', roasGoal: 2.5 } });
    const a = adsetBody({ ...base, settings: s }, acct);
    expect(a.optimization_goal).toBe('VALUE');
    expect(a.bid_constraints).toEqual({ roas_average_floor: 25000 });
  });
  it('attribution windows', () => {
    expect(attributionSpec('1c1ev1v')).toEqual([{ event_type: 'CLICK_THROUGH', window_days: 1 }, { event_type: 'ENGAGED_VIDEO_VIEW', window_days: 1 }, { event_type: 'VIEW_THROUGH', window_days: 1 }]);
    expect(attributionSpec('7c')).toEqual([{ event_type: 'CLICK_THROUGH', window_days: 7 }]);
  });
  it('Advantage+ audience keeps min age as a limit and the rest as suggestions', () => {
    const s = normalizeSettings({ adset: { advantageAudience: true } });
    const t: Record<string, unknown> = { age_min: 30, age_max: 55 };
    adsetFields(s, t, []);
    expect(t.targeting_automation).toEqual({ advantage_audience: 1 });
    expect(t.age_min).toBe(25);
    expect(t.age_max).toBe(65);
    expect(t.age_range).toEqual([30, 55]);
  });
  it('manual placements and narrowing', () => {
    const s = normalizeSettings({ adset: { placements: 'manual', platforms: ['instagram'], positions: { instagram: ['stream', 'reels'] }, narrowInterests: ['Engaged shoppers'] } });
    const a = adsetBody({ ...base, narrow: [{ id: '9', name: 'Engaged shoppers', type: 'interests' as const }], settings: s }, acct) as { targeting: Record<string, unknown> };
    expect(a.targeting.publisher_platforms).toEqual(['instagram']);
    expect(a.targeting.instagram_positions).toEqual(['stream', 'reels']);
    expect(a.targeting.flexible_spec).toEqual([{ interests: [{ id: '1', name: 'Gym' }] }, { interests: [{ id: '9', name: 'Engaged shoppers' }] }]);
  });
  it('errors in plain words', () => {
    expect(settingsErrors(normalizeSettings({ campaign: { budgetMode: 'cbo', campaignBudget: 100 } }), 15)[0]).toMatch(/at least ₹1335/);
    expect(settingsErrors(normalizeSettings({ adset: { bidStrategy: 'COST_CAP' } }), 1)[0]).toMatch(/cost per result goal/);
    expect(settingsErrors(DEFAULT_SETTINGS, 15)).toEqual([]);
  });
  it('several texts go in one ad, carousel gets cards', () => {
    const s = normalizeSettings({});
    const texts = textOptions([
      { primaryText: 'A', headline: 'H1', description: 'D1' },
      { primaryText: 'B', headline: 'H1', description: 'D2' }
    ]);
    expect(texts).toEqual({ bodies: ['A', 'B'], titles: ['H1'], descriptions: ['D1', 'D2'] });
    const spec = { name: 'ad', adsetId: 'a', imageHash: 'h', link: 'https://x.in/p', urlTags: '', primaryText: 'A', headline: 'H1', description: 'D1', cta: 'SHOP_NOW', texts, settings: s };
    const one = creativeBody(spec, acct) as { asset_feed_spec?: { bodies: unknown[] } };
    expect(one.asset_feed_spec?.bodies).toHaveLength(2);
    const car = creativeBody({ ...spec, cards: [{ imageHash: 'h1' }, { imageHash: 'h2' }] }, acct) as { object_story_spec: { link_data: { child_attachments: unknown[] } } };
    expect(car.object_story_spec.link_data.child_attachments).toHaveLength(2);
  });
  it('reads back Advantage+ switches Meta changed', () => {
    const s = normalizeSettings({ ad: { enhancements: { music: true } } });
    const saved = { creative_features_spec: { ...creativeFeatures(s), music: { enroll_status: 'OPT_OUT' }, new_thing: { enroll_status: 'OPT_IN' } } };
    const d = enhancementDiff(s, saved);
    expect(d.some(x => /music/i.test(x))).toBe(true);
    expect(d.some(x => /new_thing/.test(x))).toBe(true);
  });
});

describe('automatic ad texts', () => {
  it('flags food health claims', async () => {
    const { checkWording } = await import('../src/lib/warnings');
    expect(checkWording('Helps control blood sugar').map(w => w.term)).toContain('controls sugar');
    expect(checkWording('No sugar spike after meals').map(w => w.term)).toContain('controls sugar');
    expect(checkWording('Lose 5 kg in a month').map(w => w.term)).toContain('weight loss');
    expect(checkWording('शुगर कंट्रोल करे').length).toBeGreaterThan(0);
    expect(checkWording('3 rotis give you 30g protein')).toEqual([]);
  });
  it('rewrites only when the product facts change', async () => {
    const { autoCopyHash } = await import('../src/lib/services/auto-copy');
    const p = { title: 'Atta', descriptionHtml: 'a', priceMin: '999', compareAtMax: null, heroIngredients: [], claimsToTest: [], audienceNotes: null } as never;
    expect(autoCopyHash(p, ['English'])).toBe(autoCopyHash(p, ['English']));
    expect(autoCopyHash({ ...(p as object), priceMin: '899' } as never, ['English'])).not.toBe(autoCopyHash(p, ['English']));
  });
});

describe('Meta interest matching', () => {
  it('takes the real interest, skips loose and company matches', async () => {
    const { pickInterest } = await import('../src/lib/meta/live');
    expect(pickInterest('Nutrition', [{ id: '1', name: 'Vegan nutrition (diets)' }])).toBeNull();
    expect(pickInterest('Millet', [{ id: '1', name: 'Millet (manufacturer)' }])).toBeNull();
    expect(pickInterest('Millet', [{ id: '1', name: 'Millet (manufacturer)' }, { id: '2', name: 'Millet (food)' }])?.id).toBe('2');
    expect(pickInterest('Running', [{ id: '3', name: 'Running (sport)' }])?.id).toBe('3');
    expect(pickInterest('Whey protein', [{ id: '4', name: 'Whey concentrate' }])).toBeNull();
    expect(pickInterest('Protein shake', [{ id: '5', name: 'protein shake (nutrition)' }])?.id).toBe('5');
  });
  it('drops Facebook video feeds from old launches', async () => {
    const { normalizeSettings } = await import('../src/lib/launch/settings');
    const s = normalizeSettings({ adset: { placements: 'manual', platforms: ['facebook'], positions: { facebook: ['feed', 'video_feeds'] } } });
    expect(s.adset.positions.facebook).toEqual(['feed']);
  });
});

describe('detailed targeting items', () => {
  it('behaviours and demographics go into the same OR group as interests, narrowing in a second group', async () => {
    const { normalizeSettings } = await import('../src/lib/launch/settings');
    const { adsetBody } = await import('../src/lib/meta/live');
    const s = normalizeSettings({ adset: { narrowItems: [{ id: '6002714895372', name: 'Engaged shoppers', type: 'behaviors' }] } });
    const a = adsetBody(
      { name: 'x', campaignId: 'c', dailyBudget: 300, geo: { countries: ['IN'], regions: [], pincodes: [] }, ageMin: 25, ageMax: 55, gender: 'all', interests: [{ id: '1', name: 'Gym' }], items: [{ id: '7', name: 'Parents (all)', type: 'family_statuses' }], narrow: s.adset.narrowItems, settings: s },
      { accountId: '1', token: 't', pageId: 'P', instagramId: null, pixelId: null } as never
    ) as { targeting: { flexible_spec: unknown[] } };
    expect(a.targeting.flexible_spec).toEqual([
      { interests: [{ id: '1', name: 'Gym' }], family_statuses: [{ id: '7', name: 'Parents (all)' }] },
      { behaviors: [{ id: '6002714895372', name: 'Engaged shoppers' }] }
    ]);
  });
  it('drops junk items', async () => {
    const { cleanItems } = await import('../src/lib/launch/settings');
    expect(cleanItems([{ id: '1', name: 'a', type: 'interests' }, { id: '1', name: 'a', type: 'interests' }, { id: 'x y', name: 'b', type: 'interests' }, { id: '2', name: 'c', type: 'nope' }])).toHaveLength(1);
  });
});

import { describe, it, expect } from 'vitest';
import { DEFAULT_SETTINGS, dropDeprecatedPlacement } from '@/lib/launch/settings';
const manual = () => { const s = structuredClone(DEFAULT_SETTINGS); s.adset.placements = 'manual'; s.adset.positions.instagram = ['stream', 'story', 'reels', 'explore_home']; return s; };
describe('dropDeprecatedPlacement', () => {
  it('drops IG Explore', () => {
    const r = dropDeprecatedPlacement(manual(), 'IG Explore placement is deprecated for this API version and cannot be selected. Please remove it from your targeting. (code 100/2490589)');
    expect(r?.settings.adset.positions.instagram).toEqual(['stream', 'story', 'reels']);
    expect(r?.dropped).toContain('Explore');
    expect(r?.settings.adset.positions.facebook).toEqual(manual().adset.positions.facebook);
  });
  it('falls back to Advantage+ when unknown', () => {
    const r = dropDeprecatedPlacement(manual(), 'Facebook Rewarded video placement is deprecated for this API version');
    expect(r?.settings.adset.placements).toBe('advantage');
  });
  it('ignores other errors and advantage placements', () => {
    expect(dropDeprecatedPlacement(manual(), 'Invalid budget')).toBeNull();
    expect(dropDeprecatedPlacement(structuredClone(DEFAULT_SETTINGS), 'IG Explore placement is deprecated')).toBeNull();
  });
});

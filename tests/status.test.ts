import { describe, expect, it } from 'vitest';
import { allowedNextStatuses, canTransition } from '@/lib/status';

describe('review lifecycle', () => {
  it('lets an editor send a draft for review but not approve it', () => {
    expect(canTransition('draft', 'in_review', 'editor')).toBe(true);
    expect(canTransition('in_review', 'approved', 'editor')).toBe(false);
  });
  it('lets a reviewer or admin approve', () => {
    expect(canTransition('in_review', 'approved', 'reviewer')).toBe(true);
    expect(canTransition('in_review', 'approved', 'admin')).toBe(true);
  });
  it('never lets anyone set live from the app', () => {
    for (const role of ['admin', 'editor', 'reviewer', 'viewer'] as const) {
      expect(allowedNextStatuses('approved', role)).not.toContain('live');
    }
  });
  it('gives viewers no actions', () => {
    expect(allowedNextStatuses('draft', 'viewer')).toEqual([]);
    expect(allowedNextStatuses('draft', null)).toEqual([]);
  });
  it('skips draft -> approved', () => {
    expect(canTransition('draft', 'approved', 'admin')).toBe(false);
  });
});

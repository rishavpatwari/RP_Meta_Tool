import { describe, it, expect } from 'vitest';
import { budgetAdvice } from '@/lib/launch/settings';
describe('budgetAdvice', () => {
  it('warns when each ad set gets less than the goal', () => {
    const a = budgetAdvice(4000, 15, 300)!;
    expect(a.tone).toBe('warn');
    expect(a.lines.join(' ')).toContain('₹266 a day per ad set');
    expect(a.lines.join(' ')).toContain('about 13 ad set(s)');
    expect(a.lines.join(' ')).toContain('₹4,500 a day keeps all 15');
  });
  it('is fine when the goal fits', () => {
    const a = budgetAdvice(4000, 8, 300)!;
    expect(a.tone).toBe('ok');
    expect(a.lines[0]).toContain('₹500 a day per ad set');
  });
  it('works without a goal', () => {
    expect(budgetAdvice(4000, 10, 0)!.lines[0]).toContain('₹400');
    expect(budgetAdvice(0, 10, 300)).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES, evaluateAd, evaluateScale, normalizeRules, purchasesFrom } from '@/lib/rules/wastage';

describe('wastage flags', () => {
  it('waits until enough is spent', () => {
    expect(evaluateAd({ spend: 50, purchases: 0, ctr: 0.2 }).flag).toBe('watching');
  });
  it('flags Band: spend, no purchase, low CTR', () => {
    expect(evaluateAd({ spend: 150, purchases: 0, ctr: 0.5 }).flag).toBe('band');
  });
  it('flags Zinda: purchases and good CTR', () => {
    expect(evaluateAd({ spend: 400, purchases: 2, ctr: 1.4 }).flag).toBe('zinda');
  });
  it('sends mixed signals to review', () => {
    expect(evaluateAd({ spend: 400, purchases: 0, ctr: 1.5 }).flag).toBe('review');
    expect(evaluateAd({ spend: 400, purchases: 2, ctr: 0.5 }).flag).toBe('review');
    expect(evaluateAd({ spend: 400, purchases: 2, ctr: null }).flag).toBe('review');
  });
});

describe('budget hints', () => {
  it('suggests +10% when every condition holds', () => {
    const r = evaluateScale({ dailyBudget: 1000, spendToday: 350, spend: 1000, purchases: 4 });
    expect(r.scale).toBe(true);
    expect(r.suggestedBudget).toBe(1100);
  });
  it('holds back when cost per purchase is too high or too few purchases', () => {
    expect(evaluateScale({ dailyBudget: 1000, spendToday: 350, spend: 2000, purchases: 4 }).scale).toBe(false);
    expect(evaluateScale({ dailyBudget: 1000, spendToday: 350, spend: 500, purchases: 2 }).scale).toBe(false);
    expect(evaluateScale({ dailyBudget: null, spendToday: 0, spend: 900, purchases: 4 }).scale).toBe(false);
  });
});

describe('settings and purchases', () => {
  it('keeps defaults for junk values', () => {
    const r = normalizeRules({ spendThreshold: '250', ctrBadBelow: 'abc', scale: { pct: -5 } });
    expect(r.spendThreshold).toBe(250);
    expect(r.ctrBadBelow).toBe(DEFAULT_RULES.ctrBadBelow);
    expect(r.scale.pct).toBe(10);
  });
  it('counts the chosen purchase column once, else Meta purchase', () => {
    const actions = [
      { action_type: 'purchase', value: '3' },
      { action_type: 'omni_purchase', value: '3' },
      { action_type: 'offsite_conversion.custom.9', value: '2' }
    ];
    expect(purchasesFrom(actions)).toBe(3);
    expect(purchasesFrom(actions, 'offsite_conversion.custom.9')).toBe(2);
    expect(purchasesFrom(undefined)).toBe(0);
  });
});

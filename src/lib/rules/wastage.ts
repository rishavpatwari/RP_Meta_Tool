/**
 * Wastage and scaling rules (idea from meta-ads-hub). Pure functions, unit-tested.
 * They only SUGGEST: nothing here pauses an ad or changes a budget.
 *
 *  Band     spend >= threshold, 0 purchases and CTR below the bad cut-off   (money spent with no sale)
 *  Zinda    spend >= threshold, purchases >= minimum and CTR at or above the good cut-off
 *  Watching spend below the threshold (too early to judge)
 *  Review   anything else (mixed signals or missing CTR)
 *  Scale    ad set with cost per purchase in range, part of today's budget spent and enough purchases
 */

export type WastageRules = {
  spendThreshold: number;
  ctrBadBelow: number;
  ctrGoodAtLeast: number;
  zindaMinPurchases: number;
  scale: { cppMin: number; cppMax: number; spentPctMin: number; spentPctMax: number; minPurchases: number; pct: number };
};

export const DEFAULT_RULES: WastageRules = {
  spendThreshold: 100,
  ctrBadBelow: 1,
  ctrGoodAtLeast: 1,
  zindaMinPurchases: 1,
  scale: { cppMin: 200, cppMax: 300, spentPctMin: 30, spentPctMax: 40, minPurchases: 3, pct: 10 }
};

export type Flag = 'band' | 'zinda' | 'watching' | 'review';
export type FlagResult = { flag: Flag; reason: string };

const rs = (n: number) => `\u20b9${Math.round(n).toLocaleString('en-IN')}`;
const pct = (n: number) => `${Math.round(n * 100) / 100}%`;

export function evaluateAd(m: { spend: number; purchases: number; ctr: number | null }, r: WastageRules = DEFAULT_RULES): FlagResult {
  const spend = Number.isFinite(m.spend) ? m.spend : 0;
  const purchases = Number.isFinite(m.purchases) ? m.purchases : 0;
  const ctr = m.ctr === null || !Number.isFinite(m.ctr) ? null : m.ctr;
  if (spend < r.spendThreshold) return { flag: 'watching', reason: `Spent ${rs(spend)}, below the ${rs(r.spendThreshold)} needed to judge` };
  if (ctr === null) return { flag: 'review', reason: `Spent ${rs(spend)} but CTR isn't available` };
  if (purchases === 0 && ctr < r.ctrBadBelow) return { flag: 'band', reason: `Spent ${rs(spend)}, 0 purchases, CTR ${pct(ctr)} under ${pct(r.ctrBadBelow)}` };
  if (purchases >= r.zindaMinPurchases && ctr >= r.ctrGoodAtLeast)
    return { flag: 'zinda', reason: `Spent ${rs(spend)}, ${purchases} purchase${purchases === 1 ? '' : 's'}, CTR ${pct(ctr)}` };
  if (purchases === 0) return { flag: 'review', reason: `Spent ${rs(spend)}, 0 purchases but CTR ${pct(ctr)} is fine` };
  return { flag: 'review', reason: `Spent ${rs(spend)}, ${purchases} purchase(s), CTR ${pct(ctr)} is low` };
}

export type ScaleResult = { scale: boolean; reason: string; suggestedBudget: number | null; costPerPurchase: number | null };

export function evaluateScale(
  m: { dailyBudget: number | null; spendToday: number; spend: number; purchases: number },
  r: WastageRules = DEFAULT_RULES
): ScaleResult {
  const s = r.scale;
  const cpp = m.purchases > 0 ? m.spend / m.purchases : null;
  const no = (reason: string): ScaleResult => ({ scale: false, reason, suggestedBudget: null, costPerPurchase: cpp });
  if (!m.dailyBudget || m.dailyBudget <= 0) return no('No ad set daily budget');
  if (cpp === null) return no('No purchases yet');
  if (cpp < s.cppMin || cpp > s.cppMax) return no(`Cost per purchase ${rs(cpp)} is outside ${rs(s.cppMin)} to ${rs(s.cppMax)}`);
  const spentPct = (m.spendToday / m.dailyBudget) * 100;
  if (spentPct < s.spentPctMin || spentPct > s.spentPctMax) return no(`${pct(spentPct)} of today's budget spent; needs ${s.spentPctMin} to ${s.spentPctMax}%`);
  if (m.purchases < s.minPurchases) return no(`${m.purchases} purchases; needs at least ${s.minPurchases}`);
  const suggested = Math.round(m.dailyBudget * (1 + s.pct / 100));
  return { scale: true, reason: `Cost per purchase ${rs(cpp)}, ${pct(spentPct)} of today's budget spent, ${m.purchases} purchases`, suggestedBudget: suggested, costPerPurchase: cpp };
}

/** Merge a brand's saved rules over the defaults, ignoring anything that isn't a sensible number. */
export function normalizeRules(partial: unknown): WastageRules {
  const p = (partial && typeof partial === 'object' ? partial : {}) as Record<string, unknown>;
  const ps = (p.scale && typeof p.scale === 'object' ? p.scale : {}) as Record<string, unknown>;
  const num = (v: unknown, d: number) => {
    const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
    return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : d;
  };
  const d = DEFAULT_RULES;
  return {
    spendThreshold: num(p.spendThreshold, d.spendThreshold),
    ctrBadBelow: num(p.ctrBadBelow, d.ctrBadBelow),
    ctrGoodAtLeast: num(p.ctrGoodAtLeast, d.ctrGoodAtLeast),
    zindaMinPurchases: num(p.zindaMinPurchases, d.zindaMinPurchases),
    scale: {
      cppMin: num(ps.cppMin, d.scale.cppMin),
      cppMax: num(ps.cppMax, d.scale.cppMax),
      spentPctMin: num(ps.spentPctMin, d.scale.spentPctMin),
      spentPctMax: num(ps.spentPctMax, d.scale.spentPctMax),
      minPurchases: num(ps.minPurchases, d.scale.minPurchases),
      pct: num(ps.pct, d.scale.pct)
    }
  };
}

/** Purchases from Meta's actions list: the account's chosen action first, then Meta's standard purchase types. One match only, never added up. */
export function purchasesFrom(actions: Array<{ action_type: string; value: string }> | undefined, preferred?: string | null): number {
  if (!actions?.length) return 0;
  const order = [preferred, 'omni_purchase', 'purchase', 'offsite_conversion.fb_pixel_purchase'].filter(Boolean) as string[];
  for (const t of order) {
    const hit = actions.find(a => a.action_type === t);
    if (hit) return Number(hit.value) || 0;
  }
  return 0;
}

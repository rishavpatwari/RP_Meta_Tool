/**
 * Every Ads Manager choice a launch can make, with defaults that suit any product, and the pure
 * functions that turn them into Meta's fields. Kept here so the screen, the planner and the Meta
 * calls agree, and so it can be tested without Meta.
 */

export type BudgetMode = 'abo' | 'cbo';
export type BidStrategy = 'LOWEST_COST_WITHOUT_CAP' | 'COST_CAP' | 'LOWEST_COST_WITH_BID_CAP' | 'LOWEST_COST_WITH_MIN_ROAS';
export type Attribution = '7c1v' | '7c' | '1c' | '1c1v' | '1c1ev1v' | '7c1ev1v';
export type CustomerMode = 'all' | 'new';
export type AdFormat = 'single' | 'carousel';
export type Cta = 'SHOP_NOW' | 'ORDER_NOW' | 'BUY_NOW' | 'LEARN_MORE' | 'GET_OFFER' | 'SIGN_UP';

export const PLATFORMS = ['facebook', 'instagram', 'messenger', 'audience_network'] as const;
export type Platform = (typeof PLATFORMS)[number];

/**
 * Meta's position names per platform, with plain labels. Facebook "video feeds" and Instagram
 * "Explore" are left out: Meta's API (v23) refuses them as deprecated, and older launches drop
 * them automatically. Anything else Meta retires is caught by the check at the start of Build.
 */
export const POSITIONS: Record<Platform, Array<[string, string]>> = {
  facebook: [
    ['feed', 'Feed'],
    ['story', 'Stories'],
    ['facebook_reels', 'Reels'],
    ['marketplace', 'Marketplace'],
    ['right_hand_column', 'Right column'],
    ['search', 'Search results'],
    ['instream_video', 'In-stream video'],
    ['profile_feed', 'Profile feed']
  ],
  instagram: [
    ['stream', 'Feed'],
    ['story', 'Stories'],
    ['reels', 'Reels'],
    ['explore_home', 'Explore home'],
    ['profile_feed', 'Profile feed'],
    ['ig_search', 'Search results']
  ],
  messenger: [
    ['messenger_home', 'Inbox'],
    ['story', 'Stories']
  ],
  audience_network: [
    ['classic', 'Native, banner and interstitial'],
    ['rewarded_video', 'Rewarded video']
  ]
};

/**
 * Meta's automatic creative edits ("Advantage+ creative"). Each one can be switched on or off;
 * Meta renames and adds these often, so after a build the tool reads back what Meta saved.
 */
export const ENHANCEMENTS: Array<[string, string]> = [
  ['text_optimizations', 'Improve text (rewrites and swaps your texts)'],
  ['image_touchups', 'Image touch-ups (crop and brightness)'],
  ['image_brightness_and_contrast', 'Brightness and contrast'],
  ['image_uncrop', 'Expand image to fit placements'],
  ['image_templates', 'Add frames and templates'],
  ['add_text_overlay', 'Add text overlays on the image'],
  ['image_animation', 'Animate the image'],
  ['music', 'Add music'],
  ['product_extensions', 'Show product details from your catalog'],
  ['site_extensions', 'Add site links'],
  ['enhance_cta', 'Enhance the call to action'],
  ['description_automation', 'Write descriptions automatically'],
  ['inline_comment', 'Show a relevant comment']
];

export const ATTRIBUTIONS: Array<[Attribution, string]> = [
  ['7c1v', '7-day click, 1-day view'],
  ['7c', '7-day click'],
  ['1c', '1-day click'],
  ['1c1v', '1-day click, 1-day view'],
  ['1c1ev1v', '1-day click, 1-day engaged view, 1-day view'],
  ['7c1ev1v', '7-day click, 1-day engaged view, 1-day view']
];

export const BID_STRATEGIES: Array<[BidStrategy, string]> = [
  ['LOWEST_COST_WITHOUT_CAP', 'Highest volume'],
  ['COST_CAP', 'Cost per result goal'],
  ['LOWEST_COST_WITH_BID_CAP', 'Bid cap'],
  ['LOWEST_COST_WITH_MIN_ROAS', 'ROAS goal']
];

export const CTAS: Array<[Cta, string]> = [
  ['SHOP_NOW', 'Shop now'],
  ['ORDER_NOW', 'Order now'],
  ['BUY_NOW', 'Buy now'],
  ['GET_OFFER', 'Get offer'],
  ['LEARN_MORE', 'Learn more'],
  ['SIGN_UP', 'Sign up']
];

export const SPECIAL_CATEGORIES: Array<[string, string]> = [
  ['CREDIT', 'Financial products and services'],
  ['EMPLOYMENT', 'Employment'],
  ['HOUSING', 'Housing'],
  ['ISSUES_ELECTIONS_POLITICS', 'Social issues, elections or politics']
];

/** One thing from Meta's detailed targeting: an interest, a behaviour or a demographic. */
export const TARGET_TYPES = ['interests', 'behaviors', 'life_events', 'family_statuses', 'industries', 'income', 'education_statuses', 'work_positions', 'work_employers'] as const;
export type TargetType = (typeof TARGET_TYPES)[number];
export type TargetItem = { id: string; name: string; type: TargetType; path?: string; size?: number | null };
export const TARGET_TYPE_LABEL: Record<TargetType, string> = {
  interests: 'Interest',
  behaviors: 'Behaviour',
  life_events: 'Life event',
  family_statuses: 'Family',
  industries: 'Industry',
  income: 'Income',
  education_statuses: 'Education',
  work_positions: 'Job title',
  work_employers: 'Employer'
};

/** Keeps only well-formed items (from the screen, a saved group or an old launch). */
export function cleanItems(v: unknown, max = 50): TargetItem[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const out: TargetItem[] = [];
  for (const x of v as Array<Record<string, unknown>>) {
    const id = String(x?.id ?? '').trim();
    const type = String(x?.type ?? 'interests') as TargetType;
    if (!/^[\w.-]{1,40}$/.test(id) || !(TARGET_TYPES as readonly string[]).includes(type) || seen.has(`${type}:${id}`)) continue;
    seen.add(`${type}:${id}`);
    out.push({ id, name: String(x?.name ?? id).slice(0, 120), type, path: x?.path ? String(x.path).slice(0, 200) : undefined, size: x?.size === null || x?.size === undefined ? null : Number(x.size) || null });
    if (out.length >= max) break;
  }
  return out;
}

/** One "OR" group of Meta's flexible_spec: items of every type, matched if any one fits. */
export function flexGroup(items: TargetItem[]) {
  const g: Record<string, Array<{ id: string; name: string }>> = {};
  for (const i of items) (g[i.type] ??= []).push({ id: i.id, name: i.name });
  return g;
}

export type LaunchSettings = {
  campaign: {
    budgetMode: BudgetMode;
    /** Rupees a day for the whole campaign (CBO only) */
    campaignBudget: number;
    /** CBO only: the strategy and goal sit on the campaign */
    bidStrategy: BidStrategy;
    bidAmount: number;
    roasGoal: number;
    /** Rupees, 0 = no limit */
    spendCap: number;
    specialCategories: string[];
    /** Meta product catalog id; empty = none */
    catalogId: string;
    multiAdvertiser: boolean;
  };
  adset: {
    bidStrategy: BidStrategy;
    /** Rupees: cost per result goal or bid cap */
    bidAmount: number;
    roasGoal: number;
    attribution: Attribution;
    customers: CustomerMode;
    /** Custom audience id of existing customers, excluded when customers = new */
    existingCustomersAudienceId: string;
    advantageAudience: boolean;
    /** ISO date-time or empty = start now */
    startTime: string;
    endTime: string;
    placements: 'advantage' | 'manual';
    platforms: Platform[];
    positions: Record<Platform, string[]>;
    /** People must also match one of these (Meta's "Narrow further") */
    narrowInterests: string[];
    /** Exact Meta items for "Narrow further", picked in the targeting picker */
    narrowItems: TargetItem[];
    /** Product set id when a catalog is used */
    productSetId: string;
  };
  ad: {
    format: AdFormat;
    cta: Cta;
    /** Put up to 5 primary texts, headlines and descriptions on every ad (Meta mixes them) */
    multiText: boolean;
    enhancements: Record<string, boolean>;
  };
};

export const DEFAULT_SETTINGS: LaunchSettings = {
  campaign: {
    budgetMode: 'abo',
    campaignBudget: 0,
    bidStrategy: 'LOWEST_COST_WITHOUT_CAP',
    bidAmount: 0,
    roasGoal: 0,
    spendCap: 0,
    specialCategories: [],
    catalogId: '',
    multiAdvertiser: false
  },
  adset: {
    bidStrategy: 'LOWEST_COST_WITHOUT_CAP',
    bidAmount: 0,
    roasGoal: 0,
    attribution: '7c1v',
    customers: 'all',
    existingCustomersAudienceId: '',
    advantageAudience: false,
    startTime: '',
    endTime: '',
    placements: 'advantage',
    platforms: ['facebook', 'instagram'],
    positions: { facebook: ['feed', 'story', 'facebook_reels'], instagram: ['stream', 'story', 'reels'], messenger: [], audience_network: [] },
    narrowInterests: [],
    narrowItems: [],
    productSetId: ''
  },
  ad: {
    format: 'single',
    cta: 'SHOP_NOW',
    multiText: true,
    enhancements: Object.fromEntries(ENHANCEMENTS.map(([k]) => [k, false]))
  }
};

const pick = <T extends string>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);
const num = (v: unknown, d = 0, max = 1e8) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : d;
};
const strs = (v: unknown, max = 50) => (Array.isArray(v) ? v.map(String).map(s => s.trim()).filter(Boolean).slice(0, max) : []);
const id = (v: unknown) => (typeof v === 'string' && /^\d{3,25}$/.test(v.trim()) ? v.trim() : '');
const iso = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : '');

/** Anything (an old launch, a brand default, the screen) → complete settings with every field valid. */
export function normalizeSettings(raw: unknown, base: LaunchSettings = DEFAULT_SETTINGS): LaunchSettings {
  const r = (raw ?? {}) as { campaign?: Record<string, unknown>; adset?: Record<string, unknown>; ad?: Record<string, unknown> };
  const c = r.campaign ?? {};
  const s = r.adset ?? {};
  const a = r.ad ?? {};
  const bids = BID_STRATEGIES.map(([k]) => k);
  const platforms = strs(s.platforms).filter((p): p is Platform => (PLATFORMS as readonly string[]).includes(p));
  const posRaw = (s.positions ?? {}) as Record<string, unknown>;
  const positions = Object.fromEntries(
    PLATFORMS.map(p => [p, strs(posRaw[p] ?? base.adset.positions[p]).filter(x => POSITIONS[p].some(([k]) => k === x))])
  ) as Record<Platform, string[]>;
  const enh = (a.enhancements ?? {}) as Record<string, unknown>;
  return {
    campaign: {
      budgetMode: pick(c.budgetMode, ['abo', 'cbo'] as const, base.campaign.budgetMode),
      campaignBudget: num(c.campaignBudget, base.campaign.campaignBudget),
      bidStrategy: pick(c.bidStrategy, bids, base.campaign.bidStrategy),
      bidAmount: num(c.bidAmount, base.campaign.bidAmount, 1e6),
      roasGoal: num(c.roasGoal, base.campaign.roasGoal, 100),
      spendCap: num(c.spendCap, base.campaign.spendCap),
      specialCategories: strs(c.specialCategories ?? base.campaign.specialCategories).filter(x => SPECIAL_CATEGORIES.some(([k]) => k === x)),
      catalogId: c.catalogId === undefined ? base.campaign.catalogId : id(c.catalogId),
      multiAdvertiser: typeof c.multiAdvertiser === 'boolean' ? c.multiAdvertiser : base.campaign.multiAdvertiser
    },
    adset: {
      bidStrategy: pick(s.bidStrategy, bids, base.adset.bidStrategy),
      bidAmount: num(s.bidAmount, base.adset.bidAmount, 1e6),
      roasGoal: num(s.roasGoal, base.adset.roasGoal, 100),
      attribution: pick(s.attribution, ATTRIBUTIONS.map(([k]) => k), base.adset.attribution),
      customers: pick(s.customers, ['all', 'new'] as const, base.adset.customers),
      existingCustomersAudienceId: s.existingCustomersAudienceId === undefined ? base.adset.existingCustomersAudienceId : id(s.existingCustomersAudienceId),
      advantageAudience: typeof s.advantageAudience === 'boolean' ? s.advantageAudience : base.adset.advantageAudience,
      startTime: s.startTime === undefined ? base.adset.startTime : iso(s.startTime),
      endTime: s.endTime === undefined ? base.adset.endTime : iso(s.endTime),
      placements: pick(s.placements, ['advantage', 'manual'] as const, base.adset.placements),
      platforms: s.platforms === undefined ? base.adset.platforms : platforms,
      positions,
      narrowInterests: s.narrowInterests === undefined ? base.adset.narrowInterests : strs(s.narrowInterests, 25),
      narrowItems: s.narrowItems === undefined ? base.adset.narrowItems : cleanItems(s.narrowItems, 25),
      productSetId: s.productSetId === undefined ? base.adset.productSetId : id(s.productSetId)
    },
    ad: {
      format: pick(a.format, ['single', 'carousel'] as const, base.ad.format),
      cta: pick(a.cta, CTAS.map(([k]) => k), base.ad.cta),
      multiText: typeof a.multiText === 'boolean' ? a.multiText : base.ad.multiText,
      enhancements: Object.fromEntries(ENHANCEMENTS.map(([k]) => [k, typeof enh[k] === 'boolean' ? (enh[k] as boolean) : !!base.ad.enhancements[k]]))
    }
  };
}

/** Problems that stop a build, in plain words. */
export function settingsErrors(st: LaunchSettings, adsetCount: number): string[] {
  const e: string[] = [];
  const goal = (b: BidStrategy, amount: number, roas: number, where: string) => {
    if ((b === 'COST_CAP' || b === 'LOWEST_COST_WITH_BID_CAP') && !(amount >= 1)) e.push(`${where}: enter the ${b === 'COST_CAP' ? 'cost per result goal' : 'bid cap'} in ₹`);
    if (b === 'LOWEST_COST_WITH_MIN_ROAS' && !(roas > 0)) e.push(`${where}: enter the ROAS goal, like 2.5`);
  };
  if (st.campaign.budgetMode === 'cbo') {
    if (!(st.campaign.campaignBudget >= 89 * Math.max(1, adsetCount)))
      e.push(
        st.campaign.campaignBudget > 0
          ? `The campaign budget is ₹${st.campaign.campaignBudget} a day; Meta needs at least ₹${89 * Math.max(1, adsetCount)} for ${adsetCount} ad sets (about ₹89 each)`
          : `Enter the campaign daily budget (CBO); Meta needs at least ₹${89 * Math.max(1, adsetCount)} for ${adsetCount} ad sets`
      );
    goal(st.campaign.bidStrategy, st.campaign.bidAmount, st.campaign.roasGoal, 'Campaign');
  } else goal(st.adset.bidStrategy, st.adset.bidAmount, st.adset.roasGoal, 'Ad sets');
  if (st.campaign.spendCap && st.campaign.spendCap < 100) e.push('Campaign spending limit must be at least ₹100');
  if (st.adset.endTime && st.adset.startTime && Date.parse(st.adset.endTime) <= Date.parse(st.adset.startTime)) e.push('The end date is before the start date');
  if (st.adset.endTime && Date.parse(st.adset.endTime) < Date.now()) e.push('The end date has passed');
  if (st.adset.placements === 'manual') {
    if (!st.adset.platforms.length) e.push('Pick at least one platform for manual placements');
    for (const p of st.adset.platforms) if (!st.adset.positions[p]?.length) e.push(`Pick at least one ${p.replace('_', ' ')} placement`);
  }
  if (st.adset.customers === 'new' && !st.adset.existingCustomersAudienceId) e.push('"New customers only" needs your existing-customers audience id (Settings)');
  if (st.campaign.catalogId && !st.adset.productSetId) e.push('A catalog needs a product set id');
  return e;
}

/** Notes worth seeing before a build; never blocking. */
export function settingsWarnings(st: LaunchSettings, adsetCount = 0, perAdsetBudget = 0): string[] {
  const w: string[] = [];
  const goal = st.campaign.budgetMode === 'cbo' ? st.campaign : st.adset;
  const per = st.campaign.budgetMode === 'cbo' ? (adsetCount ? st.campaign.campaignBudget / adsetCount : 0) : perAdsetBudget;
  if (goal.bidStrategy === 'COST_CAP' && goal.bidAmount && per && per < goal.bidAmount) {
    w.push(`About ₹${Math.round(per)} a day per ad set is less than your ₹${goal.bidAmount} cost per purchase goal, so most ad sets can't get one sale a day; Meta may spend slowly. ${st.campaign.budgetMode === 'cbo' ? `₹${Math.ceil((goal.bidAmount * adsetCount) / 100) * 100} a day` : `₹${goal.bidAmount} per ad set`} would cover one sale a day each.`);
  }
  if (st.adset.advantageAudience) w.push('Advantage+ audience is on: age above the minimum, gender and interests become suggestions Meta may go beyond');
  const strat = st.campaign.budgetMode === 'cbo' ? st.campaign.bidStrategy : st.adset.bidStrategy;
  if (strat === 'COST_CAP') w.push('A cost per result goal can make Meta spend less than the budget if the goal is low');
  if (Object.values(st.ad.enhancements).some(Boolean)) w.push('Some Advantage+ creative edits are on; Meta may change how the ads look');
  return w;
}

const rupees = (n: number) => Math.round(n * 100);

/** The campaign's own fields for its budget mode. */
export function campaignFields(st: LaunchSettings) {
  const f: Record<string, unknown> = { special_ad_categories: st.campaign.specialCategories };
  if (st.campaign.budgetMode === 'cbo') {
    f.daily_budget = rupees(st.campaign.campaignBudget);
    f.bid_strategy = st.campaign.bidStrategy;
    if (st.campaign.bidStrategy === 'LOWEST_COST_WITH_MIN_ROAS') f.bid_constraints = { roas_average_floor: Math.round(st.campaign.roasGoal * 10000) };
  } else f.is_adset_budget_sharing_enabled = false;
  if (st.campaign.spendCap) f.spend_cap = rupees(st.campaign.spendCap);
  if (st.campaign.catalogId) f.promoted_object = { product_catalog_id: st.campaign.catalogId };
  return f;
}

/** Meta's attribution windows for the setting. */
export function attributionSpec(a: Attribution) {
  const click = a.startsWith('7c') ? 7 : 1;
  const spec: Array<{ event_type: string; window_days: number }> = [{ event_type: 'CLICK_THROUGH', window_days: click }];
  if (a.includes('ev')) spec.push({ event_type: 'ENGAGED_VIDEO_VIEW', window_days: 1 });
  if (a.endsWith('1v')) spec.push({ event_type: 'VIEW_THROUGH', window_days: 1 });
  return spec;
}

/**
 * The ad set fields the settings add on top of name, budget and targeting basics.
 * `targeting` is changed in place (Advantage+ audience, narrowing, placements, exclusions).
 */
export function adsetFields(st: LaunchSettings, targeting: Record<string, unknown>, narrow: TargetItem[]) {
  const f: Record<string, unknown> = { attribution_spec: attributionSpec(st.adset.attribution) };
  if (st.campaign.budgetMode === 'abo') {
    f.bid_strategy = st.adset.bidStrategy;
    if (st.adset.bidStrategy === 'COST_CAP' || st.adset.bidStrategy === 'LOWEST_COST_WITH_BID_CAP') f.bid_amount = rupees(st.adset.bidAmount);
    if (st.adset.bidStrategy === 'LOWEST_COST_WITH_MIN_ROAS') f.bid_constraints = { roas_average_floor: Math.round(st.adset.roasGoal * 10000) };
  } else if (st.campaign.bidStrategy === 'COST_CAP' || st.campaign.bidStrategy === 'LOWEST_COST_WITH_BID_CAP') {
    // Under a campaign budget Meta takes the goal amount on each ad set.
    f.bid_amount = rupees(st.campaign.bidAmount);
  }
  const roas = st.campaign.budgetMode === 'cbo' ? st.campaign.bidStrategy === 'LOWEST_COST_WITH_MIN_ROAS' : st.adset.bidStrategy === 'LOWEST_COST_WITH_MIN_ROAS';
  f.optimization_goal = roas ? 'VALUE' : 'OFFSITE_CONVERSIONS';
  if (st.adset.startTime) f.start_time = st.adset.startTime;
  if (st.adset.endTime) f.end_time = st.adset.endTime;

  targeting.targeting_automation = { advantage_audience: st.adset.advantageAudience ? 1 : 0 };
  if (st.adset.advantageAudience) {
    // Minimum age stays a hard limit (Meta allows up to 25); the rest become suggestions.
    const min = Number(targeting.age_min ?? 18);
    const max = Number(targeting.age_max ?? 65);
    targeting.age_min = Math.min(min, 25);
    targeting.age_max = 65;
    targeting.age_range = [min, max];
  }
  if (narrow.length) {
    const flex = Array.isArray(targeting.flexible_spec) ? (targeting.flexible_spec as unknown[]) : [];
    targeting.flexible_spec = [...flex, flexGroup(narrow)];
  }
  if (st.adset.customers === 'new' && st.adset.existingCustomersAudienceId) targeting.excluded_custom_audiences = [{ id: st.adset.existingCustomersAudienceId }];
  if (st.adset.placements === 'manual') {
    targeting.publisher_platforms = st.adset.platforms;
    for (const p of st.adset.platforms) {
      const key = p === 'audience_network' ? 'audience_network_positions' : `${p}_positions`;
      targeting[key] = st.adset.positions[p];
    }
  }
  return f;
}

/** Advantage+ creative switches as Meta's creative_features_spec. */
export function creativeFeatures(st: LaunchSettings) {
  return Object.fromEntries(ENHANCEMENTS.map(([k]) => [k, { enroll_status: st.ad.enhancements[k] ? 'OPT_IN' : 'OPT_OUT' }]));
}

/** Which switches Meta saved differently from what was asked (read back after a build). */
export function enhancementDiff(asked: LaunchSettings, saved: unknown): string[] {
  const spec = ((saved as { creative_features_spec?: Record<string, { enroll_status?: string }> })?.creative_features_spec ?? {}) as Record<string, { enroll_status?: string }>;
  const out: string[] = [];
  for (const [k, label] of ENHANCEMENTS) {
    const got = spec[k]?.enroll_status;
    if (!got) continue;
    const want = asked.ad.enhancements[k] ? 'OPT_IN' : 'OPT_OUT';
    if (got !== want) out.push(`${label}: asked ${want === 'OPT_IN' ? 'on' : 'off'}, Meta saved ${got === 'OPT_IN' ? 'on' : 'off'}`);
  }
  for (const k of Object.keys(spec)) if (!ENHANCEMENTS.some(([e]) => e === k) && spec[k]?.enroll_status === 'OPT_IN') out.push(`${k}: Meta turned this on by itself`);
  return out;
}

/** Up to 5 distinct texts of each kind for one ad. */
export function textOptions(copies: Array<{ primaryText: string; headline: string; description: string }>, max = 5) {
  const uniq = (list: string[]) => Array.from(new Set(list.map(s => s.trim()).filter(Boolean))).slice(0, max);
  return {
    bodies: uniq(copies.map(c => c.primaryText)),
    titles: uniq(copies.map(c => c.headline)),
    descriptions: uniq(copies.map(c => c.description))
  };
}

const squash = (x: string) => x.toLowerCase().replace(/[^a-z]/g, '');

/**
 * Meta retires placements from time to time and then refuses any ad set that names one
 * ("IG Explore placement is deprecated…", "Facebook video feeds placement is deprecated…").
 * Given such a refusal, returns the settings without that placement, so the tool can retry by
 * itself. If the placement can't be matched, it falls back to Advantage+ placements.
 * Returns null when the message is not about a retired placement.
 */
export function dropDeprecatedPlacement(st: LaunchSettings, msg: string): { settings: LaunchSettings; dropped: string } | null {
  const m = msg.match(/([A-Za-z][A-Za-z +_-]{1,60}?)\s+placements?\s+(is|are)\s+(deprecated|no longer|not supported)/i);
  if (!m || st.adset.placements !== 'manual') return null;
  const words = m[1].trim().replace(/^the\s+/i, '');
  const platform: Platform | null = /^(ig|instagram)\b/i.test(words) ? 'instagram' : /^(fb|facebook)\b/i.test(words) ? 'facebook' : /^messenger\b/i.test(words) ? 'messenger' : /^audience/i.test(words) ? 'audience_network' : null;
  const rest = squash(words.replace(/^(ig|instagram|fb|facebook|messenger|audience network)\b/i, ''));
  const next = structuredClone(st);
  const hits: string[] = [];
  for (const p of platform ? [platform] : PLATFORMS) {
    const keep = next.adset.positions[p].filter(k => {
      const label = POSITIONS[p].find(([x]) => x === k)?.[1] ?? k;
      const hit = rest.length >= 3 && (squash(k).includes(rest) || squash(label).includes(rest));
      if (hit) hits.push(`${p === 'instagram' ? 'Instagram' : p === 'facebook' ? 'Facebook' : p} ${label}`);
      return !hit;
    });
    next.adset.positions[p] = keep;
  }
  if (!hits.length) {
    next.adset.placements = 'advantage';
    return { settings: next, dropped: `${words} (switched to Advantage+ placements)` };
  }
  return { settings: next, dropped: hits.join(', ') };
}

/** The cost per purchase goal (or bid cap) the launch aims at, in ₹; 0 when it has none. */
export function costGoal(st: LaunchSettings): number {
  const c = st.campaign.budgetMode === 'cbo' ? st.campaign : st.adset;
  return c.bidStrategy === 'COST_CAP' || c.bidStrategy === 'LOWEST_COST_WITH_BID_CAP' ? c.bidAmount || 0 : 0;
}

/**
 * Budget helper: how many ad sets a daily budget can carry at the cost per purchase goal.
 * One sale a day per ad set is the floor; about 7 a day (50 a week) is what Meta needs to finish learning.
 */
export function budgetAdvice(total: number, adsets: number, goal: number): { tone: 'ok' | 'warn'; lines: string[] } | null {
  if (!(total > 0) || !(adsets > 0)) return null;
  const per = Math.floor(total / adsets);
  const rs = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
  if (!(goal > 0)) return { tone: 'ok', lines: [`${rs(per)} a day per ad set. Set a cost per purchase goal to see how many sales that can buy.`] };
  const carry = Math.max(1, Math.floor(total / goal));
  const lines: string[] = [];
  if (per >= goal) {
    lines.push(`${rs(per)} a day per ad set: about ${(per / goal).toFixed(1)} sales a day each at your ${rs(goal)} goal.`);
    if (per < goal * 7) lines.push(`Meta learns fastest at about 50 sales a week per ad set (${rs(goal * 7)} a day each). ${rs(total)} carries ${Math.max(1, Math.floor(total / (goal * 7)))} ad set(s) at that pace.`);
    return { tone: 'ok', lines };
  }
  lines.push(`${rs(per)} a day per ad set is less than your ${rs(goal)} goal, so most ad sets can't get one sale a day.`);
  lines.push(`${rs(total)} carries about ${carry} ad set(s) at one sale a day each, or ${rs(goal * adsets)} a day keeps all ${adsets}.`);
  return { tone: 'warn', lines };
}

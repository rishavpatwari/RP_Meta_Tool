import type { LaunchSettings, TargetItem } from '@/lib/launch/settings';
import type { DateRange, Level, Metrics } from '../report/metrics';
import type { AdPlacement } from '../report/attribution';
import type { AccountFunds } from '../report/funds';
/**
 * One interface, two implementations:
 *  - DemoProvider: a pretend Meta account kept in our own database. Nothing leaves the server.
 *  - LiveProvider: the real Meta Marketing API.
 * Every object either one creates is PAUSED. Switching ads on is never done by the launch.
 */

export type AccountCtx = {
  /** Meta ad account number, without act_ */
  accountId: string;
  token: string | null;
  pageId: string | null;
  instagramId: string | null;
  pixelId: string | null;
};

export type GeoSpec = {
  /** Country codes, e.g. ["IN"] (used when no states or pincodes are given) */
  countries: string[];
  /** Meta region keys for Indian states */
  regions: string[];
  /** Pincodes, sent as IN:<pin> */
  pincodes: string[];
};

export type CampaignSpec = { name: string; objective: 'OUTCOME_SALES'; settings?: LaunchSettings };

export type AdSetSpec = {
  name: string;
  campaignId: string;
  /** Rupees per day */
  dailyBudget: number;
  geo: GeoSpec;
  ageMin: number;
  ageMax: number;
  gender: 'all' | 'male' | 'female';
  /** Interest ids from resolveInterests */
  interests: Array<{ id: string; name: string }>;
  /** Exact behaviours, demographics or interests picked in the targeting picker (same OR group as interests) */
  items?: TargetItem[];
  /** "Narrow further": people must also match one of these */
  narrow?: TargetItem[];
  settings?: LaunchSettings;
};

export type AdSpec = {
  name: string;
  adsetId: string;
  imageHash: string;
  link: string;
  urlTags: string;
  primaryText: string;
  headline: string;
  description: string;
  cta: string;
  /** Extra text options (up to 5 each, the first is the same as above) */
  texts?: { bodies: string[]; titles: string[]; descriptions: string[] };
  /** Carousel: one card per image, in order (the first is imageHash) */
  cards?: Array<{ imageHash: string; headline?: string; description?: string }>;
  settings?: LaunchSettings;
};

export type DatePreset = 'today' | 'yesterday' | 'last_3d' | 'last_7d' | 'last_14d' | 'last_30d';

export type AdInsight = {
  id: string;
  name: string;
  adsetId: string;
  adsetName: string;
  campaignName: string;
  spend: number;
  purchases: number;
  impressions: number;
  linkClicks: number;
  /** link CTR in percent; null when Meta has none */
  ctr: number | null;
};

export type AdsetInsight = {
  id: string;
  name: string;
  status: string;
  /** rupees; null for campaign-budget ad sets */
  dailyBudget: number | null;
  spend: number;
  spendToday: number;
  purchases: number;
};

export type ResolvedInterest = { keyword: string; id: string | null; name: string | null };

/** One campaign, ad set or ad with its numbers for the chosen days. */
export type ReportRow = {
  level: Level;
  id: string;
  name: string;
  status: string;
  campaignId: string;
  campaignName: string;
  adsetId: string | null;
  adsetName: string | null;
  /** rupees per day; ad sets (or campaigns with a campaign budget) only */
  dailyBudget: number | null;
  m: Metrics;
  /** when the object was made in Meta (ISO), if known */
  createdTime?: string | null;
  /** ad sets: Meta's learning phase */
  learning?: 'learning' | 'limited' | 'done' | null;
  /** ad sets: bid strategy, bid cap in rupees, or minimum ROAS goal */
  bid?: { strategy: string | null; amount: number | null; roasFloor: number | null } | null;
  /** ads: small picture of the creative */
  thumbnail?: string | null;
};

/** One campaign's (or ad set's) numbers on one day (India time). */
export type DailyRow = { date: string; campaignId: string; adsetId?: string | null; m: Metrics };

export const BREAKDOWNS = [
  ['age', 'Age'],
  ['gender', 'Gender'],
  ['age_gender', 'Age and gender'],
  ['placement', 'Placement'],
  ['platform', 'Facebook or Instagram'],
  ['region', 'State / region'],
  ['device', 'Device'],
  ['hour', 'Hour of day']
] as const;
export type BreakdownKind = (typeof BREAKDOWNS)[number][0];

/** One campaign's numbers for one slice (an age group, a placement, a state, an hour). */
export type BreakdownRow = { campaignId: string; key: string; m: Metrics };

export type AccessReport = {
  ok: boolean;
  problems: string[];
  /** What the token could read, shown so the person can check it is the right account and Page. */
  found: { account?: string; currency?: string; page?: string; instagram?: string; pixel?: string };
};

export interface AdsProvider {
  readonly mode: 'demo' | 'live';
  /** Read-only check that the token can reach the account, Page, Instagram account and pixel. */
  checkAccess(acct: AccountCtx): Promise<AccessReport>;
  resolveInterests(acct: AccountCtx, keywords: string[]): Promise<ResolvedInterest[]>;
  uploadImage(acct: AccountCtx, data: Buffer, fileName: string): Promise<string>;
  createCampaign(acct: AccountCtx, spec: CampaignSpec, opts?: { validateOnly?: boolean }): Promise<string>;
  createAdSet(acct: AccountCtx, spec: AdSetSpec, opts?: { validateOnly?: boolean }): Promise<string>;
  /** Makes the creative and the ad (both paused). Returns both ids. */
  createAd(acct: AccountCtx, spec: AdSpec): Promise<{ creativeId: string; adId: string; note?: string }>;
  /** Read-only: the Advantage+ creative switches Meta actually saved on a creative. */
  creativeFeaturesOf(acct: AccountCtx, creativeId: string): Promise<unknown>;
  /** Read-only: Meta's estimate of how many people a targeting reaches. */
  reachEstimate(acct: AccountCtx, spec: AdSetSpec): Promise<{ lower: number; upper: number } | null>;
  /** Read-only: Meta interests matching a word. */
  searchInterests(acct: AccountCtx, q: string): Promise<Array<{ id: string; name: string; size: number | null; path: string }>>;
  /** Read-only: Meta's detailed targeting (interests, behaviours, demographics) matching a word. */
  targetingSearch(acct: AccountCtx, q: string): Promise<TargetItem[]>;
  /** Read-only: Meta's detailed targeting tree, for browsing by category. */
  targetingBrowse(acct: AccountCtx): Promise<TargetItem[]>;
  /** Read-only: interests Meta suggests next to the ones picked. */
  targetingSuggestions(acct: AccountCtx, names: string[]): Promise<TargetItem[]>;
  /** Read-only: campaigns, ad sets or ads with their numbers (rows with no spend included when the object exists). */
  report(acct: AccountCtx, opts: { level: Level; range: DateRange; purchaseAction: string | null }): Promise<ReportRow[]>;
  /** Read-only: each campaign's numbers per day, for the charts. */
  daily(acct: AccountCtx, opts: { range: DateRange; purchaseAction: string | null; level?: 'campaign' | 'adset' }): Promise<DailyRow[]>;
  /** Read-only: numbers split by age, gender, placement, region, device or hour, per campaign. */
  breakdown(acct: AccountCtx, opts: { range: DateRange; purchaseAction: string | null; kind: BreakdownKind }): Promise<BreakdownRow[]>;
  /** Read-only: the Facebook Page and Instagram account each ad runs from, to tell brands apart in a shared account. */
  placements(acct: AccountCtx): Promise<AdPlacement[]>;
  /** Read-only: balance, amount due and spending limit. */
  funds(acct: AccountCtx, fallbackName: string): Promise<AccountFunds>;
  /** Read-only: older dashboard numbers (kept for the wastage rules). */
  insights(acct: AccountCtx, opts: { datePreset: DatePreset; purchaseAction: string | null }): Promise<{ ads: AdInsight[]; adsets: AdsetInsight[] }>;
}

export class MetaError extends Error {
  code?: number;
  subcode?: number;
  retryable: boolean;
  constructor(message: string, opts: { code?: number; subcode?: number; retryable?: boolean } = {}) {
    super(message);
    this.code = opts.code;
    this.subcode = opts.subcode;
    this.retryable = !!opts.retryable;
  }
}

/** Meta's region keys for Indian states (from Meta's location search; also used by meta-unified-studio). */
export const IN_REGION_KEYS: Record<string, string> = {
  'Andhra Pradesh': '1724',
  Telangana: '4100',
  'Uttar Pradesh': '1754',
  Maharashtra: '1735',
  'Tamil Nadu': '1744',
  Karnataka: '1738',
  Kerala: '1733',
  Gujarat: '1729',
  Rajasthan: '1743',
  'Madhya Pradesh': '1753',
  Bihar: '1752',
  Odisha: '1740',
  Punjab: '1742',
  Haryana: '1730',
  Assam: '1725',
  'West Bengal': '1746',
  Delhi: '1728',
  'Jammu and Kashmir': '1732',
  Chandigarh: '1726',
  Jharkhand: '1756',
  Chhattisgarh: '1755',
  Uttarakhand: '1757',
  Goa: '1751',
  'Himachal Pradesh': '1731'
};

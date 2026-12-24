import { cleanItems, normalizeSettings, settingsErrors, settingsWarnings, textOptions, type LaunchSettings, type TargetItem } from './settings';
import type { LaunchInput, LaunchMap, LaunchRowInput } from '@/db/schema';
import { IN_REGION_KEYS, type GeoSpec } from '../meta/types';

/**
 * Pure launch planner: given the launch form and the brand's APPROVED assets and copy, decide every
 * ad set and ad, with errors (block the build) and warnings (shown, never blocking).
 * No database, no Meta: unit-tested in tests/plan.test.ts.
 */

export type PlanProduct = {
  id: string;
  title: string;
  handle: string;
  adCode: string | null;
  onlineUrl: string | null;
  advertise: boolean;
  removed: boolean;
};
export type PlanAsset = {
  id: string;
  productId: string | null;
  language: string | null;
  kind: 'image' | 'video';
  aspect: string;
  sha256: string;
  title: string;
  storageKey: string;
  route?: string | null;
};
export type PlanCopy = {
  id: string;
  productId: string | null;
  language: string;
  primaryText: string;
  headline: string;
  description: string;
  cta: string;
};
export type PlanInterestGroup = { id: string; name: string; keywords: string[]; items?: TargetItem[] };

export type PlanContext = {
  brandCode: string;
  /** The brand's saved launch defaults (raw; normalized here) */
  launchDefaults?: unknown;
  products: Map<string, PlanProduct>;
  assets: PlanAsset[];
  copies: PlanCopy[];
  interestGroups: Map<string, PlanInterestGroup>;
  map?: LaunchMap;
};

export type PlannedAd = {
  key: string;
  n: number;
  name: string;
  asset: PlanAsset;
  copy: PlanCopy;
  /** Carousel: every card's image in order (the first is `asset`) */
  cards?: PlanAsset[];
  /** Up to 5 of each text, shown together on the ad */
  texts: { bodies: string[]; titles: string[]; descriptions: string[] };
  built: boolean;
};

export type PlannedRow = {
  key: string;
  name: string;
  input: LaunchRowInput;
  productTitle: string;
  link: string | null;
  geo: GeoSpec;
  geoLabel: string;
  interestGroup: PlanInterestGroup | null;
  errors: string[];
  warnings: string[];
  requested: number;
  available: number;
  shortfall: number;
  ads: PlannedAd[];
  built: boolean;
};

export type LaunchPlan = {
  campaignName: string;
  campaignErrors: string[];
  campaignWarnings: string[];
  settings: LaunchSettings;
  rows: PlannedRow[];
  counts: { adsets: number; ads: number; alreadyBuilt: number };
  buildable: boolean;
};

const ASPECT_ORDER: Record<string, number> = { '4:5': 0, '1:1': 1, other: 2, '9:16': 3 };
const PIN = /^[1-9]\d{5}$/;

export function adsetName(code: string, product: PlanProduct, language: string, geoLabel: string, ig: string | null) {
  const p = (product.adCode || product.handle.replace(/-/g, ' ').slice(0, 24)).toUpperCase();
  return [code, p, language, geoLabel, ig || 'Broad'].join(' | ');
}

export function geoFor(row: LaunchRowInput): { geo: GeoSpec; label: string; errors: string[] } {
  const errors: string[] = [];
  const regions: string[] = [];
  for (const s of row.states) {
    const key = IN_REGION_KEYS[s];
    if (key) regions.push(key);
    else errors.push(`Unknown state "${s}"`);
  }
  const bad = row.pincodes.filter(p => !PIN.test(p));
  if (bad.length) errors.push(`Not valid pincodes: ${bad.slice(0, 5).join(', ')}${bad.length > 5 ? '\u2026' : ''}`);
  const pins = row.pincodes.filter(p => PIN.test(p));
  const label = pins.length ? `${pins.length} pincodes` : row.states.length ? row.states.join('+') : 'India';
  return { geo: { countries: regions.length || pins.length ? [] : ['IN'], regions, pincodes: pins }, label, errors };
}

/** Approved images for this product and language, best first, each distinct file once. */
export function pickAssets(row: LaunchRowInput, assets: PlanAsset[]) {
  const seen = new Set<string>();
  const notes: string[] = [];
  const eligible = assets
    .filter(a => a.productId === row.productId && (a.language === row.language || a.language === null))
    .filter(a => !row.route || a.route === row.route)
    .sort((a, b) => {
      const lang = Number(b.language === row.language) - Number(a.language === row.language);
      if (lang) return lang;
      return (ASPECT_ORDER[a.aspect] ?? 2) - (ASPECT_ORDER[b.aspect] ?? 2);
    });
  const picked: PlanAsset[] = [];
  let videos = 0;
  for (const a of eligible) {
    if (a.kind !== 'image') {
      videos++;
      continue;
    }
    if (seen.has(a.sha256)) continue;
    seen.add(a.sha256);
    picked.push(a);
  }
  if (videos) notes.push(`${videos} approved video(s) skipped: video ads come in a later step`);
  if (row.route && !picked.length) notes.push(`No approved images from the route "${row.route}" for this product and language`);
  return { picked, notes };
}

export function planLaunch(input: LaunchInput, ctx: PlanContext): LaunchPlan {
  const map = ctx.map ?? { adsets: {}, ads: {}, creatives: {}, images: {} };
  const campaignErrors: string[] = [];
  // Campaign names start with the brand code, so a shared ad account can still be split by brand.
  const settings = normalizeSettings(input.settings, normalizeSettings(ctx.launchDefaults));
  const cbo = settings.campaign.budgetMode === 'cbo';
  // Under CBO with no campaign budget typed, the ad set budgets add up to the campaign's.
  if (cbo && !(settings.campaign.campaignBudget > 0)) settings.campaign.campaignBudget = input.rows.reduce((n, r) => n + (r.dailyBudget || 0), 0);
  const typed = input.campaignName.trim();
  const campaignName = !typed || typed.toUpperCase().startsWith(`${ctx.brandCode.toUpperCase()} `) ? typed : `${ctx.brandCode} | ${typed}`;
  if (!campaignName) campaignErrors.push('Give the campaign a name');
  if (!input.rows.length) campaignErrors.push('Add at least one ad set');
  if (input.rows.length > 50) campaignErrors.push('At most 50 ad sets per launch');
  campaignErrors.push(...settingsErrors(settings, input.rows.length));
  const perAdset = input.rows.length ? input.rows.reduce((n, r) => n + (r.dailyBudget || 0), 0) / input.rows.length : 0;
  const campaignWarnings = settingsWarnings(settings, input.rows.length, perAdset);

  const usedNames = new Set<string>();
  const rows: PlannedRow[] = input.rows.map(r => {
    const errors: string[] = [];
    const warnings: string[] = [];
    const product = ctx.products.get(r.productId);
    const { geo, label, errors: geoErrors } = geoFor(r);
    errors.push(...geoErrors);
    const pickedTargets = cleanItems(r.items);
    // Targeting picked in the detailed targeting picker wins over the interest group.
    const ig = pickedTargets.length
      ? { id: 'picked', name: pickedTargets.length === 1 ? pickedTargets[0].name : `${pickedTargets[0].name} +${pickedTargets.length - 1}`, keywords: [], items: pickedTargets }
      : r.interestGroupId
        ? ctx.interestGroups.get(r.interestGroupId) ?? null
        : null;
    if (!pickedTargets.length && r.interestGroupId && !ig) errors.push('The interest group was removed');
    if (!product) {
      return {
        key: r.key, name: '(no product)', input: r, productTitle: '', link: null, geo, geoLabel: label, interestGroup: ig,
        errors: ['Pick a product'], warnings, requested: r.adsCount, available: 0, shortfall: r.adsCount, ads: [], built: !!map.adsets[r.key]
      };
    }
    if (product.removed) errors.push('This product is no longer in Shopify');
    if (!product.advertise) warnings.push('Note only: this product is not marked "Advertise" on the Products tab (launching marks it)');
    const link = product.onlineUrl && /^https:\/\//.test(product.onlineUrl) ? product.onlineUrl : null;
    if (!link) errors.push('The product has no https store link (is it published on the online store?)');
    if (!cbo && !(r.dailyBudget >= 89)) errors.push('Daily budget must be at least \u20b989');
    if (r.ageMin < 18 || r.ageMax > 65 || r.ageMin > r.ageMax) errors.push('Age must be between 18 and 65');
    if (!(r.adsCount >= 1 && r.adsCount <= 10)) errors.push('Ads per ad set must be 1 to 10');

    let name = adsetName(ctx.brandCode, product, r.language, label, ig?.name ?? null);
    // A folder-made ad set carries its folder (theme) name, so Ads Manager shows which theme it is.
    if (r.route && !name.toLowerCase().includes(r.route.toLowerCase())) name = `${name} | ${r.route.slice(0, 40)}`;
    if (usedNames.has(name)) name = `${name} | ${r.key.slice(0, 4)}`;
    usedNames.add(name);

    const { picked, notes } = pickAssets(r, ctx.assets);
    warnings.push(...notes);
    if (picked.some(a => a.aspect === '9:16')) warnings.push('Some images are 9:16; they suit stories more than the feed');
    const pinned = r.copyId ? ctx.copies.filter(c => c.id === r.copyId) : [];
    if (r.copyId && !pinned.length) errors.push('The chosen ad copy is no longer approved');
    const copies = r.copyId ? pinned : ctx.copies.filter(c => c.language === r.language && (c.productId === r.productId || c.productId === null));
    copies.sort((a, b) => Number(b.productId === r.productId) - Number(a.productId === r.productId));
    if (!copies.length) errors.push(`No approved ${r.language} copy for this product yet`);
    if (!picked.length) errors.push(`No approved images for this product in ${r.language} (or without a language) yet`);

    const take = picked.slice(0, Math.max(0, Math.min(10, r.adsCount)));
    const carousel = settings.ad.format === 'carousel';
    const shortfall = carousel ? 0 : Math.max(0, r.adsCount - take.length);
    if (shortfall && picked.length) warnings.push(`Only ${take.length} different approved image(s); ${shortfall} fewer ad(s) than asked. Images are never repeated in one ad set.`);
    if (carousel && take.length < 2 && picked.length) errors.push('A carousel needs at least 2 images in the folder');
    // Several texts on one ad: every approved text for the product, up to 5 of each kind.
    const options = (first: PlanCopy) => (settings.ad.multiText ? textOptions([first, ...copies.filter(c => c !== first)]) : textOptions([first], 1));
    const routeTag = (a: PlanAsset) => (a.route ? ` | R:${a.route.slice(0, 40)}` : '');
    const ads: PlannedAd[] = !copies.length
      ? []
      : carousel
        ? take.length >= 2
          ? [{ key: `${r.key}#carousel`, n: 1, name: `${name} | Carousel${routeTag(take[0])}`, asset: take[0], cards: take, copy: copies[0], texts: options(copies[0]), built: !!map.ads[`${r.key}#carousel`] }]
          : []
        : take.map((asset, i) => {
            const key = `${r.key}#${asset.sha256.slice(0, 16)}`;
            // The route goes in the ad name too, so Ads Manager and the dashboard can compare routes.
            const copy = copies[i % copies.length];
            return { key, n: i + 1, name: `${name} | #${i + 1}${routeTag(asset)}`, asset, copy, texts: options(copy), built: !!map.ads[key] };
          });

    return {
      key: r.key, name, input: r, productTitle: product.title, link, geo, geoLabel: label, interestGroup: ig,
      errors, warnings, requested: r.adsCount, available: picked.length, shortfall, ads, built: !!map.adsets[r.key]
    };
  });

  const ads = rows.reduce((n, r) => n + r.ads.length, 0);
  const alreadyBuilt = rows.reduce((n, r) => n + r.ads.filter(a => a.built).length, 0);
  return {
    campaignName,
    campaignErrors,
    campaignWarnings,
    settings,
    rows,
    counts: { adsets: rows.length, ads, alreadyBuilt },
    buildable: campaignErrors.length === 0 && rows.length > 0 && rows.every(r => r.errors.length === 0)
  };
}

export function newRow(key: string, productId = '', language = 'English'): LaunchRowInput {
  return { key, productId, language, interestGroupId: null, states: [], pincodes: [], dailyBudget: 300, adsCount: 4, ageMin: 25, ageMax: 60, gender: 'all' };
}

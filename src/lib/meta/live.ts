import { MetaError, type BreakdownKind, type BreakdownRow, type AccessReport, type AdInsight, type AdsetInsight, type DailyRow, type DatePreset, type AccountCtx, type AdsProvider, type AdSetSpec, type AdSpec, type CampaignSpec, type GeoSpec, type ReportRow, type ResolvedInterest } from './types';
import { refreshing } from '@/lib/report/stored';
import { metricsFromInsight, type DateRange, type Level } from '../report/metrics';
import type { AdPlacement } from '../report/attribution';
import { fundsFromMeta } from '../report/funds';

import { purchasesFrom } from '../rules/wastage';
import { adsetFields, campaignFields, cleanItems, creativeFeatures, flexGroup, TARGET_TYPES, type TargetItem } from '../launch/settings';

const API_VERSION = process.env.META_API_VERSION || 'v23.0';
const BASE = process.env.META_GRAPH_URL || `https://graph.facebook.com/${API_VERSION}`;

type J = Record<string, unknown>;

/** Meta's automatic creative edits we keep off, as the old tools did (each can be turned on later per brand). */
const CREATIVE_FEATURES_OFF = ['image_touchups', 'image_templates', 'text_optimizations', 'image_uncrop', 'add_text_overlay', 'product_extensions'];

export function geoToMeta(geo: GeoSpec): J {
  const g: J = {};
  if (geo.pincodes.length) g.zips = geo.pincodes.map(p => ({ key: `IN:${p}` }));
  if (geo.regions.length) g.regions = geo.regions.map(key => ({ key }));
  if (!geo.pincodes.length && !geo.regions.length) g.countries = geo.countries.length ? geo.countries : ['IN'];
  return g;
}

/** Meta's date parameters for a range. */
export function rangeParams(range: DateRange): J {
  return 'since' in range ? { time_range: { since: range.since, until: range.until } } : { date_preset: range.preset };
}

/** Meta reports how much of the account's request allowance is used; above 80% the sync slows down. */
let slowUntil = 0;
export function noteUsage(...headers: Array<string | null>) {
  for (const h of headers) {
    if (!h) continue;
    try {
      const j = JSON.parse(h) as unknown;
      const list: Array<Record<string, number>> = Array.isArray(j) ? (j as Array<Record<string, number>>) : Object.values(j as Record<string, unknown>).flat() as Array<Record<string, number>>;
      for (const u of Array.isArray(list) ? list : [list]) {
        const pct = Math.max(Number(u.call_count ?? 0), Number(u.total_time ?? 0), Number(u.total_cputime ?? 0), Number(u.acc_id_util_pct ?? 0));
        const regain = Number(u.estimated_time_to_regain_access ?? 0);
        if (regain > 0) slowUntil = Math.max(slowUntil, Date.now() + regain * 60_000);
        else if (pct >= 90) slowUntil = Math.max(slowUntil, Date.now() + 60_000);
        else if (pct >= 80) slowUntil = Math.max(slowUntil, Date.now() + 15_000);
      }
    } catch {
      /* not JSON: ignore */
    }
  }
}

const INSIGHT_FIELDS = 'campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,spend,impressions,reach,inline_link_clicks,actions,action_values';

/** A short memory of report answers, so moving between dashboard views doesn't ask Meta the same thing again. */
const cache = new Map<string, { at: number; value: unknown }>();
const CACHE_MS = 60_000;
async function cached<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && !refreshing() && Date.now() - hit.at < CACHE_MS) return hit.value as Promise<T>;
  // Keep the promise itself, so parts of one page asking the same thing share one Meta call.
  const value = fn();
  cache.set(key, { at: Date.now(), value });
  value.catch(() => cache.delete(key));
  if (cache.size > 200) cache.delete(cache.keys().next().value as string);
  return value;
}

export function adsetBody(spec: AdSetSpec, acct: AccountCtx): J {
  const targeting: J = {
    geo_locations: geoToMeta(spec.geo),
    age_min: spec.ageMin,
    age_max: spec.ageMax,
    targeting_automation: { advantage_audience: 0 }
  };
  if (spec.gender === 'male') targeting.genders = [1];
  if (spec.gender === 'female') targeting.genders = [2];
  const first: TargetItem[] = [...spec.interests.map(i => ({ id: i.id, name: i.name, type: 'interests' as const })), ...(spec.items ?? [])];
  if (first.length) targeting.flexible_spec = [flexGroup(first)];
  const body: J = {
    name: spec.name.slice(0, 200),
    campaign_id: spec.campaignId,
    status: 'PAUSED',
    billing_event: 'IMPRESSIONS',
    bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
    optimization_goal: 'OFFSITE_CONVERSIONS',
    targeting,
    attribution_spec: [
      { event_type: 'CLICK_THROUGH', window_days: 7 },
      { event_type: 'VIEW_THROUGH', window_days: 1 }
    ]
  };
  const cbo = spec.settings?.campaign.budgetMode === 'cbo';
  // Under a campaign budget (CBO) the ad sets carry no budget and no strategy of their own.
  if (!cbo) body.daily_budget = Math.round(spec.dailyBudget * 100);
  if (spec.settings) {
    if (cbo) delete body.bid_strategy;
    Object.assign(body, adsetFields(spec.settings, targeting, spec.narrow ?? []));
  } else if (spec.narrow?.length) {
    targeting.flexible_spec = [...((targeting.flexible_spec as unknown[]) ?? []), flexGroup(spec.narrow)];
  }
  if (acct.pixelId) body.promoted_object = { pixel_id: acct.pixelId, custom_event_type: 'PURCHASE' };
  if (spec.settings?.campaign.catalogId && spec.settings.adset.productSetId) {
    body.promoted_object = { ...(body.promoted_object as J), product_set_id: spec.settings.adset.productSetId };
  }
  return body;
}

export function creativeBody(spec: AdSpec, acct: AccountCtx): J {
  const cta = spec.settings?.ad.cta || spec.cta || 'ORDER_NOW';
  const oss: J = { page_id: acct.pageId };
  const texts = spec.texts;
  const multi = !!spec.settings?.ad.multiText && !!texts && (texts.bodies.length > 1 || texts.titles.length > 1 || texts.descriptions.length > 1) && !spec.cards?.length;
  let assetFeed: J | null = null;
  if (spec.cards?.length) {
    // Carousel: one card per image, all linking to the product page.
    oss.link_data = {
      link: spec.link,
      message: spec.primaryText,
      child_attachments: spec.cards.slice(0, 10).map(c => ({ image_hash: c.imageHash, link: spec.link, name: c.headline ?? spec.headline, description: c.description ?? spec.description, call_to_action: { type: cta, value: { link: spec.link } } })),
      multi_share_optimized: true,
      multi_share_end_card: false,
      call_to_action: { type: cta, value: { link: spec.link } }
    };
  } else if (multi) {
    // Several primary texts, headlines and descriptions on one ad; Meta mixes them per person.
    assetFeed = {
      images: [{ hash: spec.imageHash }],
      bodies: texts!.bodies.map(text => ({ text })),
      titles: texts!.titles.map(text => ({ text })),
      ...(() => {
        const d = (texts!.descriptions.length ? texts!.descriptions : [spec.description]).filter(Boolean);
        return d.length ? { descriptions: d.map(text => ({ text })) } : {};
      })(),
      link_urls: [{ website_url: spec.link }],
      call_to_action_types: [cta],
      ad_formats: ['SINGLE_IMAGE'],
      optimization_type: 'DEGREES_OF_FREEDOM'
    };
  } else {
    oss.link_data = {
      image_hash: spec.imageHash,
      link: spec.link,
      message: spec.primaryText,
      name: spec.headline,
      description: spec.description,
      call_to_action: { type: cta, value: { link: spec.link } }
    };
  }
  if (acct.instagramId) oss.instagram_user_id = acct.instagramId;
  const features = spec.settings ? creativeFeatures(spec.settings) : Object.fromEntries(CREATIVE_FEATURES_OFF.map(f => [f, { enroll_status: 'OPT_OUT' }]));
  const body: J = {
    name: `${spec.name} creative`.slice(0, 100),
    object_story_spec: oss,
    contextual_multi_ads: { enroll_status: spec.settings?.campaign.multiAdvertiser ? 'OPT_IN' : 'OPT_OUT' },
    degrees_of_freedom_spec: { creative_features_spec: features }
  };
  if (assetFeed) body.asset_feed_spec = assetFeed;
  if (spec.urlTags) body.url_tags = spec.urlTags;
  return body;
}

/**
 * The Meta interest that really means the word: the same name (ignoring Meta's "(topic)" tag),
 * or a name that starts with it, never a company or manufacturer page. A loose match like
 * "Nutrition" → "Vegan nutrition" is left out, so Check can say so instead of targeting the wrong people.
 */
export function pickInterest(word: string, list: Array<{ id: string; name: string; path?: string[]; topic?: string; audience_size_lower_bound?: number }>) {
  const k = word.trim().toLowerCase();
  const base = (n: string) => n.replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase();
  const corporate = (x: { name: string; path?: string[]; topic?: string }) => /\((manufacturer|company|brand|business|website|magazine|tv show|band|musician|film)\)$/i.test(x.name) || /business and industry/i.test((x.path ?? []).join('>') + (x.topic ?? ''));
  let best: (typeof list)[number] | null = null;
  let bestScore = 0;
  for (const x of list) {
    const b = base(x.name);
    let score = b === k ? 10 : b.startsWith(`${k} `) || b.startsWith(k) ? 5 : 0;
    if (!score || corporate(x)) continue;
    score += Math.min(1, (x.audience_size_lower_bound ?? 0) / 1e8);
    if (score > bestScore) {
      best = x;
      bestScore = score;
    }
  }
  return best;
}

/** Meta's targeting answers → items, keeping only the kinds a flexible_spec accepts. */
function toItems(list: J[]): TargetItem[] {
  return cleanItems(
    list
      .map(x => {
        const type = String(x.type ?? 'interests');
        const path = Array.isArray(x.path) ? (x.path as string[]).join(' › ') : '';
        return { id: x.id, name: x.name, type, path, size: Number(x.audience_size_lower_bound ?? x.audience_size ?? 0) || null };
      })
      .filter(x => (TARGET_TYPES as readonly string[]).includes(x.type)),
    500
  );
}

/** Meta's targeting tree changes rarely; keep it for a day per account. */
const trees = new Map<string, { at: number; items: Promise<TargetItem[]> }>();
function cachedTree(key: string, fn: () => Promise<TargetItem[]>) {
  const hit = trees.get(key);
  if (hit && Date.now() - hit.at < 86_400_000) return hit.items;
  const items = fn();
  trees.set(key, { at: Date.now(), items });
  items.catch(() => trees.delete(key));
  return items;
}

/** Meta's learning phase: LEARNING, FAIL (= "Learning limited"), SUCCESS (out of learning). */
export function learningOf(info: J | undefined): 'learning' | 'limited' | 'done' | null {
  const st = String((info as { status?: string } | undefined)?.status ?? '');
  return st === 'LEARNING' ? 'learning' : st === 'FAIL' ? 'limited' : st === 'SUCCESS' ? 'done' : null;
}

function bidOf(o: J | undefined): { strategy: string | null; amount: number | null; roasFloor: number | null } | null {
  if (!o) return null;
  const c = (o.bid_constraints ?? {}) as { roas_average_floor?: number | string };
  const strategy = o.bid_strategy ? String(o.bid_strategy) : null;
  const amount = o.bid_amount ? Number(o.bid_amount) / 100 : null;
  const roasFloor = c.roas_average_floor ? Number(c.roas_average_floor) / 10000 : null;
  return strategy || amount || roasFloor ? { strategy, amount, roasFloor } : null;
}

function thumbOf(o: J | undefined): string | null {
  const c = (o?.creative ?? {}) as { thumbnail_url?: string; image_url?: string };
  const u = c.thumbnail_url ?? c.image_url ?? null;
  return u && /^https:\/\//.test(u) ? u : null;
}

const BREAKDOWN_FIELDS: Record<BreakdownKind, { breakdowns: string; key: (r: J) => string }> = {
  age: { breakdowns: 'age', key: r => String(r.age ?? 'unknown') },
  gender: { breakdowns: 'gender', key: r => String(r.gender ?? 'unknown') },
  age_gender: { breakdowns: 'age,gender', key: r => `${r.age ?? '?'} · ${r.gender ?? '?'}` },
  placement: { breakdowns: 'publisher_platform,platform_position', key: r => `${r.publisher_platform ?? '?'} · ${r.platform_position ?? '?'}` },
  platform: { breakdowns: 'publisher_platform', key: r => String(r.publisher_platform ?? 'unknown') },
  region: { breakdowns: 'region', key: r => String(r.region ?? 'unknown') },
  device: { breakdowns: 'impression_device', key: r => String(r.impression_device ?? 'unknown') },
  hour: { breakdowns: 'hourly_stats_aggregated_by_advertiser_time_zone', key: r => String(r.hourly_stats_aggregated_by_advertiser_time_zone ?? '').slice(0, 2) || '??' }
};

/**
 * The real Meta Marketing API. Every object is created PAUSED.
 * The token goes in the Authorization header, never in a URL or a log.
 */
export class LiveProvider implements AdsProvider {
  readonly mode = 'live' as const;

  private async graph(acct: AccountCtx, method: 'GET' | 'POST', path: string, params: J = {}, form?: FormData): Promise<J> {
    if (!acct.token) throw new MetaError('No Meta access token for this ad account');
    let url = `${BASE}/${path}`;
    const init: RequestInit = { method, headers: { Authorization: `Bearer ${acct.token}` }, signal: AbortSignal.timeout(60_000) };
    if (method === 'GET') {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(params)) qs.set(k, typeof v === 'string' ? v : JSON.stringify(v));
      url += `?${qs}`;
    } else if (form) {
      init.body = form;
    } else {
      const body = new URLSearchParams();
      for (const [k, v] of Object.entries(params)) body.set(k, typeof v === 'string' ? v : JSON.stringify(v));
      init.body = body;
    }
    for (let attempt = 0; ; attempt++) {
      // When Meta said the account is busy, wait before asking again.
      const wait = slowUntil - Date.now();
      if (wait > 0) await new Promise(r => setTimeout(r, Math.min(wait, 120_000)));
      const res = await fetch(url, init);
      noteUsage(res.headers.get('x-business-use-case-usage'), res.headers.get('x-ad-account-usage'));
      const json = (await res.json().catch(() => ({}))) as J & { error?: { message?: string; error_user_msg?: string; code?: number; error_subcode?: number; is_transient?: boolean } };
      if (res.ok && !json.error) return json;
      const e = json.error ?? {};
      const code = e.code;
      const throttled = code === 4 || code === 17 || code === 613 || code === 80000 || code === 80003 || code === 80004;
      const retryable = !!e.is_transient || res.status >= 500 || code === 1 || code === 2 || throttled;
      const msg = `${e.error_user_msg || e.message || `HTTP ${res.status}`}${code ? ` (code ${code}${e.error_subcode ? `/${e.error_subcode}` : ''})` : ''}`;
      if (retryable && attempt < (throttled ? 3 : 2)) {
        await new Promise(r => setTimeout(r, throttled ? 30_000 * (attempt + 1) : 3000 * (attempt + 1)));
        continue;
      }
      throw new MetaError(msg, { code, subcode: e.error_subcode, retryable });
    }
  }

  /** Only reads. Shows what the token can see so a wrong account or Page is caught before any launch. */
  async checkAccess(acct: AccountCtx): Promise<AccessReport> {
    const problems: string[] = [];
    const found: AccessReport['found'] = {};
    try {
      const a = await this.graph(acct, 'GET', `act_${acct.accountId}`, { fields: 'name,account_status,currency' });
      found.account = String(a.name ?? '');
      found.currency = String(a.currency ?? '');
      if (Number(a.account_status) !== 1 && Number(a.account_status) !== 201) problems.push(`Ad account status is ${a.account_status}, not active`);
    } catch (e) {
      problems.push(`Ad account: ${(e as Error).message}`);
    }
    if (!acct.pageId) problems.push('No Facebook Page ID is set for this brand');
    else {
      try {
        const pg = await this.graph(acct, 'GET', acct.pageId, { fields: 'name' });
        found.page = String(pg.name ?? '');
      } catch (e) {
        problems.push(`Facebook Page: ${(e as Error).message}`);
      }
    }
    if (acct.instagramId) {
      try {
        const ig = await this.graph(acct, 'GET', acct.instagramId, { fields: 'username' });
        found.instagram = String(ig.username ?? '');
      } catch (e) {
        problems.push(`Instagram account: ${(e as Error).message}`);
      }
    } else problems.push('No Instagram account ID is set; ads would run on Instagram as the Facebook Page');
    if (!acct.pixelId) problems.push('No pixel ID is set; purchase-optimised ad sets need one');
    else {
      try {
        const px = await this.graph(acct, 'GET', acct.pixelId, { fields: 'name' });
        found.pixel = String(px.name ?? '');
      } catch (e) {
        problems.push(`Pixel: ${(e as Error).message}`);
      }
    }
    return { ok: problems.length === 0, problems, found };
  }

  async report(acct: AccountCtx, opts: { level: Level; range: DateRange; purchaseAction: string | null }): Promise<ReportRow[]> {
    const key = `r:${acct.accountId}:${opts.level}:${JSON.stringify(opts.range)}:${opts.purchaseAction ?? ''}`;
    return cached(key, async () => {
      const edge = opts.level === 'campaign' ? 'campaigns' : opts.level === 'adset' ? 'adsets' : 'ads';
      const objFields =
        opts.level === 'campaign'
          ? 'id,name,effective_status,daily_budget,created_time,bid_strategy'
          : opts.level === 'adset'
            ? 'id,name,effective_status,daily_budget,created_time,bid_strategy,bid_amount,bid_constraints,learning_stage_info{status},campaign{id,name}'
            : 'id,name,effective_status,created_time,creative{thumbnail_url,image_url},adset{id,name},campaign{id,name}';
      const listObjs = (fields: string) =>
        this.all(acct, `act_${acct.accountId}/${edge}`, {
          fields,
          filtering: [{ field: 'effective_status', operator: 'IN', value: ['ACTIVE', 'PAUSED', 'CAMPAIGN_PAUSED', 'ADSET_PAUSED', 'IN_PROCESS', 'WITH_ISSUES', 'PENDING_REVIEW', 'DISAPPROVED'] }],
          limit: '500'
        }, 20);
      const [objs, rows] = await Promise.all([
        // Some accounts refuse the learning-phase field; ask again without it rather than show nothing.
        listObjs(objFields).catch(e => {
          if (opts.level !== 'adset') throw e;
          return listObjs(objFields.replace(',learning_stage_info{status}', ''));
        }),
        this.all(acct, `act_${acct.accountId}/insights`, { level: opts.level, fields: INSIGHT_FIELDS, limit: '500', ...rangeParams(opts.range) }, 20)
      ]);
      const idKey = opts.level === 'campaign' ? 'campaign_id' : opts.level === 'adset' ? 'adset_id' : 'ad_id';
      const byId = new Map(rows.map(r => [String(r[idKey]), r]));
      const out: ReportRow[] = [];
      const seen = new Set<string>();
      const push = (id: string, o: J | undefined, r: J | undefined) => {
        seen.add(id);
        const camp = (o?.campaign as J | undefined) ?? undefined;
        const adset = (o?.adset as J | undefined) ?? undefined;
        out.push({
          level: opts.level,
          id,
          name: String(o?.name ?? r?.[`${opts.level}_name`] ?? r?.ad_name ?? ''),
          status: String(o?.effective_status ?? 'ARCHIVED'),
          campaignId: String(opts.level === 'campaign' ? id : camp?.id ?? r?.campaign_id ?? ''),
          campaignName: String(opts.level === 'campaign' ? o?.name ?? r?.campaign_name ?? '' : camp?.name ?? r?.campaign_name ?? ''),
          adsetId: opts.level === 'campaign' ? null : String(opts.level === 'adset' ? id : adset?.id ?? r?.adset_id ?? ''),
          adsetName: opts.level === 'campaign' ? null : String(opts.level === 'adset' ? o?.name ?? r?.adset_name ?? '' : adset?.name ?? r?.adset_name ?? ''),
          dailyBudget: o?.daily_budget ? Number(o.daily_budget) / 100 : null,
          m: r ? metricsFromInsight(r, opts.purchaseAction) : metricsFromInsight({}, null),
          createdTime: o?.created_time ? String(o.created_time) : null,
          learning: opts.level === 'adset' ? learningOf(o?.learning_stage_info as J | undefined) : null,
          bid: opts.level === 'campaign' ? null : bidOf(o),
          thumbnail: opts.level === 'ad' ? thumbOf(o) : null
        });
      };
      for (const o of objs) push(String(o.id), o, byId.get(String(o.id)));
      // Deleted or archived objects still have numbers in the range
      for (const [id, r] of byId) if (!seen.has(id)) push(id, undefined, r);
      return out;
    });
  }

  async daily(acct: AccountCtx, opts: { range: DateRange; purchaseAction: string | null; level?: 'campaign' | 'adset' }): Promise<DailyRow[]> {
    const level = opts.level ?? 'campaign';
    const key = `d:${acct.accountId}:${level}:${JSON.stringify(opts.range)}:${opts.purchaseAction ?? ''}`;
    return cached(key, async () => {
      const rows = await this.all(
        acct,
        `act_${acct.accountId}/insights`,
        { level, time_increment: '1', fields: `campaign_id,${level === 'adset' ? 'adset_id,' : ''}date_start,spend,impressions,reach,inline_link_clicks,actions,action_values`, limit: '500', ...rangeParams(opts.range) },
        60
      );
      return rows.map(r => ({ date: String(r.date_start), campaignId: String(r.campaign_id), adsetId: r.adset_id ? String(r.adset_id) : null, m: metricsFromInsight(r, opts.purchaseAction) }));
    });
  }

  async breakdown(acct: AccountCtx, opts: { range: DateRange; purchaseAction: string | null; kind: BreakdownKind }): Promise<BreakdownRow[]> {
    const key = `b:${acct.accountId}:${opts.kind}:${JSON.stringify(opts.range)}:${opts.purchaseAction ?? ''}`;
    return cached(key, async () => {
      const spec = BREAKDOWN_FIELDS[opts.kind];
      const rows = await this.all(
        acct,
        `act_${acct.accountId}/insights`,
        { level: 'campaign', breakdowns: spec.breakdowns, fields: 'campaign_id,spend,impressions,reach,inline_link_clicks,actions,action_values', limit: '500', ...rangeParams(opts.range) },
        60
      );
      return rows.map(r => ({ campaignId: String(r.campaign_id), key: spec.key(r), m: metricsFromInsight(r, opts.purchaseAction) }));
    });
  }

  async placements(acct: AccountCtx): Promise<AdPlacement[]> {
    return cached(`p:${acct.accountId}`, async () => {
      const ads = await this.all(acct, `act_${acct.accountId}/ads`, { fields: 'id,adset_id,campaign_id,creative{actor_id,object_story_spec{page_id,instagram_user_id}}', limit: '500' }, 20);
      return ads.map(a => {
        const cr = (a.creative ?? {}) as { actor_id?: string; object_story_spec?: { page_id?: string; instagram_user_id?: string } };
        return {
          adId: String(a.id),
          adsetId: String(a.adset_id ?? ''),
          campaignId: String(a.campaign_id ?? ''),
          pageId: cr.object_story_spec?.page_id ?? cr.actor_id ?? null,
          instagramId: cr.object_story_spec?.instagram_user_id ?? null
        };
      });
    });
  }

  async funds(acct: AccountCtx, fallbackName: string) {
    const j = await this.graph(acct, 'GET', `act_${acct.accountId}`, {
      fields: 'name,currency,account_status,disable_reason,balance,amount_spent,spend_cap,is_prepay_account,funding_source_details'
    });
    return fundsFromMeta(j, fallbackName);
  }

  async resolveInterests(acct: AccountCtx, keywords: string[]): Promise<ResolvedInterest[]> {
    const out: ResolvedInterest[] = [];
    for (const k of keywords) {
      try {
        const r = (await this.graph(acct, 'GET', 'search', { type: 'adinterest', q: k, limit: '10' })) as { data?: Array<{ id: string; name: string; path?: string[]; topic?: string; audience_size_lower_bound?: number }> };
        const best = pickInterest(k, r.data ?? []);
        out.push({ keyword: k, id: best?.id ?? null, name: best?.name ?? null });
      } catch {
        out.push({ keyword: k, id: null, name: null });
      }
    }
    return out;
  }

  async uploadImage(acct: AccountCtx, data: Buffer, fileName: string) {
    const form = new FormData();
    form.append('filename', new Blob([new Uint8Array(data)]), fileName);
    const r = (await this.graph(acct, 'POST', `act_${acct.accountId}/adimages`, {}, form)) as { images?: Record<string, { hash: string }> };
    const first = r.images ? Object.values(r.images)[0] : undefined;
    if (!first?.hash) throw new MetaError('Meta did not return an image hash');
    return first.hash;
  }

  async createCampaign(acct: AccountCtx, spec: CampaignSpec, opts: { validateOnly?: boolean } = {}) {
    const body: J = {
      name: spec.name.slice(0, 200),
      objective: spec.objective,
      status: 'PAUSED',
      buying_type: 'AUCTION',
      special_ad_categories: [],
      is_adset_budget_sharing_enabled: false
    };
    if (spec.settings) {
      delete body.is_adset_budget_sharing_enabled;
      Object.assign(body, campaignFields(spec.settings));
    }
    if (opts.validateOnly) body.execution_options = ['validate_only'];
    const r = await this.graph(acct, 'POST', `act_${acct.accountId}/campaigns`, body);
    return opts.validateOnly ? 'validated' : String(r.id);
  }

  async createAdSet(acct: AccountCtx, spec: AdSetSpec, opts: { validateOnly?: boolean } = {}) {
    const body = adsetBody(spec, acct);
    if (opts.validateOnly) body.execution_options = ['validate_only'];
    const r = await this.graph(acct, 'POST', `act_${acct.accountId}/adsets`, body);
    return opts.validateOnly ? 'validated' : String(r.id);
  }

  async createAd(acct: AccountCtx, spec: AdSpec) {
    if (!acct.pageId) throw new MetaError('No Facebook Page to run the ad from');
    let cBody = creativeBody(spec, acct);
    let cr: J;
    let note: string | undefined;
    try {
      try {
        cr = await this.graph(acct, 'POST', `act_${acct.accountId}/adcreatives`, cBody);
      } catch (e) {
        // If Meta refuses several text options on this ad, make it with the first text instead.
        if (!cBody.asset_feed_spec) throw e;
        note = `Meta refused several text options (${(e as Error).message.slice(0, 120)}); this ad uses the first text`;
        cBody = creativeBody({ ...spec, texts: undefined }, acct);
        cr = await this.graph(acct, 'POST', `act_${acct.accountId}/adcreatives`, cBody);
      }
    } catch (e) {
      // Some accounts refuse the creative-features field; retry once with Meta's defaults.
      if (!/creative_features_spec|degrees_of_freedom|enroll_status/i.test((e as Error).message)) throw e;
      delete cBody.degrees_of_freedom_spec;
      cr = await this.graph(acct, 'POST', `act_${acct.accountId}/adcreatives`, cBody);
    }
    const creativeId = String(cr.id);
    const ad = await this.graph(acct, 'POST', `act_${acct.accountId}/ads`, {
      name: spec.name.slice(0, 200),
      adset_id: spec.adsetId,
      creative: { creative_id: creativeId },
      status: 'PAUSED'
    });
    return { creativeId, adId: String(ad.id), note };
  }

  async creativeFeaturesOf(acct: AccountCtx, creativeId: string) {
    const r = await this.graph(acct, 'GET', creativeId, { fields: 'degrees_of_freedom_spec' });
    return (r.degrees_of_freedom_spec ?? null) as unknown;
  }

  async reachEstimate(acct: AccountCtx, spec: AdSetSpec) {
    const body = adsetBody(spec, acct);
    const r = (await this.graph(acct, 'GET', `act_${acct.accountId}/reachestimate`, {
      targeting_spec: JSON.stringify(body.targeting),
      optimization_goal: String(body.optimization_goal ?? 'OFFSITE_CONVERSIONS')
    })) as { data?: { users_lower_bound?: number; users_upper_bound?: number } };
    const d = r.data;
    return d?.users_lower_bound !== undefined ? { lower: Number(d.users_lower_bound), upper: Number(d.users_upper_bound ?? d.users_lower_bound) } : null;
  }

  async targetingSearch(acct: AccountCtx, q: string) {
    // Interests, behaviours and demographics together, the way Ads Manager's detailed targeting searches.
    const r = (await this.graph(acct, 'GET', `act_${acct.accountId}/targetingsearch`, { q, locale: 'en_US' })) as { data?: J[] };
    return toItems(r.data ?? []);
  }

  async targetingBrowse(acct: AccountCtx) {
    return cachedTree(acct.accountId, async () => {
      const r = (await this.graph(acct, 'GET', `act_${acct.accountId}/targetingbrowse`, { locale: 'en_US' })) as { data?: J[] };
      return toItems(r.data ?? []);
    });
  }

  async targetingSuggestions(acct: AccountCtx, names: string[]) {
    if (!names.length) return [];
    const r = (await this.graph(acct, 'GET', 'search', { type: 'adinterestsuggestion', interest_list: JSON.stringify(names.slice(0, 10)), limit: '25', locale: 'en_US' })) as { data?: J[] };
    return toItems((r.data ?? []).map(x => ({ ...x, type: 'interests' })));
  }

  async searchInterests(acct: AccountCtx, q: string) {
    const r = (await this.graph(acct, 'GET', 'search', { type: 'adinterest', q, limit: '15', locale: 'en_US' })) as {
      data?: Array<{ id: string; name: string; audience_size_lower_bound?: number; audience_size?: number; path?: string[] }>;
    };
    return (r.data ?? []).map(x => ({ id: String(x.id), name: x.name, size: x.audience_size_lower_bound ?? x.audience_size ?? null, path: (x.path ?? []).join(' › ') }));
  }

  /** Read-only, for the sync: every campaign, ad set or ad with the fields the dashboard shows. */
  async syncObjects(acct: AccountCtx, level: Level): Promise<J[]> {
    const edge = level === 'campaign' ? 'campaigns' : level === 'adset' ? 'adsets' : 'ads';
    const fields =
      level === 'campaign'
        ? 'id,name,effective_status,daily_budget,created_time,bid_strategy'
        : level === 'adset'
          ? 'id,name,effective_status,daily_budget,created_time,bid_strategy,bid_amount,bid_constraints,learning_stage_info{status},campaign{id,name}'
          : 'id,name,effective_status,created_time,creative{thumbnail_url,image_url,actor_id,object_story_spec{page_id,instagram_user_id}},adset{id,name},campaign{id,name}';
    const list = (f: string) =>
      this.all(acct, `act_${acct.accountId}/${edge}`, {
        fields: f,
        filtering: [{ field: 'effective_status', operator: 'IN', value: ['ACTIVE', 'PAUSED', 'CAMPAIGN_PAUSED', 'ADSET_PAUSED', 'IN_PROCESS', 'WITH_ISSUES', 'PENDING_REVIEW', 'DISAPPROVED', 'ARCHIVED'] }],
        limit: '500'
      }, 40);
    const objs = await list(fields).catch(e => {
      if (level !== 'adset') throw e;
      return list(fields.replace(',learning_stage_info{status}', ''));
    });
    return objs.map(o => ({
      ...o,
      _learning: level === 'adset' ? learningOf(o.learning_stage_info as J | undefined) : null,
      _bid: level === 'campaign' ? null : bidOf(o),
      _thumb: level === 'ad' ? thumbOf(o) : null
    }));
  }

  /**
   * Read-only, for the sync: raw insight rows. Big pulls go through Meta's background report jobs
   * (start, wait, read), which Meta prefers for long date ranges; if a job fails, it asks directly.
   */
  async syncInsights(acct: AccountCtx, params: J, opts: { background: boolean; onWait?: (pct: number) => void }): Promise<J[]> {
    const path = `act_${acct.accountId}/insights`;
    if (opts.background) {
      try {
        const run = (await this.graph(acct, 'POST', path, params)) as { report_run_id?: string };
        if (run.report_run_id) {
          const id = String(run.report_run_id);
          const until = Date.now() + 12 * 60_000;
          for (;;) {
            const st = (await this.graph(acct, 'GET', id, { fields: 'async_status,async_percent_completion' })) as { async_status?: string; async_percent_completion?: number };
            if (st.async_status === 'Job Completed') break;
            if (st.async_status === 'Job Failed' || st.async_status === 'Job Skipped') throw new MetaError(`Meta's report job ended: ${st.async_status}`);
            if (Date.now() > until) throw new MetaError("Meta's report job took too long");
            opts.onWait?.(Number(st.async_percent_completion ?? 0));
            await new Promise(r => setTimeout(r, 2500));
          }
          return await this.all(acct, `${id}/insights`, { limit: '500' }, 400);
        }
      } catch (e) {
        if (!(e instanceof MetaError) || /token|permission|OAuth|code 190|code 200|code 10\b/i.test(e.message)) throw e;
        // fall through and ask directly
      }
    }
    return this.all(acct, path, { ...params, limit: '500' }, 400);
  }

  private async all(acct: AccountCtx, path: string, params: J, maxPages = 10): Promise<J[]> {
    const out: J[] = [];
    let after: string | null = null;
    for (let i = 0; i < maxPages; i++) {
      const r = (await this.graph(acct, 'GET', path, { ...params, ...(after ? { after } : {}) })) as { data?: J[]; paging?: { cursors?: { after?: string }; next?: string } };
      out.push(...(r.data ?? []));
      after = r.paging?.next ? r.paging.cursors?.after ?? null : null;
      if (!after) break;
    }
    return out;
  }

  async insights(acct: AccountCtx, opts: { datePreset: DatePreset; purchaseAction: string | null }) {
    const act = `act_${acct.accountId}/insights`;
    const [adRows, adsetList, today] = await Promise.all([
      this.all(acct, act, {
        level: 'ad',
        date_preset: opts.datePreset,
        fields: 'ad_id,ad_name,adset_id,adset_name,campaign_name,spend,impressions,inline_link_clicks,inline_link_click_ctr,actions',
        limit: '500'
      }),
      this.all(acct, `act_${acct.accountId}/adsets`, {
        fields: 'id,name,daily_budget,effective_status',
        filtering: [{ field: 'effective_status', operator: 'IN', value: ['ACTIVE'] }],
        limit: '200'
      }),
      this.all(acct, act, { level: 'adset', date_preset: 'today', fields: 'adset_id,spend', limit: '500' })
    ]);
    const ads: AdInsight[] = adRows.map(r => ({
      id: String(r.ad_id),
      name: String(r.ad_name ?? ''),
      adsetId: String(r.adset_id ?? ''),
      adsetName: String(r.adset_name ?? ''),
      campaignName: String(r.campaign_name ?? ''),
      spend: Number(r.spend) || 0,
      purchases: purchasesFrom(r.actions as Array<{ action_type: string; value: string }>, opts.purchaseAction),
      impressions: Number(r.impressions) || 0,
      linkClicks: Number(r.inline_link_clicks) || 0,
      ctr: r.inline_link_click_ctr === undefined ? null : Number(r.inline_link_click_ctr)
    }));
    const todayBy = new Map(today.map(t => [String(t.adset_id), Number(t.spend) || 0]));
    const adsets: AdsetInsight[] = adsetList.map(a => {
      const mine = ads.filter(x => x.adsetId === String(a.id));
      return {
        id: String(a.id),
        name: String(a.name ?? ''),
        status: String(a.effective_status ?? ''),
        dailyBudget: a.daily_budget ? Number(a.daily_budget) / 100 : null,
        spend: mine.reduce((n, x) => n + x.spend, 0),
        spendToday: todayBy.get(String(a.id)) ?? 0,
        purchases: mine.reduce((n, x) => n + x.purchases, 0)
      };
    });
    return { ads, adsets };
  }
}

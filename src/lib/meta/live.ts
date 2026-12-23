import { MetaError, type AdInsight, type AdsetInsight, type DatePreset, type AccountCtx, type AdsProvider, type AdSetSpec, type AdSpec, type CampaignSpec, type GeoSpec, type ResolvedInterest } from './types';

import { purchasesFrom } from '../rules/wastage';

const API_VERSION = process.env.META_API_VERSION || 'v23.0';
const BASE = `https://graph.facebook.com/${API_VERSION}`;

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

export function adsetBody(spec: AdSetSpec, acct: AccountCtx): J {
  const targeting: J = {
    geo_locations: geoToMeta(spec.geo),
    age_min: spec.ageMin,
    age_max: spec.ageMax,
    targeting_automation: { advantage_audience: 0 }
  };
  if (spec.gender === 'male') targeting.genders = [1];
  if (spec.gender === 'female') targeting.genders = [2];
  if (spec.interests.length) targeting.flexible_spec = [{ interests: spec.interests.map(i => ({ id: i.id, name: i.name })) }];
  const body: J = {
    name: spec.name.slice(0, 200),
    campaign_id: spec.campaignId,
    status: 'PAUSED',
    daily_budget: Math.round(spec.dailyBudget * 100),
    billing_event: 'IMPRESSIONS',
    bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
    optimization_goal: 'OFFSITE_CONVERSIONS',
    targeting,
    attribution_spec: [
      { event_type: 'CLICK_THROUGH', window_days: 7 },
      { event_type: 'VIEW_THROUGH', window_days: 1 }
    ]
  };
  if (acct.pixelId) body.promoted_object = { pixel_id: acct.pixelId, custom_event_type: 'PURCHASE' };
  return body;
}

export function creativeBody(spec: AdSpec, acct: AccountCtx): J {
  const oss: J = {
    page_id: acct.pageId,
    link_data: {
      image_hash: spec.imageHash,
      link: spec.link,
      message: spec.primaryText,
      name: spec.headline,
      description: spec.description,
      call_to_action: { type: spec.cta || 'ORDER_NOW', value: { link: spec.link } }
    }
  };
  if (acct.instagramId) oss.instagram_user_id = acct.instagramId;
  const body: J = {
    name: `${spec.name} creative`.slice(0, 100),
    object_story_spec: oss,
    contextual_multi_ads: { enroll_status: 'OPT_OUT' },
    degrees_of_freedom_spec: { creative_features_spec: Object.fromEntries(CREATIVE_FEATURES_OFF.map(f => [f, { enroll_status: 'OPT_OUT' }])) }
  };
  if (spec.urlTags) body.url_tags = spec.urlTags;
  return body;
}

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
      const res = await fetch(url, init);
      const json = (await res.json().catch(() => ({}))) as J & { error?: { message?: string; error_user_msg?: string; code?: number; error_subcode?: number; is_transient?: boolean } };
      if (res.ok && !json.error) return json;
      const e = json.error ?? {};
      const code = e.code;
      const retryable = !!e.is_transient || res.status >= 500 || code === 1 || code === 2 || code === 4 || code === 17 || code === 613 || code === 80004;
      const msg = `${e.error_user_msg || e.message || `HTTP ${res.status}`}${code ? ` (code ${code}${e.error_subcode ? `/${e.error_subcode}` : ''})` : ''}`;
      if (retryable && attempt < 2) {
        await new Promise(r => setTimeout(r, 3000 * (attempt + 1)));
        continue;
      }
      throw new MetaError(msg, { code, subcode: e.error_subcode, retryable });
    }
  }

  async checkAccess(acct: AccountCtx) {
    const problems: string[] = [];
    try {
      await this.graph(acct, 'GET', `act_${acct.accountId}`, { fields: 'name,account_status' });
    } catch (e) {
      problems.push(`Ad account: ${(e as Error).message}`);
    }
    if (!acct.pageId) problems.push('No Facebook Page ID is set for this brand');
    else {
      try {
        await this.graph(acct, 'GET', acct.pageId, { fields: 'name' });
      } catch (e) {
        problems.push(`Page: ${(e as Error).message}`);
      }
    }
    if (!acct.pixelId) problems.push('No pixel ID is set; purchase-optimised ad sets need one');
    return { ok: problems.length === 0, problems };
  }

  async resolveInterests(acct: AccountCtx, keywords: string[]): Promise<ResolvedInterest[]> {
    const out: ResolvedInterest[] = [];
    for (const k of keywords) {
      try {
        const r = (await this.graph(acct, 'GET', 'search', { type: 'adinterest', q: k, limit: '5' })) as { data?: Array<{ id: string; name: string }> };
        const list = r.data ?? [];
        const exact = list.find(x => x.name.toLowerCase() === k.toLowerCase()) ?? list[0];
        out.push({ keyword: k, id: exact?.id ?? null, name: exact?.name ?? null });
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
    const cBody = creativeBody(spec, acct);
    let cr: J;
    try {
      cr = await this.graph(acct, 'POST', `act_${acct.accountId}/adcreatives`, cBody);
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
    return { creativeId, adId: String(ad.id) };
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

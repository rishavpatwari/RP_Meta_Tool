import crypto from 'node:crypto';
import { db } from '@/db';
import { demoObjects } from '@/db/schema';
import { MetaError, type AccountCtx, type AdsProvider, type AdSetSpec, type AdSpec, type CampaignSpec, type ResolvedInterest } from './types';

/**
 * A pretend Meta account. It checks the same things Meta would reject (missing page, empty targeting,
 * a budget below Meta's minimum) and stores what it "creates" in the demo_objects table.
 * Names containing FAIL are rejected on purpose, so failure and retry can be tried.
 */
export class DemoProvider implements AdsProvider {
  readonly mode = 'demo' as const;

  private id(prefix: string) {
    return `demo_${prefix}_${crypto.randomBytes(6).toString('hex')}`;
  }

  private failIf(name: string) {
    if (/FAIL/.test(name)) throw new MetaError(`Demo: Meta rejected "${name}" (names with FAIL are refused in demo mode)`);
  }

  async checkAccess(acct: AccountCtx) {
    const problems: string[] = [];
    if (!acct.pageId) problems.push('No Facebook Page ID is set for this brand');
    if (!acct.pixelId) problems.push('No pixel ID is set; purchase-optimised ad sets need one');
    return { ok: problems.length === 0, problems };
  }

  async resolveInterests(_acct: AccountCtx, keywords: string[]): Promise<ResolvedInterest[]> {
    return keywords.map(k => ({
      keyword: k,
      id: `demo_int_${crypto.createHash('md5').update(k.toLowerCase()).digest('hex').slice(0, 10)}`,
      name: k
    }));
  }

  async uploadImage(acct: AccountCtx, data: Buffer, fileName: string) {
    const hash = crypto.createHash('md5').update(data).digest('hex');
    await db
      .insert(demoObjects)
      .values({ id: `demo_img_${hash}`, accountKey: acct.accountId, kind: 'image', name: fileName, payload: { bytes: data.length } })
      .onConflictDoNothing();
    return hash;
  }

  async createCampaign(acct: AccountCtx, spec: CampaignSpec, opts: { validateOnly?: boolean } = {}) {
    if (!spec.name.trim()) throw new MetaError('Campaign name is empty');
    this.failIf(spec.name);
    if (opts.validateOnly) return 'validated';
    const id = this.id('camp');
    await db.insert(demoObjects).values({ id, accountKey: acct.accountId, kind: 'campaign', name: spec.name, payload: { objective: spec.objective } });
    return id;
  }

  async createAdSet(acct: AccountCtx, spec: AdSetSpec, opts: { validateOnly?: boolean } = {}) {
    this.failIf(spec.name);
    if (spec.dailyBudget < 89) throw new MetaError(`Daily budget \u20b9${spec.dailyBudget} is below Meta's usual minimum for India (about \u20b989)`);
    if (!spec.geo.countries.length && !spec.geo.regions.length && !spec.geo.pincodes.length) throw new MetaError('No location to target');
    if (spec.ageMin < 18 || spec.ageMax > 65 || spec.ageMin > spec.ageMax) throw new MetaError('Age range must be 18 to 65');
    if (opts.validateOnly) return 'validated';
    const id = this.id('adset');
    await db.insert(demoObjects).values({
      id,
      accountKey: acct.accountId,
      kind: 'adset',
      parentId: spec.campaignId,
      name: spec.name,
      payload: { dailyBudget: spec.dailyBudget, geo: spec.geo, age: [spec.ageMin, spec.ageMax], gender: spec.gender, interests: spec.interests.map(i => i.name) }
    });
    return id;
  }

  async createAd(acct: AccountCtx, spec: AdSpec) {
    this.failIf(spec.name);
    if (!acct.pageId) throw new MetaError('No Facebook Page to run the ad from');
    if (!/^https:\/\//.test(spec.link)) throw new MetaError('Landing page must be an https address');
    const creativeId = this.id('cr');
    const adId = this.id('ad');
    await db.insert(demoObjects).values([
      {
        id: creativeId,
        accountKey: acct.accountId,
        kind: 'creative',
        parentId: spec.adsetId,
        name: `${spec.name} creative`,
        payload: { imageHash: spec.imageHash, link: spec.link, urlTags: spec.urlTags, primaryText: spec.primaryText, headline: spec.headline, description: spec.description, cta: spec.cta }
      },
      { id: adId, accountKey: acct.accountId, kind: 'ad', parentId: spec.adsetId, name: spec.name, payload: { creativeId } }
    ]);
    return { creativeId, adId };
  }
}

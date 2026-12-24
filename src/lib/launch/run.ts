import { and, eq, isNull, ne, or, lt, sql } from 'drizzle-orm';
import { db } from '@/db';
import { adAccounts, assets, brands, copyVariants, interestGroups, launches, products, type LaunchMap } from '@/db/schema';
import { getStorage } from '../storage';
import { accountCtx, providerFor, type AdsProvider, type AccountCtx } from '../meta';
import { planLaunch, type LaunchPlan, type PlanContext } from './plan';
import { cleanItems, dropDeprecatedPlacement, enhancementDiff, type LaunchSettings, type TargetItem } from './settings';

type Brand = typeof brands.$inferSelect;
type Launch = typeof launches.$inferSelect;
type LogLine = Launch['log'][number];

export async function loadPlanContext(brand: Brand, map?: LaunchMap): Promise<PlanContext> {
  const [prods, imgs, copies, groups] = await Promise.all([
    db.select().from(products).where(eq(products.brandId, brand.id)),
    db.select().from(assets).where(and(eq(assets.brandId, brand.id), eq(assets.status, 'approved'))),
    db.select().from(copyVariants).where(and(eq(copyVariants.brandId, brand.id), eq(copyVariants.status, 'approved'))),
    db.select().from(interestGroups).where(and(eq(interestGroups.active, true), or(isNull(interestGroups.brandId), eq(interestGroups.brandId, brand.id))))
  ]);
  return {
    brandCode: brand.code,
    launchDefaults: brand.launchDefaults,
    products: new Map(prods.map(p => [p.id, { id: p.id, title: p.title, handle: p.handle, adCode: p.adCode, onlineUrl: p.onlineUrl, advertise: p.advertise, removed: !!p.removedAt }])),
    assets: imgs
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map(a => ({ id: a.id, productId: a.productId, language: a.language, kind: a.kind, aspect: a.aspect, sha256: a.sha256, title: a.title, storageKey: a.storageKey, route: a.route })),
    copies: copies.map(c => ({ id: c.id, productId: c.productId, language: c.language, primaryText: c.primaryText, headline: c.headline, description: c.description, cta: c.cta })),
    interestGroups: new Map(groups.map(g => [g.id, { id: g.id, name: g.name, keywords: g.keywords, items: cleanItems(g.items) }])),
    map
  };
}

export async function planFor(brand: Brand, launch: Launch): Promise<LaunchPlan> {
  return planLaunch(launch.input, await loadPlanContext(brand, launch.map));
}

async function accountFor(launch: Launch) {
  if (!launch.adAccountId) return null;
  const [a] = await db.select().from(adAccounts).where(eq(adAccounts.id, launch.adAccountId)).limit(1);
  return a ?? null;
}

function line(level: LogLine['level'], text: string): LogLine {
  return { at: new Date().toISOString(), level, text };
}

async function appendLog(id: string, lines: LogLine[]) {
  if (!lines.length) return;
  const [cur] = await db.select({ log: launches.log }).from(launches).where(eq(launches.id, id)).limit(1);
  const next = [...(cur?.log ?? []), ...lines].slice(-300);
  await db.update(launches).set({ log: next, updatedAt: new Date() }).where(eq(launches.id, id));
}

/** "Narrow further": words searched in Meta plus the exact items picked in the targeting picker. */
async function narrowFor(provider: AdsProvider, acct: AccountCtx, plan: LaunchPlan, log: LogLine[]): Promise<TargetItem[]> {
  const words = await resolveInterestsFor(provider, acct, plan.settings.adset.narrowInterests, log);
  return [...words.map(w => ({ ...w, type: 'interests' as const })), ...plan.settings.adset.narrowItems];
}

async function resolveInterestsFor(provider: AdsProvider, acct: AccountCtx, keywords: string[], log: LogLine[]) {
  if (!keywords.length) return [];
  const res = await provider.resolveInterests(acct, keywords);
  const missing = res.filter(r => !r.id).map(r => r.keyword);
  if (missing.length) log.push(line('warn', `No exact Meta interest for: ${missing.join(', ')} (left out; pick Meta's own with Detailed targeting on this ad set)`));
  const swapped = res.filter(r => r.id && r.name && r.name.toLowerCase() !== r.keyword.toLowerCase());
  if (swapped.length) log.push(line('warn', `Closest Meta interest used: ${swapped.map(r => `${r.keyword} → ${r.name}`).join('; ')}`));
  return res.filter(r => r.id).map(r => ({ id: r.id!, name: r.name ?? r.keyword }));
}


type PlanRow = LaunchPlan['rows'][number];

/**
 * Checks (validateOnly) or creates one ad set. When Meta refuses a placement it has retired,
 * the placement is taken out of the launch's settings (saved, so it sticks) and the ad set is
 * tried again, so one retired placement never stops the whole launch.
 */
async function adsetCall(
  provider: AdsProvider,
  acct: AccountCtx,
  launchId: string,
  st: { settings: LaunchSettings },
  r: PlanRow,
  campaignId: string,
  targeting: { interests: Array<{ id: string; name: string }>; items: TargetItem[]; narrow: TargetItem[] },
  log: LogLine[],
  validateOnly: boolean
): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await provider.createAdSet(
        acct,
        { name: r.name, campaignId, dailyBudget: r.input.dailyBudget, geo: r.geo, ageMin: r.input.ageMin, ageMax: r.input.ageMax, gender: r.input.gender, ...targeting, settings: st.settings },
        { validateOnly }
      );
    } catch (e) {
      const fix = attempt < 4 ? dropDeprecatedPlacement(st.settings, (e as Error).message) : null;
      if (!fix) throw e;
      st.settings = fix.settings;
      const [cur] = await db.select({ input: launches.input }).from(launches).where(eq(launches.id, launchId)).limit(1);
      if (cur) await db.update(launches).set({ input: { ...cur.input, settings: fix.settings } }).where(eq(launches.id, launchId));
      log.push(line('warn', `Meta no longer allows the ${fix.dropped} placement, so I took it out of this launch and tried again`));
    }
  }
}

/** Interests for one ad set: the exact picked items, or the group's words looked up in Meta (once per run). */
async function targetingFor(provider: AdsProvider, acct: AccountCtx, plan: LaunchPlan, r: PlanRow, log: LogLine[], cache: Map<string, Awaited<ReturnType<typeof resolveInterestsFor>>>) {
  const items = r.interestGroup?.items ?? [];
  const words = items.length ? [] : r.interestGroup?.keywords ?? [];
  const k = words.join('|');
  if (!cache.has(k)) {
    const sub: LogLine[] = [];
    cache.set(k, await resolveInterestsFor(provider, acct, words, sub));
    for (const l of sub) log.push({ ...l, text: `${r.input.route ?? r.name}: ${l.text}` });
  }
  if (!cache.has('__narrow')) cache.set('__narrow', (await narrowFor(provider, acct, plan, log)) as never);
  return { interests: cache.get(k)!, items, narrow: cache.get('__narrow') as unknown as TargetItem[] };
}

/** Asks Meta (or the demo account) to check the campaign and every ad set without creating anything. */
export async function validateLaunch(brand: Brand, launch: Launch) {
  const plan = await planFor(brand, launch);
  const log: LogLine[] = [line('info', `Validate started (${launch.mode === 'live' ? 'live Meta' : 'demo account'})`)];
  let ok = plan.buildable;
  if (!plan.buildable) log.push(line('error', 'Fix the errors shown in the preview first'));
  const account = await accountFor(launch);
  const provider = providerFor(launch.mode);
  const acct = accountCtx(brand, account, launch.mode);
  if (ok) {
    const access = await provider.checkAccess(acct);
    for (const p of access.problems) log.push(line(access.ok ? 'warn' : 'error', p));
    if (!access.ok && launch.mode === 'live') ok = false;
  }
  if (ok) {
    try {
      await provider.createCampaign(acct, { name: plan.campaignName, objective: 'OUTCOME_SALES', settings: plan.settings }, { validateOnly: true });
      log.push(line('info', 'Campaign: Meta check passed'));
    } catch (e) {
      ok = false;
      log.push(line('error', `Campaign: ${(e as Error).message}`));
    }
    const st = { settings: plan.settings };
    const cache = new Map();
    // An existing campaign id is needed to check an ad set. Before the campaign exists, Build makes it
    // (paused, empty) and checks every ad set with Meta before it creates any of them.
    const campaignId = launch.map.campaignId ?? (launch.mode === 'demo' ? 'demo_check' : '');
    if (!campaignId) log.push(line('info', `The ${plan.rows.length} ad set(s) are checked with Meta when you press Build, before any of them is created`));
    for (const r of plan.rows) {
      if (!campaignId) break;
      if (launch.map.adsets?.[r.key]) continue;
      try {
        await adsetCall(provider, acct, launch.id, st, r, campaignId, await targetingFor(provider, acct, plan, r, log, cache), log, true);
        log.push(line('info', `Ad set "${r.name}": Meta check passed`));
      } catch (e) {
        ok = false;
        log.push(line('error', `Ad set "${r.name}": ${(e as Error).message}`));
      }
    }
  }
  log.push(line(ok ? 'info' : 'error', ok ? 'Validate passed. Nothing was created.' : 'Validate found problems. Nothing was created.'));
  await appendLog(launch.id, log);
  await db
    .update(launches)
    .set({ status: ok ? 'ready' : 'draft', validatedAt: ok ? new Date() : null, updatedAt: new Date() })
    .where(eq(launches.id, launch.id));
  return { ok };
}

/**
 * Builds everything PAUSED. Retry-safe: each created object's id is saved before the next one,
 * so pressing Build again carries on where it stopped and never makes a second copy.
 */
export async function buildLaunch(brand: Brand, launchId: string) {
  // Only one build at a time per launch (a stuck "building" frees itself after 5 minutes).
  const claimed = await db
    .update(launches)
    .set({ status: 'building', updatedAt: new Date() })
    .where(and(eq(launches.id, launchId), or(ne(launches.status, 'building'), lt(launches.updatedAt, new Date(Date.now() - 5 * 60_000)))))
    .returning();
  if (!claimed.length) throw new Error('This launch is already building');
  const launch = claimed[0];
  const plan = await planFor(brand, launch);
  if (!plan.buildable) {
    await db.update(launches).set({ status: 'draft' }).where(eq(launches.id, launch.id));
    throw new Error('The preview still shows errors');
  }
  const account = await accountFor(launch);
  const provider = providerFor(launch.mode);
  const acct = accountCtx(brand, account, launch.mode);
  const map: LaunchMap = {
    campaignId: launch.map.campaignId,
    adsets: { ...(launch.map.adsets ?? {}) },
    ads: { ...(launch.map.ads ?? {}) },
    creatives: { ...(launch.map.creatives ?? {}) },
    images: { ...(launch.map.images ?? {}) }
  };
  const saveMap = () => db.update(launches).set({ map, updatedAt: new Date() }).where(eq(launches.id, launch.id));
  const log: LogLine[] = [line('info', `Build started (${launch.mode === 'live' ? 'live Meta' : 'demo account'}); everything is created paused`)];
  let failures = 0;
  let made = 0;
  let checkedFeatures = false;
  let precheckRefused = 0;

  try {
    if (!map.campaignId) {
      map.campaignId = await provider.createCampaign(acct, { name: plan.campaignName, objective: 'OUTCOME_SALES', settings: plan.settings });
      await saveMap();
      made++;
      log.push(line('info', `Campaign created (paused): ${map.campaignId}`));
    }
    const st = { settings: plan.settings };
    const cache = new Map();
    // Check every ad set still to be made with Meta first, so a refusal stops the build
    // before anything but the (paused, empty) campaign exists.
    const precheck: string[] = [];
    for (const r of plan.rows) {
      if (map.adsets[r.key]) continue;
      try {
        await adsetCall(provider, acct, launch.id, st, r, map.campaignId!, await targetingFor(provider, acct, plan, r, log, cache), log, true);
      } catch (e) {
        precheck.push(`Ad set "${r.name}": ${(e as Error).message}`);
      }
    }
    precheckRefused = precheck.length;
    if (precheck.length) {
      failures += precheck.length;
      for (const p of precheck) log.push(line('error', p));
      log.push(line('error', 'Meta refused the ad set(s) above, so no ad set was created. Change them here and press Build again; the campaign is reused.'));
    }
    for (const r of precheck.length ? [] : plan.rows) {
      try {
        if (!map.adsets[r.key]) {
          map.adsets[r.key] = await adsetCall(provider, acct, launch.id, st, r, map.campaignId!, await targetingFor(provider, acct, plan, r, log, cache), log, false);
          await saveMap();
          made++;
          log.push(line('info', `Ad set created (paused): ${r.name}`));
        }
        for (const ad of r.ads) {
          if (map.ads[ad.key]) continue;
          try {
            const upload = async (asset: typeof ad.asset) => {
              const imgKey = `${acct.accountId}:${asset.sha256}`;
              if (!map.images[imgKey]) {
                const data = await getStorage().get(asset.storageKey);
                if (!data) throw new Error(`File for "${asset.title}" is missing from storage`);
                map.images[imgKey] = await provider.uploadImage(acct, data, asset.storageKey.split('/').pop() ?? 'image.jpg');
                await saveMap();
                if (launch.mode === 'live') {
                  await db
                    .update(assets)
                    .set({ metaRefs: sql`${assets.metaRefs} || ${JSON.stringify({ [acct.accountId]: map.images[imgKey] })}::jsonb` })
                    .where(eq(assets.id, asset.id));
                }
              }
              return map.images[imgKey];
            };
            const imgKey = `${acct.accountId}:${ad.asset.sha256}`;
            await upload(ad.asset);
            const cards = ad.cards ? await Promise.all(ad.cards.map(async (c, i) => ({ imageHash: await upload(c), headline: ad.texts.titles[i % Math.max(1, ad.texts.titles.length)] }))) : undefined;
            const { creativeId, adId, note } = await provider.createAd(acct, {
              texts: ad.texts,
              cards,
              settings: st.settings,
              name: ad.name,
              adsetId: map.adsets[r.key],
              imageHash: map.images[imgKey],
              link: r.link!,
              urlTags: launch.input.urlTags,
              primaryText: ad.copy.primaryText,
              headline: ad.copy.headline,
              description: ad.copy.description,
              cta: ad.copy.cta
            });
            map.creatives[ad.key] = creativeId;
            map.ads[ad.key] = adId;
            await saveMap();
            made++;
            log.push(line('info', `Ad created (paused): ${ad.name}`));
            if (note) log.push(line('warn', `Ad "${ad.name}": ${note}`));
            // Read back the Advantage+ creative switches once per build and say where Meta differs.
            if (!checkedFeatures) {
              checkedFeatures = true;
              try {
                const diff = enhancementDiff(st.settings, await provider.creativeFeaturesOf(acct, creativeId));
                log.push(diff.length ? line('warn', `Advantage+ creative, read back from Meta: ${diff.join('; ')}`) : line('info', 'Advantage+ creative switches read back from Meta: as asked'));
              } catch (e) {
                log.push(line('warn', `Couldn't read back the Advantage+ creative switches: ${(e as Error).message}`));
              }
            }
          } catch (e) {
            failures++;
            log.push(line('error', `Ad "${ad.name}": ${(e as Error).message}`));
          }
        }
      } catch (e) {
        failures++;
        log.push(line('error', `Ad set "${r.name}": ${(e as Error).message}`));
      }
    }
  } catch (e) {
    failures++;
    log.push(line('error', `Campaign: ${(e as Error).message}`));
  }

  const total = plan.counts.ads;
  const doneAds = plan.rows.reduce((n, r) => n + r.ads.filter(a => map.ads[a.key]).length, 0);
  const status = failures === 0 && doneAds === total ? 'built' : doneAds > 0 || map.campaignId ? 'partial' : 'failed';
  log.push(line(failures ? 'warn' : 'info', `Build finished: ${made} new object(s), ${doneAds} of ${total} ads exist${failures ? `, ${failures} problem(s); press Build again to retry the rest` : ''}. All paused.`));
  await appendLog(launch.id, log);
  await db
    .update(launches)
    .set({ status, map, builtAt: status === 'built' ? new Date() : null, updatedAt: new Date() })
    .where(eq(launches.id, launch.id));
  return { status, made, failures, doneAds, total, refused: precheckRefused };
}

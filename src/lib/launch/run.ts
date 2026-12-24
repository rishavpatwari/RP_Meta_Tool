import { and, eq, isNull, ne, or, lt, sql } from 'drizzle-orm';
import { db } from '@/db';
import { adAccounts, assets, brands, copyVariants, interestGroups, launches, products, type LaunchMap } from '@/db/schema';
import { getStorage } from '../storage';
import { accountCtx, providerFor, type AdsProvider, type AccountCtx } from '../meta';
import { planLaunch, type LaunchPlan, type PlanContext } from './plan';
import { cleanItems, enhancementDiff, type TargetItem } from './settings';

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
  if (missing.length) log.push(line('warn', `No exact Meta interest for: ${missing.join(', ')} (left out; pick one with the interest search)`));
  const swapped = res.filter(r => r.id && r.name && r.name.toLowerCase() !== r.keyword.toLowerCase());
  if (swapped.length) log.push(line('warn', `Closest Meta interest used: ${swapped.map(r => `${r.keyword} → ${r.name}`).join('; ')}`));
  return res.filter(r => r.id).map(r => ({ id: r.id!, name: r.name ?? r.keyword }));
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
    for (const r of plan.rows) {
      try {
        const interests = await resolveInterestsFor(provider, acct, r.interestGroup?.items?.length ? [] : r.interestGroup?.keywords ?? [], log);
        const narrow = await narrowFor(provider, acct, plan, log);
        const items = r.interestGroup?.items ?? [];
        // An existing campaign id is needed to check an ad set; before the campaign exists, the demo id stands in.
        const campaignId = launch.map.campaignId ?? (launch.mode === 'demo' ? 'demo_check' : '');
        if (campaignId) {
          await provider.createAdSet(
            acct,
            { name: r.name, campaignId, dailyBudget: r.input.dailyBudget, geo: r.geo, ageMin: r.input.ageMin, ageMax: r.input.ageMax, gender: r.input.gender, interests, items, narrow, settings: plan.settings },
            { validateOnly: true }
          );
          log.push(line('info', `Ad set "${r.name}": Meta check passed`));
        } else {
          log.push(line('info', `Ad set "${r.name}": checked fully once the campaign exists`));
        }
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
  // Only one build at a time per launch (a stuck "building" frees itself after 15 minutes).
  const claimed = await db
    .update(launches)
    .set({ status: 'building', updatedAt: new Date() })
    .where(and(eq(launches.id, launchId), or(ne(launches.status, 'building'), lt(launches.updatedAt, new Date(Date.now() - 15 * 60_000)))))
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

  try {
    if (!map.campaignId) {
      map.campaignId = await provider.createCampaign(acct, { name: plan.campaignName, objective: 'OUTCOME_SALES', settings: plan.settings });
      await saveMap();
      made++;
      log.push(line('info', `Campaign created (paused): ${map.campaignId}`));
    }
    for (const r of plan.rows) {
      try {
        if (!map.adsets[r.key]) {
          const interests = await resolveInterestsFor(provider, acct, r.interestGroup?.items?.length ? [] : r.interestGroup?.keywords ?? [], log);
          const narrow = await narrowFor(provider, acct, plan, log);
          map.adsets[r.key] = await provider.createAdSet(acct, {
            narrow,
            items: r.interestGroup?.items ?? [],
            settings: plan.settings,
            name: r.name,
            campaignId: map.campaignId!,
            dailyBudget: r.input.dailyBudget,
            geo: r.geo,
            ageMin: r.input.ageMin,
            ageMax: r.input.ageMax,
            gender: r.input.gender,
            interests
          });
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
              settings: plan.settings,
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
                const diff = enhancementDiff(plan.settings, await provider.creativeFeaturesOf(acct, creativeId));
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
  return { status, made, failures, doneAds, total };
}

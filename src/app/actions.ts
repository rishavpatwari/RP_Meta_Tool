'use server';

import { cleanItems, normalizeSettings } from '@/lib/launch/settings';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { and, eq, isNull, or } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/db';
import {
  adAccounts,
  assets,
  brandAdAccounts,
  brandMembers,
  brands,
  copyVariants,
  interestGroups,
  products,
  users,
  launches,
  type LaunchRowInput,
  BRAND_ROLES,
  ITEM_STATUSES,
  LICENCE_TYPES
} from '@/db/schema';
import { canEdit, endSession, requireAdmin, requireBrand, startSession } from '@/lib/auth';
import { hashPassword, verifyPassword } from '@/lib/passwords';
import { audit } from '@/lib/audit';
import { syncBrandCatalog } from '@/lib/services/catalog';
import { createAsset, importDriveFolder, importShopifyImages } from '@/lib/services/assets';
import { changeStatus } from '@/lib/services/review';
import { autoCopyForCatalog } from '@/lib/services/auto-copy';
import { liveAllowed } from '@/lib/meta';
import { canTransition } from '@/lib/status';
import { normalizeRules } from '@/lib/rules/wastage';
import { newRow } from '@/lib/launch/plan';
import { buildLaunch, validateLaunch } from '@/lib/launch/run';
import { generateCopy, generateForCatalog, generateImages, suggestProductFields } from '@/lib/services/generate';
import { LAYOUT_KEYS, SIZE_KEYS, type LayoutKey, type SizeKey } from '@/lib/creative/templates';
import { writerLabel } from '@/lib/ai/copywriter';
import { acceptInbox, assignInboxProduct, dismissInbox } from '@/lib/services/inbox';
import { DASH_VIEWS, fetchDashboard, type DashView } from '@/lib/report/dashboard';
import { BREAKDOWNS, tokenFrom, type BreakdownKind } from '@/lib/meta';
import { hasBackfill, runMetaSync } from '@/lib/sync/meta-sync';
import { brandAccounts } from '@/lib/report/service';
import { withFreshness } from '@/lib/report/stored';
import { parseRange } from '@/lib/report/metrics';
import { checkAccountAccess } from '@/lib/report/service';

/** Splits a textarea into a clean list: one item per line (commas also split for short lists). */
function lines(v: FormDataEntryValue | null, allowCommas = false): string[] {
  const re = allowCommas ? /[\n,]+/ : /\n+/;
  return String(v ?? '')
    .split(re)
    .map(s => s.trim())
    .filter(Boolean);
}
function str(v: FormDataEntryValue | null): string {
  return String(v ?? '').trim();
}
function back(path: string, msg: string, kind: 'ok' | 'err' = 'ok'): never {
  const sep = path.includes('?') ? '&' : '?';
  redirect(`${path}${sep}${kind}=${encodeURIComponent(msg)}`);
}

// ---------------- login ----------------

export async function loginAction(formData: FormData) {
  const email = str(formData.get('email')).toLowerCase();
  const password = String(formData.get('password') ?? '');
  const [u] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (!u || !u.active || !verifyPassword(password, u.passHash)) back('/login', 'Email or password is wrong', 'err');
  await startSession(u.id);
  await audit({ userId: u.id, action: 'login', entityType: 'user', entityId: u.id });
  redirect('/');
}

export async function logoutAction() {
  await endSession();
  redirect('/login');
}

// ---------------- catalog ----------------

export async function syncCatalogAction(formData: FormData) {
  const { user, brand, role } = await requireBrand(str(formData.get('brand')));
  const path = `/b/${brand.slug}/products`;
  if (!canEdit(role)) back(path, 'Your role can only view', 'err');
  let msg: string;
  try {
    const c = await syncBrandCatalog(brand);
    await audit({ userId: user.id, brandId: brand.id, action: 'shopify_sync', entityType: 'brand', entityId: brand.id, detail: c });
    msg = `Synced ${c.seen} products: ${c.created} new, ${c.updated} updated, ${c.removed} no longer in Shopify`;
    // New or changed products get their 5 ad texts written straight away (a few per sync).
    try {
      const a = await autoCopyForCatalog(brand);
      if (a.products) msg += `. Wrote ad texts for ${a.products} product(s)${a.remaining ? `; ${a.remaining} more on the next sync` : ''}`;
    } catch (e) {
      msg += `. Ad texts not written: ${(e as Error).message}`;
    }
  } catch (err) {
    back(path, (err as Error).message, 'err');
  }
  revalidatePath(path);
  back(path, msg);
}

const productFields = z.object({
  adCode: z.string().max(20),
  claimsToTest: z.array(z.string().max(300)).max(50),
  heroIngredients: z.array(z.string().max(100)).max(50),
  audienceNotes: z.string().max(4000),
  licenceType: z.enum([...LICENCE_TYPES, '']),
  priority: z.coerce.number().int().min(0).max(100),
  advertise: z.boolean()
});

export async function saveProductAdFieldsAction(formData: FormData) {
  const { user, brand, role } = await requireBrand(str(formData.get('brand')));
  const id = str(formData.get('id'));
  const path = `/b/${brand.slug}/products/${id}`;
  if (!canEdit(role)) back(path, 'Your role can only view', 'err');
  const parsed = productFields.safeParse({
    adCode: str(formData.get('adCode')).toUpperCase(),
    claimsToTest: lines(formData.get('claimsToTest')),
    heroIngredients: lines(formData.get('heroIngredients'), true),
    audienceNotes: str(formData.get('audienceNotes')),
    licenceType: str(formData.get('licenceType')),
    priority: str(formData.get('priority')) || '0',
    advertise: formData.get('advertise') === 'on'
  });
  if (!parsed.success) back(path, parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; '), 'err');
  const v = parsed.data;
  await db
    .update(products)
    .set({ ...v, adCode: v.adCode || null, audienceNotes: v.audienceNotes || null, licenceType: v.licenceType || null, updatedAt: new Date() })
    .where(and(eq(products.id, id), eq(products.brandId, brand.id)));
  await audit({ userId: user.id, brandId: brand.id, action: 'product_ad_fields', entityType: 'product', entityId: id, detail: v });
  revalidatePath(path);
  back(path, 'Saved');
}

export async function importShopifyImagesAction(formData: FormData) {
  const { user, brand, role } = await requireBrand(str(formData.get('brand')));
  const id = str(formData.get('id'));
  const path = `/b/${brand.slug}/products/${id}`;
  if (!canEdit(role)) back(path, 'Your role can only view', 'err');
  let msg: string;
  try {
    const r = await importShopifyImages(brand, id, user.id);
    msg = `Added ${r.added} Shopify photos as drafts${r.skipped ? `, ${r.skipped} were already in the library` : ''}`;
  } catch (err) {
    back(path, (err as Error).message, 'err');
  }
  revalidatePath(path);
  back(path, msg);
}

// ---------------- assets ----------------

export async function uploadAssetsAction(formData: FormData) {
  const { user, brand, role } = await requireBrand(str(formData.get('brand')));
  const path = `/b/${brand.slug}/assets`;
  if (!canEdit(role)) back(path, 'Your role can only view', 'err');
  const files = formData.getAll('files').filter((f): f is File => typeof f === 'object' && f !== null && 'arrayBuffer' in f && f.size > 0);
  if (!files.length) back(path, 'Choose at least one file', 'err');
  const productId = str(formData.get('productId')) || null;
  const source = (str(formData.get('source')) || 'upload') as 'upload' | 'designer' | 'ugc' | 'ai';
  const group = str(formData.get('group')).trim().slice(0, 80);
  const size = Math.max(0, Math.min(50, Math.round(Number(str(formData.get('groupSize'))) || 0)));
  const approve = str(formData.get('approve')) === '1' && canTransition('in_review', 'approved', role);
  // Sorted by file name, so "01.jpg … 60.jpg" fall into groups in order
  const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const groupOf = (i: number) => (size ? `${group || 'Set'} ${String(Math.floor(i / size) + 1).padStart(2, '0')}` : group || null);
  let added = 0;
  let dup = 0;
  let approved = 0;
  const errors: string[] = [];
  for (const [i, f] of sorted.entries()) {
    try {
      const r = await createAsset({
        brand,
        data: Buffer.from(await f.arrayBuffer()),
        fileName: f.name,
        mimeType: f.type,
        productId,
        angle: str(formData.get('angle')) || null,
        language: str(formData.get('language')) || null,
        source: ['upload', 'designer', 'ugc', 'ai'].includes(source) ? source : 'upload',
        route: groupOf(i),
        userId: user.id
      });
      if (r.duplicate) {
        dup++;
        // a file already in the library takes the new group, so it can join this ad set
        if (groupOf(i) && r.asset) await db.update(assets).set({ route: groupOf(i), productId: productId ?? r.asset.productId }).where(eq(assets.id, r.asset.id));
      } else added++;
      if (approve && !r.duplicate && r.asset) {
        for (const to of ['in_review', 'approved'] as const) await changeStatus({ brand, role, userId: user.id, itemType: 'asset', itemId: r.asset.id, to });
        approved++;
      }
    } catch (err) {
      errors.push((err as Error).message);
    }
  }
  await audit({ userId: user.id, brandId: brand.id, action: 'asset_upload', entityType: 'asset', detail: { added, dup, errors } });
  revalidatePath(path);
  const groups = size ? Math.ceil(sorted.length / size) : group ? 1 : 0;
  const msg = `Added ${added} file(s)${approved ? `, ${approved} approved` : ' as drafts'}${groups ? ` in ${groups} group(s)` : ''}${dup ? `, ${dup} already in the library` : ''}${errors.length ? `. Skipped: ${errors.join('; ')}` : ''}`;
  back(path, msg, errors.length && !added ? 'err' : 'ok');
}

export async function importDriveAction(formData: FormData) {
  const { user, brand, role } = await requireBrand(str(formData.get('brand')));
  const path = `/b/${brand.slug}/assets`;
  if (!canEdit(role)) back(path, 'Your role can only view', 'err');
  let msg: string;
  try {
    const r = await importDriveFolder(brand, str(formData.get('folder')), { productId: str(formData.get('productId')) || null, userId: user.id });
    await audit({ userId: user.id, brandId: brand.id, action: 'drive_import', entityType: 'asset', detail: r });
    msg = `Found ${r.found} files: ${r.added} added, ${r.skipped} already here${r.errors.length ? `, ${r.errors.length} failed` : ''}${r.truncated ? '. Stopped at 300; run again for the rest' : ''}`;
  } catch (err) {
    back(path, (err as Error).message, 'err');
  }
  revalidatePath(path);
  back(path, msg);
}

export async function updateAssetTagsAction(formData: FormData) {
  const { user, brand, role } = await requireBrand(str(formData.get('brand')));
  const id = str(formData.get('id'));
  const path = str(formData.get('returnTo')) || `/b/${brand.slug}/assets`;
  if (!canEdit(role)) back(path, 'Your role can only view', 'err');
  const set = {
    title: str(formData.get('title')).slice(0, 200) || 'Untitled',
    productId: str(formData.get('productId')) || null,
    angle: str(formData.get('angle')) || null,
    language: str(formData.get('language')) || null,
    notes: str(formData.get('notes')) || null,
    updatedAt: new Date()
  };
  await db.update(assets).set(set).where(and(eq(assets.id, id), eq(assets.brandId, brand.id)));
  await audit({ userId: user.id, brandId: brand.id, action: 'asset_tags', entityType: 'asset', entityId: id, detail: set });
  revalidatePath(path);
  back(path, 'Saved');
}

// ---------------- copy ----------------

const copySchema = z.object({
  productId: z.string().uuid().nullable(),
  angle: z.string().max(100).nullable(),
  language: z.string().min(1).max(40),
  primaryText: z.string().min(1, 'Primary text is needed').max(2200),
  headline: z.string().max(255),
  description: z.string().max(255),
  cta: z.string().max(40),
  backTranslation: z.string().max(4000).nullable(),
  claims: z.array(z.string().max(300)).max(20)
});

export async function saveCopyAction(formData: FormData) {
  const { user, brand, role } = await requireBrand(str(formData.get('brand')));
  const id = str(formData.get('id'));
  const path = `/b/${brand.slug}/copy`;
  if (!canEdit(role)) back(path, 'Your role can only view', 'err');
  const parsed = copySchema.safeParse({
    productId: str(formData.get('productId')) || null,
    angle: str(formData.get('angle')) || null,
    language: str(formData.get('language')) || 'English',
    primaryText: str(formData.get('primaryText')),
    headline: str(formData.get('headline')),
    description: str(formData.get('description')),
    cta: str(formData.get('cta')) || 'ORDER_NOW',
    backTranslation: str(formData.get('backTranslation')) || null,
    claims: lines(formData.get('claims'))
  });
  if (!parsed.success) back(path, parsed.error.issues.map(i => i.message).join('; '), 'err');
  if (id) {
    // Editing approved or live copy makes a new version, so what was approved stays on record.
    const [cur] = await db.select().from(copyVariants).where(and(eq(copyVariants.id, id), eq(copyVariants.brandId, brand.id))).limit(1);
    if (!cur) back(path, 'Copy not found', 'err');
    if (cur.status === 'draft') {
      await db.update(copyVariants).set({ ...parsed.data, updatedAt: new Date() }).where(eq(copyVariants.id, id));
      await audit({ userId: user.id, brandId: brand.id, action: 'copy_edit', entityType: 'copy', entityId: id });
    } else {
      const [nv] = await db
        .insert(copyVariants)
        .values({ ...parsed.data, brandId: brand.id, source: 'manual', status: 'draft', version: cur.version + 1, parentId: cur.id, createdBy: user.id })
        .returning({ id: copyVariants.id });
      await audit({ userId: user.id, brandId: brand.id, action: 'copy_new_version', entityType: 'copy', entityId: nv.id, detail: { parentId: cur.id } });
    }
  } else {
    const [c] = await db
      .insert(copyVariants)
      .values({ ...parsed.data, brandId: brand.id, source: 'manual', createdBy: user.id })
      .returning({ id: copyVariants.id });
    await audit({ userId: user.id, brandId: brand.id, action: 'copy_create', entityType: 'copy', entityId: c.id });
  }
  revalidatePath(path);
  back(path, 'Saved as draft');
}

// ---------------- review ----------------

export async function changeStatusAction(formData: FormData) {
  const { user, brand, role } = await requireBrand(str(formData.get('brand')));
  const path = str(formData.get('returnTo')) || `/b/${brand.slug}/review`;
  const to = str(formData.get('to'));
  const itemType = str(formData.get('itemType'));
  if (!(ITEM_STATUSES as readonly string[]).includes(to) || (itemType !== 'asset' && itemType !== 'copy')) back(path, 'Unknown step', 'err');
  try {
    await changeStatus({
      brand,
      role,
      userId: user.id,
      itemType,
      itemId: str(formData.get('id')),
      to: to as (typeof ITEM_STATUSES)[number],
      note: str(formData.get('note')) || undefined
    });
  } catch (err) {
    back(path, (err as Error).message, 'err');
  }
  revalidatePath(path);
  back(path, 'Updated');
}

// ---------------- settings ----------------

export async function saveBrandSettingsAction(formData: FormData) {
  const { user, brand, role } = await requireBrand(str(formData.get('brand')));
  const path = `/b/${brand.slug}/settings`;
  if (role !== 'admin') back(path, 'Only a brand admin can change settings', 'err');
  const envName = (v: string) => (v && !/^[A-Z][A-Z0-9_]{2,100}$/.test(v) ? null : v);
  const tokenEnv = envName(str(formData.get('shopifyTokenEnv')));
  const hookEnv = envName(str(formData.get('shopifyWebhookSecretEnv')));
  if (tokenEnv === null || hookEnv === null) back(path, 'Secret names must be like SHOPIFY_TOKEN_AKSHAYAVEDA (capitals, digits, _). Never paste the secret itself here.', 'err');
  const set = {
    name: str(formData.get('name')) || brand.name,
    code: (str(formData.get('code')) || brand.code).toUpperCase().slice(0, 8),
    website: str(formData.get('website')) || null,
    shopifyDomain: str(formData.get('shopifyDomain')) || null,
    shopifyTokenEnv: tokenEnv || null,
    shopifyWebhookSecretEnv: hookEnv || null,
    facebookPageId: str(formData.get('facebookPageId')) || null,
    instagramId: str(formData.get('instagramId')) || null,
    pixelId: str(formData.get('pixelId')) || null,
    languages: lines(formData.get('languages'), true),
    colors: brandColors(formData),
    voice: str(formData.get('voice')) || null,
    warningWords: lines(formData.get('warningWords'), true),
    updatedAt: new Date()
  };
  try {
    await db.update(brands).set(set).where(eq(brands.id, brand.id));
  } catch (err) {
    back(path, /unique/i.test((err as Error).message) ? 'That brand code is already used by another brand' : (err as Error).message, 'err');
  }
  await audit({ userId: user.id, brandId: brand.id, action: 'brand_settings', entityType: 'brand', entityId: brand.id, detail: set });
  revalidatePath(path);
  back(path, 'Saved');
}

function brandColors(formData: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of ['primary', 'accent', 'background', 'text', 'onPrimary']) {
    const v = str(formData.get(`color_${k}`));
    if (/^#[0-9a-f]{6}$/i.test(v)) out[k] = v;
  }
  return out;
}

export async function linkAdAccountAction(formData: FormData) {
  const { user, brand, role } = await requireBrand(str(formData.get('brand')));
  const path = `/b/${brand.slug}/settings`;
  if (role !== 'admin') back(path, 'Only a brand admin can change settings', 'err');
  const metaId = str(formData.get('metaAccountId')).replace(/^act_/, '');
  if (!/^\d{6,20}$/.test(metaId)) back(path, 'Ad account ID should be the number from Ads Manager (act_ prefix optional)', 'err');
  const tokenEnv = str(formData.get('tokenEnv'));
  if (tokenEnv && !/^[A-Z][A-Z0-9_]{2,100}$/.test(tokenEnv)) back(path, 'Token name must be like META_TOKEN_MAIN. Never paste the token itself here.', 'err');
  const [acct] = await db
    .insert(adAccounts)
    .values({ metaAccountId: metaId, name: str(formData.get('name')) || `act_${metaId}`, tokenEnv: tokenEnv || null, purchaseAction: str(formData.get('purchaseAction')) || null })
    .onConflictDoUpdate({
      target: adAccounts.metaAccountId,
      set: { name: str(formData.get('name')) || `act_${metaId}`, tokenEnv: tokenEnv || null, purchaseAction: str(formData.get('purchaseAction')) || null }
    })
    .returning();
  await db.insert(brandAdAccounts).values({ brandId: brand.id, adAccountId: acct.id }).onConflictDoNothing();
  await audit({ userId: user.id, brandId: brand.id, action: 'ad_account_link', entityType: 'ad_account', entityId: acct.id });
  revalidatePath(path);
  back(path, 'Ad account saved. Launches use the demo account until live Meta is switched on for it.');
}

export async function addInterestGroupAction(formData: FormData) {
  const { user, brand, role } = await requireBrand(str(formData.get('brand')));
  const path = `/b/${brand.slug}/settings`;
  if (!canEdit(role)) back(path, 'Your role can only view', 'err');
  const name = str(formData.get('name'));
  if (!name) back(path, 'Give the group a name', 'err');
  const [g] = await db
    .insert(interestGroups)
    .values({ brandId: brand.id, name, keywords: lines(formData.get('keywords'), true), notes: str(formData.get('notes')) || null })
    .returning({ id: interestGroups.id });
  await audit({ userId: user.id, brandId: brand.id, action: 'interest_group_add', entityType: 'interest_group', entityId: g.id });
  revalidatePath(path);
  back(path, 'Interest group added');
}

export async function addInterestGroupsBulkAction(formData: FormData) {
  const { user, brand, role } = await requireBrand(str(formData.get('brand')));
  const path = `/b/${brand.slug}/settings`;
  if (!canEdit(role)) back(path, 'Your role can only view', 'err');
  // One group per line: "Group name: interest, interest, interest"
  const parsed = lines(formData.get('bulk'))
    .map(l => {
      const i = l.indexOf(':');
      if (i < 1) return null;
      const name = l.slice(0, i).trim().slice(0, 120);
      const keywords = l.slice(i + 1).split(',').map(k => k.trim()).filter(Boolean).slice(0, 25);
      return name ? { name, keywords } : null;
    })
    .filter((g): g is { name: string; keywords: string[] } => !!g)
    .slice(0, 100);
  if (!parsed.length) back(path, 'Write one group per line as "Name: interest, interest"', 'err');
  const existing = await db.select({ id: interestGroups.id, name: interestGroups.name }).from(interestGroups).where(eq(interestGroups.brandId, brand.id));
  const byName = new Map(existing.map(g => [g.name.toLowerCase(), g.id]));
  let added = 0;
  let updated = 0;
  for (const g of parsed) {
    const id = byName.get(g.name.toLowerCase());
    if (id) {
      await db.update(interestGroups).set({ keywords: g.keywords, active: true }).where(eq(interestGroups.id, id));
      updated++;
    } else {
      await db.insert(interestGroups).values({ brandId: brand.id, name: g.name, keywords: g.keywords });
      added++;
    }
  }
  await audit({ userId: user.id, brandId: brand.id, action: 'interest_group_bulk', entityType: 'interest_group', detail: { added, updated } });
  revalidatePath(path);
  back(path, `${added} interest group(s) added${updated ? `, ${updated} updated` : ''}`);
}

export async function setMemberAction(formData: FormData) {
  const admin = await requireAdmin();
  const { brand } = await requireBrand(str(formData.get('brand')));
  const path = `/b/${brand.slug}/settings`;
  const email = str(formData.get('email')).toLowerCase();
  const role = str(formData.get('role'));
  const [u] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (!u) back(path, 'No login with that email yet. Create it under Team first.', 'err');
  if (role === 'remove') {
    await db.delete(brandMembers).where(and(eq(brandMembers.userId, u.id), eq(brandMembers.brandId, brand.id)));
  } else {
    if (!(BRAND_ROLES as readonly string[]).includes(role)) back(path, 'Unknown role', 'err');
    await db
      .insert(brandMembers)
      .values({ userId: u.id, brandId: brand.id, role: role as (typeof BRAND_ROLES)[number] })
      .onConflictDoUpdate({ target: [brandMembers.userId, brandMembers.brandId], set: { role: role as (typeof BRAND_ROLES)[number] } });
  }
  await audit({ userId: admin.id, brandId: brand.id, action: 'member_role', entityType: 'user', entityId: u.id, detail: { role } });
  revalidatePath(path);
  back(path, 'Access updated');
}

export async function createUserAction(formData: FormData) {
  const admin = await requireAdmin();
  const email = str(formData.get('email')).toLowerCase();
  const password = String(formData.get('password') ?? '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) back('/team', 'Enter a valid email', 'err');
  if (password.length < 10) back('/team', 'Password needs at least 10 characters', 'err');
  try {
    const [u] = await db
      .insert(users)
      .values({ email, name: str(formData.get('name')) || email, passHash: hashPassword(password), isAdmin: formData.get('isAdmin') === 'on' })
      .returning({ id: users.id });
    await audit({ userId: admin.id, action: 'user_create', entityType: 'user', entityId: u.id });
  } catch (err) {
    back('/team', /unique/i.test((err as Error).message) ? 'That email already has a login' : (err as Error).message, 'err');
  }
  revalidatePath('/team');
  back('/team', 'Login created. Give them access to brands in each brand\u2019s Settings.');
}

// ---------------- launches (Phase 2) ----------------

function rowsFromForm(formData: FormData): LaunchRowInput[] {
  const keys = formData.getAll('rowKey').map(String).filter(k => /^[a-z0-9]{4,16}$/i.test(k));
  return keys.map(k => {
    const f = (name: string) => str(formData.get(`row_${k}_${name}`));
    const num = (name: string, d: number) => {
      const n = Number(f(name));
      return Number.isFinite(n) && f(name) !== '' ? n : d;
    };
    const gender = f('gender');
    return {
      key: k,
      productId: /^[0-9a-f-]{36}$/i.test(f('productId')) ? f('productId') : '',
      language: f('language') || 'English',
      route: f('route').slice(0, 120) || null,
      interestGroupId: /^[0-9a-f-]{36}$/i.test(f('interestGroupId')) ? f('interestGroupId') : null,
      states: formData.getAll(`row_${k}_states`).map(String).filter(Boolean),
      pincodes: Array.from(new Set(f('pincodes').split(/[\s,;]+/).map(s => s.trim()).filter(Boolean))).slice(0, 2000),
      dailyBudget: num('dailyBudget', 300),
      adsCount: Math.round(num('adsCount', 4)),
      ageMin: Math.round(num('ageMin', 25)),
      ageMax: Math.round(num('ageMax', 60)),
      gender: gender === 'male' || gender === 'female' ? gender : 'all',
      items: (() => {
        try {
          return cleanItems(JSON.parse(f('items') || '[]'));
        } catch {
          return [];
        }
      })()
    };
  });
}

export async function createLaunchAction(formData: FormData) {
  const { user, brand, role } = await requireBrand(str(formData.get('brand')));
  const path = `/b/${brand.slug}/launch`;
  if (!canEdit(role)) back(path, 'Your role can only view', 'err');
  const accountId = str(formData.get('adAccountId'));
  let account: typeof adAccounts.$inferSelect | null = null;
  if (/^[0-9a-f-]{36}$/i.test(accountId)) {
    const [a] = await db
      .select({ a: adAccounts })
      .from(brandAdAccounts)
      .innerJoin(adAccounts, eq(adAccounts.id, brandAdAccounts.adAccountId))
      .where(and(eq(brandAdAccounts.brandId, brand.id), eq(adAccounts.id, accountId)))
      .limit(1);
    account = a?.a ?? null;
  }
  const wantLive = str(formData.get('mode')) === 'live';
  if (wantLive && !liveAllowed(account)) back(path, 'Live Meta is not switched on for that account yet, so use the demo account', 'err');
  const today = new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short' });
  const [l] = await db
    .insert(launches)
    .values({
      brandId: brand.id,
      adAccountId: account?.id ?? null,
      mode: wantLive ? 'live' : 'demo',
      input: {
        campaignName: str(formData.get('campaignName')) || `${brand.code} | ${today} | Launch`,
        objective: 'OUTCOME_SALES',
        urlTags: 'utm_source=facebook&utm_medium=paid&utm_campaign={{campaign.id}}&utm_term={{adset.id}}&utm_content={{ad.id}}',
        rows: [newRow(crypto.randomUUID().replace(/-/g, '').slice(0, 8))]
      },
      createdBy: user.id
    })
    .returning({ id: launches.id });
  await audit({ userId: user.id, brandId: brand.id, action: 'launch_create', entityType: 'launch', entityId: l.id, detail: { mode: wantLive ? 'live' : 'demo' } });
  redirect(`${path}/${l.id}`);
}

/** Copies a launch (themes, interests, budgets, every setting) to a new draft, for the same or another product. Nothing is built. */
export async function duplicateLaunchAction(formData: FormData) {
  const { user, brand, role } = await requireBrand(str(formData.get('brand')));
  const id = str(formData.get('id'));
  const path = `/b/${brand.slug}/launch/${id}`;
  if (!canEdit(role)) back(path, 'Your role can only view', 'err');
  const [launch] = await db.select().from(launches).where(and(eq(launches.id, id), eq(launches.brandId, brand.id))).limit(1);
  if (!launch) back(`/b/${brand.slug}/launch`, 'Launch not found', 'err');
  const productId = str(formData.get('productId'));
  let product: { id: string; title: string } | undefined;
  if (productId) {
    [product] = await db.select({ id: products.id, title: products.title }).from(products).where(and(eq(products.id, productId), eq(products.brandId, brand.id), isNull(products.removedAt))).limit(1);
    if (!product) back(path, 'Pick a product of this brand', 'err');
  }
  const newKey = () => crypto.randomUUID().replace(/-/g, '').slice(0, 8);
  const rows: LaunchRowInput[] = launch.input.rows.map(r => {
    const other = !!product && product.id !== r.productId;
    // A text written for one product doesn't fit another, so the copy uses that product's approved texts.
    return { ...r, key: newKey(), productId: product?.id ?? r.productId, copyId: other ? null : r.copyId ?? null };
  });
  const base = launch.input.campaignName.replace(/\s*\(copy( \d+)?\)$/i, '');
  const input = { ...launch.input, campaignName: `${base} (copy)`.slice(0, 200), rows };
  const [acc] = launch.adAccountId ? await db.select().from(adAccounts).where(eq(adAccounts.id, launch.adAccountId)).limit(1) : [];
  const mode = launch.mode === 'live' && acc && liveAllowed(acc) ? 'live' : 'demo';
  const [copy] = await db.insert(launches).values({ brandId: brand.id, adAccountId: launch.adAccountId, mode, input, createdBy: user.id }).returning({ id: launches.id });
  await audit({ userId: user.id, brandId: brand.id, action: 'launch_duplicate', entityType: 'launch', entityId: copy.id, detail: { from: id, productId: product?.id ?? null } });
  redirect(
    `/b/${brand.slug}/launch/${copy.id}?ok=${encodeURIComponent(
      `Copied ${rows.length} ad sets with their themes, interests and settings${product ? ` to ${product.title}` : ''}. Nothing is in Meta yet. Each ad set uses this product's images from the same folder name; any folder without images shows in red until you upload them.`
    )}`
  );
}

export async function launchAction(formData: FormData) {
  const { user, brand, role } = await requireBrand(str(formData.get('brand')));
  const id = str(formData.get('id'));
  const path = `/b/${brand.slug}/launch/${id}`;
  if (!canEdit(role)) back(path, 'Your role can only view', 'err');
  const [launch] = await db.select().from(launches).where(and(eq(launches.id, id), eq(launches.brandId, brand.id))).limit(1);
  if (!launch) back(`/b/${brand.slug}/launch`, 'Launch not found', 'err');
  if (launch.status === 'building') back(path, 'This launch is building; wait for it to finish', 'err');
  const op = str(formData.get('op'));

  if (op === 'copylive') {
    // A demo launch can't move to Meta; this makes a new live launch with the same plan, nothing built yet.
    if (role !== 'admin') back(path, 'Only an admin can start a live launch', 'err');
    const [acc] = launch.adAccountId ? await db.select().from(adAccounts).where(eq(adAccounts.id, launch.adAccountId)).limit(1) : [];
    if (!acc || !liveAllowed(acc)) back(path, 'Live Meta is not switched on for this ad account yet', 'err');
    const [copy] = await db
      .insert(launches)
      .values({ brandId: brand.id, adAccountId: acc.id, mode: 'live', input: launch.input, createdBy: user.id })
      .returning({ id: launches.id });
    await audit({ userId: user.id, brandId: brand.id, action: 'launch_copy_live', entityType: 'launch', entityId: copy.id, detail: { from: id } });
    redirect(`/b/${brand.slug}/launch/${copy.id}?ok=${encodeURIComponent('Live copy made. Nothing is in Meta yet: press Validate, then Build (paused).')}`);
  }
  // Every button first saves the form, so nothing typed is lost.
  let rows: LaunchRowInput[] = rowsFromForm(formData).map(r => {
    const old = launch.input.rows.find(x => x.key === r.key);
    // A built ad set's targeting can't change (its fields are locked), so keep what it was built with.
    const locked = !!launch.map.adsets?.[r.key] || !formData.has(`row_${r.key}_interestGroupId`);
    return {
      ...r,
      copyId: old?.copyId ?? null,
      interestGroupId: locked ? old?.interestGroupId ?? null : r.interestGroupId,
      items: locked ? old?.items ?? [] : r.items?.length ? r.items : undefined
    };
  });
  // Every Ads Manager setting from the settings panel (budget type, bid, placements, attribution…).
  let settings = launch.input.settings;
  if (formData.has('settings')) {
    try {
      settings = normalizeSettings(JSON.parse(str(formData.get('settings'))), normalizeSettings(launch.input.settings ?? {}));
    } catch {
      /* keep the saved settings */
    }
  }
  if (op === 'add') {
    const last = rows.at(-1);
    rows = [...rows, { ...(last ?? newRow('x')), key: crypto.randomUUID().replace(/-/g, '').slice(0, 8) }];
  }
  let groupNote = '';
  if (op === 'groups') {
    const productId = str(formData.get('gProduct'));
    const language = str(formData.get('gLanguage')) || 'English';
    const total = Number(str(formData.get('gBudget')));
    if (!/^[0-9a-f-]{36}$/i.test(productId)) back(path, 'Pick the product first', 'err');
    const imgs = await db
      .select({ route: assets.route })
      .from(assets)
      .where(and(eq(assets.brandId, brand.id), eq(assets.productId, productId), eq(assets.status, 'approved'), eq(assets.kind, 'image')));
    const counts = new Map<string, number>();
    for (const a of imgs) if (a.route) counts.set(a.route, (counts.get(a.route) ?? 0) + 1);
    const names = [...counts.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (!names.length) back(path, 'No approved images with a group for that product yet. Upload them with a group on the Assets page.', 'err');
    const template = rows.find(r => r.productId === productId) ?? rows.at(-1) ?? newRow('x', productId, language);
    const have = new Set(rows.filter(r => r.productId === productId).map(r => r.route ?? ''));
    const per = Number.isFinite(total) && total > 0 ? Math.floor(total / names.length) : template.dailyBudget;
    // keep ad sets already in the plan; add one for every group not yet in it
    rows = rows.filter(r => r.productId || r.route);
    for (const name of names) {
      if (have.has(name)) continue;
      rows.push({ ...template, key: crypto.randomUUID().replace(/-/g, '').slice(0, 8), productId, language, route: name, adsCount: counts.get(name) ?? 4, dailyBudget: per });
    }
    // Optional: interest group names, one per line, in ad set order (line 1 → first group)
    const wanted = lines(formData.get('gInterests'));
    if (wanted.length) {
      const groups = await db
        .select({ id: interestGroups.id, name: interestGroups.name, brandId: interestGroups.brandId })
        .from(interestGroups)
        .where(and(eq(interestGroups.active, true), or(isNull(interestGroups.brandId), eq(interestGroups.brandId, brand.id))));
      const find = (n: string) => {
        const k = n.replace(/^\s*\d+[.)]\s*/, '').trim().toLowerCase();
        return groups.filter(g => g.name.toLowerCase() === k).sort((a, b) => Number(!!b.brandId) - Number(!!a.brandId))[0];
      };
      const unknown: string[] = [];
      const ordered = rows.filter(r => r.productId === productId && r.route && counts.has(r.route)).sort((a, b) => a.route!.localeCompare(b.route!, undefined, { numeric: true }));
      ordered.forEach((r, i) => {
        if (!wanted[i]) return;
        const g = find(wanted[i]);
        if (g) r.interestGroupId = g.id;
        else unknown.push(wanted[i]);
      });
      if (unknown.length) groupNote = `No interest group named: ${unknown.slice(0, 5).join(', ')}${unknown.length > 5 ? '…' : ''}. Add them in Settings, or pick from each ad set's list.`;
      else if (wanted.length !== ordered.length) groupNote = `${wanted.length} interest group(s) for ${ordered.length} ad sets; the rest keep the first ad set's.`;
    }
    if (Number.isFinite(total) && total > 0) rows = rows.map(r => (r.productId === productId ? { ...r, dailyBudget: per } : r));
  }
  if (op.startsWith('remove:')) {
    const k = op.slice(7);
    if (launch.map.adsets?.[k]) back(path, 'That ad set is already built, so it stays in the launch', 'err');
    rows = rows.filter(r => r.key !== k);
  }
  const input = {
    ...launch.input,
    settings,
    campaignName: launch.map.campaignId ? launch.input.campaignName : str(formData.get('campaignName')).slice(0, 200),
    urlTags: str(formData.get('urlTags')).slice(0, 500),
    rows
  };
  const changed = JSON.stringify(input) !== JSON.stringify(launch.input);
  await db
    .update(launches)
    .set({ input, status: changed ? 'draft' : launch.status, validatedAt: changed ? null : launch.validatedAt, updatedAt: new Date() })
    .where(eq(launches.id, id));

  if (op === 'validate') {
    const fresh = { ...launch, input, map: launch.map };
    const r = await validateLaunch(brand, fresh);
    await audit({ userId: user.id, brandId: brand.id, action: 'launch_validate', entityType: 'launch', entityId: id, detail: r });
    revalidatePath(path);
    back(path, r.ok ? 'Validate passed. Nothing was created.' : 'Validate found problems; see the log', r.ok ? 'ok' : 'err');
  }
  if (op === 'build') {
    if (role !== 'admin' && role !== 'reviewer') back(path, 'Only a reviewer or admin can build', 'err');
    if (launch.mode === 'live' && role !== 'admin') back(path, 'Only an admin can build in live Meta', 'err');
    // Build checks first by itself when anything changed since the last check, so there's no "validate first" loop.
    if (changed || !launch.validatedAt) {
      const v = await validateLaunch(brand, { ...launch, input, map: launch.map });
      if (!v.ok) {
        revalidatePath(path);
        back(path, 'Nothing was created: the check found problems (see the red lines and the log). Fix them here and press Build again.', 'err');
      }
    }
    let msg: string;
    try {
      const r = await buildLaunch(brand, id);
      await audit({ userId: user.id, brandId: brand.id, action: 'launch_build', entityType: 'launch', entityId: id, detail: r });
      if (r.refused) {
        revalidatePath(path);
        back(path, `Meta refused ${r.refused} ad set(s), so no ad set was created (the paused campaign is kept and reused). The reason is in red above. Change it and press Build again.`, 'err');
      }
      msg = `${r.doneAds} of ${r.total} ads exist, all paused${r.failures ? `. ${r.failures} problem(s), shown in red above; press Build again to retry them` : ''}`;
    } catch (e) {
      back(path, (e as Error).message, 'err');
    }
    revalidatePath(path);
    back(path, msg);
  }
  revalidatePath(path);
  back(path, op === 'add' ? 'Ad set added' : op === 'groups' ? `${rows.length} ad set(s) in the plan, one per group${groupNote ? `. ${groupNote}` : ''}` : op.startsWith('remove:') ? 'Ad set removed' : 'Saved');
}

export async function saveRulesAction(formData: FormData) {
  const { user, brand, role } = await requireBrand(str(formData.get('brand')));
  const path = `/b/${brand.slug}/settings`;
  if (role !== 'admin') back(path, 'Only a brand admin can change the rules', 'err');
  const rules = normalizeRules({
    spendThreshold: str(formData.get('spendThreshold')),
    ctrBadBelow: str(formData.get('ctrBadBelow')),
    ctrGoodAtLeast: str(formData.get('ctrGoodAtLeast')),
    zindaMinPurchases: str(formData.get('zindaMinPurchases')),
    scale: {
      cppMin: str(formData.get('cppMin')),
      cppMax: str(formData.get('cppMax')),
      spentPctMin: str(formData.get('spentPctMin')),
      spentPctMax: str(formData.get('spentPctMax')),
      minPurchases: str(formData.get('minPurchases')),
      pct: str(formData.get('pct'))
    }
  });
  await db.update(brands).set({ adRules: rules, updatedAt: new Date() }).where(eq(brands.id, brand.id));
  await audit({ userId: user.id, brandId: brand.id, action: 'ad_rules', entityType: 'brand', entityId: brand.id, detail: rules });
  revalidatePath(path);
  back(path, 'Rules saved');
}

// ---------------- AI copy and ad images (Phase 2) ----------------

export async function generateCopyAction(formData: FormData) {
  const { user, brand, role } = await requireBrand(str(formData.get('brand')));
  const id = str(formData.get('id'));
  const path = `/b/${brand.slug}/products/${id}`;
  if (!canEdit(role)) back(path, 'Your role can only view', 'err');
  let msg: string;
  try {
    const r = await generateCopy(
      brand,
      id,
      {
        languages: formData.getAll('languages').map(String),
        angles: formData.getAll('angles').map(String),
        perAngle: Number(str(formData.get('perAngle')) || '1'),
        offer: str(formData.get('offer')).slice(0, 200) || undefined,
        notes: str(formData.get('notes')).slice(0, 1000) || undefined
      },
      user.id
    );
    msg = r.writer !== 'demo' ? `${writerLabel(r.writer)} wrote ${r.added} drafts. They are on the Review tab.` : `Added ${r.added} demo drafts (sample wording; turn on Gemini in the deploy settings for real drafts)`;
  } catch (err) {
    back(path, (err as Error).message, 'err');
  }
  revalidatePath(path);
  back(path, msg);
}

export async function suggestFieldsAction(formData: FormData) {
  const { user, brand, role } = await requireBrand(str(formData.get('brand')));
  const id = str(formData.get('id'));
  const path = `/b/${brand.slug}/products/${id}`;
  if (!canEdit(role)) back(path, 'Your role can only view', 'err');
  let msg: string;
  try {
    const r = await suggestProductFields(brand, id, user.id);
    msg = r.filled.length ? `Filled ${r.filled.length} empty field(s) from the Shopify description. Check them and save.` : 'Nothing to fill: those fields already have text, or the description says nothing about them';
  } catch (err) {
    back(path, (err as Error).message, 'err');
  }
  revalidatePath(path);
  back(path, msg);
}

export async function generateImagesAction(formData: FormData) {
  const { user, brand, role } = await requireBrand(str(formData.get('brand')));
  const id = str(formData.get('id'));
  const path = `/b/${brand.slug}/products/${id}`;
  if (!canEdit(role)) back(path, 'Your role can only view', 'err');
  let msg: string;
  try {
    const r = await generateImages(
      brand,
      id,
      {
        photo: str(formData.get('photo')) || undefined,
        layouts: formData.getAll('layouts').map(String).filter((l): l is LayoutKey => (LAYOUT_KEYS as string[]).includes(l)),
        sizes: formData.getAll('sizes').map(String).filter((s): s is SizeKey => (SIZE_KEYS as string[]).includes(s)),
        language: str(formData.get('language')) || 'English',
        headline: str(formData.get('headline')).slice(0, 120) || undefined,
        subline: str(formData.get('subline')).slice(0, 120) || undefined,
        offer: str(formData.get('offer')).slice(0, 60) || undefined,
        benefits: lines(formData.get('benefits')).slice(0, 3).map(b => b.slice(0, 80)),
        cta: str(formData.get('cta')) || undefined,
        angle: str(formData.get('angle')) || undefined
      },
      user.id
    );
    msg = `Made ${r.added} ad image(s) as drafts${r.duplicates ? `, ${r.duplicates} matched images already in the library` : ''}${r.hadPhoto ? '' : '. This product has no photo, so the images have none'}`;
  } catch (err) {
    back(path, (err as Error).message, 'err');
  }
  revalidatePath(path);
  back(path, msg);
}

export async function generateCatalogAction(formData: FormData) {
  const { user, brand, role } = await requireBrand(str(formData.get('brand')));
  const path = `/b/${brand.slug}/products`;
  if (!canEdit(role)) back(path, 'Your role can only view', 'err');
  let msg: string;
  try {
    const r = await generateForCatalog(brand, user.id);
    if (!r.results.length) msg = 'Every product marked "Advertise" already has AI drafts';
    else {
      const ok = r.results.filter(x => !x.error);
      const failed = r.results.filter(x => x.error);
      msg = `Drafted ${ok.length} product(s): ${ok.reduce((n, x) => n + x.copy, 0)} copy drafts and ${ok.reduce((n, x) => n + x.images, 0)} images.`;
      if (failed.length) msg += ` Failed: ${failed.map(f => `${f.product} (${f.error})`).join('; ')}.`;
      if (r.remaining) msg += ` ${r.remaining} more to go; press the button again.`;
    }
  } catch (err) {
    back(path, (err as Error).message, 'err');
  }
  revalidatePath(path);
  back(path, msg);
}

// ---------------- Ad Creative Studio inbox ----------------

export async function inboxAction(formData: FormData) {
  const { user, brand, role } = await requireBrand(str(formData.get('brand')));
  const backTo = str(formData.get('back'));
  const path = backTo.startsWith(`/b/${brand.slug}/`) ? backTo : `/b/${brand.slug}/inbox`;
  if (!canEdit(role)) back(path, 'Your role can only view', 'err');
  const ids = formData.getAll('ids').map(String).filter(id => /^[0-9a-f-]{36}$/i.test(id));
  const op = str(formData.get('op'));
  if (!ids.length) back(path, 'Tick at least one image first', 'err');
  let msg: string;
  try {
    if (op === 'accept') {
      const r = await acceptInbox(brand, ids, user.id);
      msg = `Moved ${r.accepted} image(s) into the asset library as Drafts`;
      if (r.needsProduct) msg += `. ${r.needsProduct} need a product first`;
    } else if (op === 'dismiss') {
      msg = `Dismissed ${await dismissInbox(brand, ids, user.id)} image(s)`;
    } else if (op === 'assign') {
      const productId = str(formData.get('productId'));
      msg = `Matched ${await assignInboxProduct(brand, ids, productId, user.id)} image(s) to the product`;
    } else {
      back(path, 'Unknown action', 'err');
    }
  } catch (err) {
    back(path, (err as Error).message, 'err');
  }
  revalidatePath(path);
  back(path, msg);
}

// ---------------- Meta access check (reads only) ----------------

export async function checkMetaAccessAction(formData: FormData) {
  const { user, brand, role } = await requireBrand(str(formData.get('brand')));
  const path = `/b/${brand.slug}/settings`;
  if (role !== 'admin') back(path, 'Only a brand admin can check Meta access', 'err');
  const id = str(formData.get('account'));
  const [link] = await db
    .select({ a: adAccounts })
    .from(brandAdAccounts)
    .innerJoin(adAccounts, eq(adAccounts.id, brandAdAccounts.adAccountId))
    .where(and(eq(brandAdAccounts.brandId, brand.id), eq(brandAdAccounts.adAccountId, id)))
    .limit(1);
  if (!link) back(path, 'That ad account is not linked to this brand', 'err');
  let msg: string;
  let ok = false;
  try {
    const r = await checkAccountAccess(brand, link.a);
    ok = r.ok;
    const f = r.found;
    const seen = [f.account && `account "${f.account}" (${f.currency})`, f.page && `Page "${f.page}"`, f.instagram && `Instagram @${f.instagram}`, f.pixel && `pixel "${f.pixel}"`].filter(Boolean).join(', ');
    msg = `${r.ok ? 'Meta access works' : 'Meta access has problems'}${seen ? `. The token can see ${seen}` : ''}.${r.problems.length ? ` ${r.problems.join('. ')}.` : ''}`;
  } catch (err) {
    msg = (err as Error).message;
  }
  await audit({ userId: user.id, brandId: brand.id, action: 'meta_access_check', entityType: 'ad_account', entityId: id, detail: { ok } });
  back(path, msg, ok ? 'ok' : 'err');
}

/** Dashboard Refresh: asks Meta again for this view and saves the answer. Reads only. */
export async function refreshDashboardAction(input: { brand: string; account: string; view: string; range: string; since: string; until: string; breakdown?: string }): Promise<{ ok: boolean; error?: string; ms: number }> {
  const t0 = Date.now();
  const { brand } = await requireBrand(String(input.brand));
  const accounts = await brandAccounts(brand);
  const account = accounts.find(a => a.id === input.account) ?? null;
  if (!account) return { ok: false, error: 'This ad account is not linked to the brand', ms: 0 };
  const view = (DASH_VIEWS.find(([k]) => k === input.view)?.[0] ?? 'overview') as DashView;
  const breakdown = (BREAKDOWNS.find(([k]) => k === input.breakdown)?.[0] ?? 'age') as BreakdownKind;
  const range = parseRange(String(input.range ?? ''), String(input.since ?? ''), String(input.until ?? ''));
  const { value } = await withFreshness('refresh', () => fetchDashboard(brand, account, accounts, view, range, { breakdown }));
  return { ok: !value.error, error: value.error ?? undefined, ms: Date.now() - t0 };
}

/** Dashboard "Fetch now": reads Meta into the database for this account (reads only). Runs until done; the page polls its progress. */
export async function startMetaSyncAction(input: { brand: string; account: string }): Promise<{ ok: boolean; status: string; error?: string | null }> {
  const { brand } = await requireBrand(String(input.brand));
  const accounts = await brandAccounts(brand);
  const account = accounts.find(a => a.id === input.account);
  if (!account) return { ok: false, status: 'failed', error: 'This ad account is not linked to the brand' };
  if (!tokenFrom(account.tokenEnv)) return { ok: false, status: 'failed', error: 'No Meta token for this account on the server' };
  const mode = (await hasBackfill(account.metaAccountId)) ? 'quick' : 'backfill';
  const r = await runMetaSync(account, mode, 'button');
  return { ok: r.status !== 'failed', status: r.status, error: r.error ?? null };
}

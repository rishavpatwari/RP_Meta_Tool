import {
  pgTable,
  uuid,
  text,
  boolean,
  integer,
  numeric,
  jsonb,
  timestamp,
  primaryKey,
  uniqueIndex,
  index,
  bigint,
  smallint,
  date,
  doublePrecision,
  bigserial
} from 'drizzle-orm/pg-core';

/** Review lifecycle shared by assets and copy. "live" is only set by the launch engine (Phase 2). */
export const ITEM_STATUSES = ['draft', 'in_review', 'approved', 'live', 'retired'] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

export const BRAND_ROLES = ['admin', 'editor', 'reviewer', 'viewer'] as const;
export type BrandRole = (typeof BRAND_ROLES)[number];

export const ASSET_SOURCES = ['shopify', 'upload', 'drive', 'ai', 'designer', 'ugc'] as const;
export const ASPECTS = ['4:5', '9:16', '1:1', 'other'] as const;
export const LICENCE_TYPES = ['AYUSH', 'FSSAI', 'OTHER'] as const;

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  passHash: text('pass_hash').notNull(),
  isAdmin: boolean('is_admin').notNull().default(false),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt()
});

/** A brand is a first-class record. Secrets are never stored here: only the NAME of the env var / secret. */
export const brands = pgTable('brands', {
  id: uuid('id').primaryKey().defaultRandom(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  /** Short code used in campaign and ad names, e.g. AV, DN, PP */
  code: text('code').notNull().unique(),
  website: text('website'),
  shopifyDomain: text('shopify_domain'),
  shopifyTokenEnv: text('shopify_token_env'),
  shopifyWebhookSecretEnv: text('shopify_webhook_secret_env'),
  facebookPageId: text('facebook_page_id'),
  instagramId: text('instagram_id'),
  pixelId: text('pixel_id'),
  languages: text('languages').array().notNull().default([]),
  voice: text('voice'),
  colors: jsonb('colors').$type<Record<string, string>>().notNull().default({}),
  /** Extra words this brand wants flagged (warnings only, never blocking). */
  warningWords: text('warning_words').array().notNull().default([]),
  /** Wastage and scaling thresholds (see lib/rules/wastage.ts); empty = defaults. */
  adRules: jsonb('ad_rules').$type<Record<string, unknown>>().notNull().default({}),
  /** This brand's launch defaults (lib/launch/settings.ts); empty = the tool's defaults. */
  launchDefaults: jsonb('launch_defaults').$type<Record<string, unknown>>().notNull().default({}),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt()
});

export const brandMembers = pgTable(
  'brand_members',
  {
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    brandId: uuid('brand_id').notNull().references(() => brands.id, { onDelete: 'cascade' }),
    role: text('role').$type<BrandRole>().notNull().default('viewer')
  },
  t => [primaryKey({ columns: [t.userId, t.brandId] })]
);

/** Meta ad accounts. One account can carry several brands, one brand can use several accounts. */
export const adAccounts = pgTable('ad_accounts', {
  id: uuid('id').primaryKey().defaultRandom(),
  metaAccountId: text('meta_account_id').notNull().unique(),
  name: text('name').notNull(),
  tokenEnv: text('token_env'),
  /** Meta action type counted as a purchase for this account, e.g. a custom conversion; empty = Meta's purchase. */
  purchaseAction: text('purchase_action'),
  notes: text('notes'),
  createdAt: createdAt()
});

export const brandAdAccounts = pgTable(
  'brand_ad_accounts',
  {
    brandId: uuid('brand_id').notNull().references(() => brands.id, { onDelete: 'cascade' }),
    adAccountId: uuid('ad_account_id').notNull().references(() => adAccounts.id, { onDelete: 'cascade' })
  },
  t => [primaryKey({ columns: [t.brandId, t.adAccountId] })]
);

export type ProductImage = { id: string; url: string; altText: string | null; width: number | null; height: number | null };
export type ProductVariant = { id: string; title: string; sku: string | null; price: string; compareAtPrice: string | null; available: boolean };

export const products = pgTable(
  'products',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    brandId: uuid('brand_id').notNull().references(() => brands.id, { onDelete: 'cascade' }),
    // ---- from Shopify (overwritten on every sync) ----
    shopifyId: text('shopify_id').notNull(),
    handle: text('handle').notNull(),
    title: text('title').notNull(),
    descriptionHtml: text('description_html').notNull().default(''),
    productType: text('product_type'),
    vendor: text('vendor'),
    tags: text('tags').array().notNull().default([]),
    shopifyStatus: text('shopify_status').notNull(),
    onlineUrl: text('online_url'),
    priceMin: numeric('price_min'),
    priceMax: numeric('price_max'),
    compareAtMax: numeric('compare_at_max'),
    currency: text('currency'),
    featuredImageUrl: text('featured_image_url'),
    images: jsonb('images').$type<ProductImage[]>().notNull().default([]),
    variants: jsonb('variants').$type<ProductVariant[]>().notNull().default([]),
    shopifyUpdatedAt: timestamp('shopify_updated_at', { withTimezone: true }),
    syncedAt: timestamp('synced_at', { withTimezone: true }),
    /** Set when the product disappears from Shopify; its live ads should be reviewed. */
    removedAt: timestamp('removed_at', { withTimezone: true }),
    // ---- ad-only fields (never touched by sync) ----
    adCode: text('ad_code'),
    claimsToTest: text('claims_to_test').array().notNull().default([]),
    heroIngredients: text('hero_ingredients').array().notNull().default([]),
    audienceNotes: text('audience_notes'),
    licenceType: text('licence_type'),
    priority: integer('priority').notNull().default(0),
    advertise: boolean('advertise').notNull().default(false),
    /** Fingerprint of the product facts the automatic ad texts were written from; a change rewrites them. */
    autoCopyHash: text('auto_copy_hash'),
    createdAt: createdAt(),
    updatedAt: updatedAt()
  },
  t => [uniqueIndex('products_brand_shopify_uq').on(t.brandId, t.shopifyId), index('products_brand_idx').on(t.brandId)]
);

export const assets = pgTable(
  'assets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    brandId: uuid('brand_id').notNull().references(() => brands.id, { onDelete: 'cascade' }),
    productId: uuid('product_id').references(() => products.id, { onDelete: 'set null' }),
    title: text('title').notNull(),
    kind: text('kind').$type<'image' | 'video'>().notNull(),
    storageKey: text('storage_key').notNull(),
    mimeType: text('mime_type').notNull(),
    bytes: integer('bytes').notNull(),
    width: integer('width'),
    height: integer('height'),
    aspect: text('aspect').notNull().default('other'),
    angle: text('angle'),
    language: text('language'),
    source: text('source').notNull(),
    status: text('status').$type<ItemStatus>().notNull().default('draft'),
    version: integer('version').notNull().default(1),
    /** Earlier version of the same creative, if this is a revision. */
    parentId: uuid('parent_id'),
    /** Where it came from outside the tool: Drive file id, Shopify image id ... */
    externalRef: text('external_ref'),
    sha256: text('sha256').notNull(),
    notes: text('notes'),
    /** Creative route the image came from (Ad Creative Studio), used to filter launches and compare results. */
    route: text('route'),
    /** Meta image hash / video id per ad account, filled in Phase 2 so a reuse never uploads twice. */
    metaRefs: jsonb('meta_refs').$type<Record<string, string>>().notNull().default({}),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt()
  },
  t => [
    index('assets_brand_idx').on(t.brandId),
    index('assets_product_idx').on(t.productId),
    uniqueIndex('assets_brand_sha_uq').on(t.brandId, t.sha256)
  ]
);

export const copyVariants = pgTable(
  'copy_variants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    brandId: uuid('brand_id').notNull().references(() => brands.id, { onDelete: 'cascade' }),
    productId: uuid('product_id').references(() => products.id, { onDelete: 'set null' }),
    angle: text('angle'),
    language: text('language').notNull().default('English'),
    primaryText: text('primary_text').notNull(),
    headline: text('headline').notNull().default(''),
    description: text('description').notNull().default(''),
    cta: text('cta').notNull().default('ORDER_NOW'),
    /** English back-translation for reviewers who don't read the language. */
    backTranslation: text('back_translation'),
    claims: text('claims').array().notNull().default([]),
    source: text('source').notNull().default('manual'),
    status: text('status').$type<ItemStatus>().notNull().default('draft'),
    version: integer('version').notNull().default(1),
    parentId: uuid('parent_id'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt()
  },
  t => [index('copy_brand_idx').on(t.brandId)]
);

/**
 * Images sent by Ad Creative Studio, waiting on the product page until someone picks them.
 * Accepting one copies it into the asset library as a Draft; dismissing keeps the record so a resend is ignored.
 */
export const INBOX_STATUSES = ['new', 'accepted', 'dismissed'] as const;
export type InboxStatus = (typeof INBOX_STATUSES)[number];

export const creativeInbox = pgTable(
  'creative_inbox',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    brandId: uuid('brand_id').notNull().references(() => brands.id, { onDelete: 'cascade' }),
    /** Null when the sender's product could not be matched; it then waits on the brand inbox for someone to pick one. */
    productId: uuid('product_id').references(() => products.id, { onDelete: 'set null' }),
    /** What the sender said about the product, kept for matching by hand. */
    productRef: text('product_ref'),
    /** The sender's own id for this image; a resend with the same id is ignored. */
    externalId: text('external_id').notNull(),
    source: text('source').notNull().default('creative-studio'),
    route: text('route').notNull(),
    language: text('language'),
    title: text('title'),
    storageKey: text('storage_key').notNull(),
    mimeType: text('mime_type').notNull(),
    bytes: integer('bytes').notNull(),
    width: integer('width'),
    height: integer('height'),
    aspect: text('aspect').notNull().default('other'),
    sha256: text('sha256').notNull(),
    /** Reference ad, quality score and anything else the sender wants to show. Shown as text, never followed. */
    details: jsonb('details').$type<Record<string, string | number | null>>().notNull().default({}),
    status: text('status').$type<InboxStatus>().notNull().default('new'),
    assetId: uuid('asset_id').references(() => assets.id, { onDelete: 'set null' }),
    decidedBy: uuid('decided_by').references(() => users.id, { onDelete: 'set null' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: createdAt()
  },
  t => [uniqueIndex('inbox_source_external_uq').on(t.brandId, t.source, t.externalId), index('inbox_brand_status_idx').on(t.brandId, t.status)]
);

/** Every status change on an asset or copy, with who did it and the warnings shown at the time. */
export const reviews = pgTable(
  'reviews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    brandId: uuid('brand_id').notNull().references(() => brands.id, { onDelete: 'cascade' }),
    itemType: text('item_type').$type<'asset' | 'copy'>().notNull(),
    itemId: uuid('item_id').notNull(),
    fromStatus: text('from_status').notNull(),
    toStatus: text('to_status').notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    note: text('note'),
    warnings: jsonb('warnings').$type<string[]>().notNull().default([]),
    createdAt: createdAt()
  },
  t => [index('reviews_item_idx').on(t.itemType, t.itemId)]
);

/** brandId null = shared group (the 36 groups carried over from meta-unified-studio). */
export const interestGroups = pgTable('interest_groups', {
  id: uuid('id').primaryKey().defaultRandom(),
  brandId: uuid('brand_id').references(() => brands.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  keywords: text('keywords').array().notNull().default([]),
  /** Exact Meta targeting picked in the picker (interests, behaviours, demographics); used as is, never searched again */
  items: jsonb('items').$type<Array<{ id: string; name: string; type: string; path?: string; size?: number | null }>>().notNull().default([]),
  notes: text('notes'),
  source: text('source').notNull().default('custom'),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt()
});

export const offers = pgTable('offers', {
  id: uuid('id').primaryKey().defaultRandom(),
  brandId: uuid('brand_id').notNull().references(() => brands.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description'),
  discountCode: text('discount_code'),
  startsAt: timestamp('starts_at', { withTimezone: true }),
  endsAt: timestamp('ends_at', { withTimezone: true }),
  productIds: uuid('product_ids').array().notNull().default([]),
  createdAt: createdAt()
});

export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    brandId: uuid('brand_id').references(() => brands.id, { onDelete: 'cascade' }),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    detail: jsonb('detail').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt()
  },
  t => [index('audit_brand_idx').on(t.brandId, t.createdAt)]
);

export const syncRuns = pgTable('sync_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  brandId: uuid('brand_id').notNull().references(() => brands.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  ok: boolean('ok'),
  counts: jsonb('counts').$type<Record<string, number>>().notNull().default({}),
  error: text('error')
});

// ---------------- Phase 2: launches ----------------

export const LAUNCH_STATUSES = ['draft', 'ready', 'building', 'built', 'partial', 'failed'] as const;
export type LaunchStatus = (typeof LAUNCH_STATUSES)[number];

export type LaunchRowInput = {
  key: string;
  productId: string;
  /** Only use images from this Creative Studio route; empty = any approved image. */
  route?: string | null;
  language: string;
  interestGroupId: string | null;
  states: string[];
  pincodes: string[];
  dailyBudget: number;
  adsCount: number;
  ageMin: number;
  ageMax: number;
  gender: 'all' | 'male' | 'female';
  /** Use only this approved copy; empty = every approved copy for the product and language, in turn. */
  copyId?: string | null;
  /** Exact Meta targeting picked for this ad set (overrides the interest group) */
  items?: Array<{ id: string; name: string; type: string; path?: string; size?: number | null }>;
};

export type LaunchInput = {
  campaignName: string;
  objective: 'OUTCOME_SALES';
  urlTags: string;
  rows: LaunchRowInput[];
  /** Every Ads Manager choice (lib/launch/settings.ts); missing = the defaults */
  settings?: unknown;
};

/** What the build has made so far: row/ad keys to Meta ids. Saved after every object so a rerun never repeats. */
export type LaunchMap = {
  campaignId?: string;
  adsets: Record<string, string>;
  ads: Record<string, string>;
  creatives: Record<string, string>;
  images: Record<string, string>;
};

export const launches = pgTable(
  'launches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    brandId: uuid('brand_id').notNull().references(() => brands.id, { onDelete: 'cascade' }),
    adAccountId: uuid('ad_account_id').references(() => adAccounts.id, { onDelete: 'set null' }),
    /** demo = the pretend Meta account; live = the real Marketing API */
    mode: text('mode').$type<'demo' | 'live'>().notNull().default('demo'),
    status: text('status').$type<LaunchStatus>().notNull().default('draft'),
    input: jsonb('input').$type<LaunchInput>().notNull(),
    map: jsonb('map').$type<LaunchMap>().notNull().default({ adsets: {}, ads: {}, creatives: {}, images: {} }),
    log: jsonb('log').$type<Array<{ at: string; level: 'info' | 'warn' | 'error'; text: string }>>().notNull().default([]),
    validatedAt: timestamp('validated_at', { withTimezone: true }),
    builtAt: timestamp('built_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt()
  },
  t => [index('launches_brand_idx').on(t.brandId)]
);

/** Objects "created" in demo mode: what Meta would hold, so the whole flow can be tried with no ad account. */
export const demoObjects = pgTable(
  'demo_objects',
  {
    id: text('id').primaryKey(),
    accountKey: text('account_key').notNull(),
    kind: text('kind').$type<'campaign' | 'adset' | 'creative' | 'ad' | 'image'>().notNull(),
    parentId: text('parent_id'),
    name: text('name').notNull(),
    status: text('status').notNull().default('PAUSED'),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt()
  },
  t => [index('demo_objects_account_idx').on(t.accountKey, t.kind)]
);

/**
 * Saved copies of what Meta returned for the dashboard, so the page opens from the database
 * at once and only a Refresh (or a stale copy) goes back to Meta. One row per question asked.
 */
export const metaReads = pgTable(
  'meta_reads',
  {
    key: text('key').primaryKey(),
    accountKey: text('account_key').notNull(),
    value: jsonb('value').$type<unknown>().notNull(),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
    usedAt: timestamp('used_at', { withTimezone: true }).notNull().defaultNow()
  },
  t => [index('meta_reads_account_idx').on(t.accountKey), index('meta_reads_used_idx').on(t.usedAt)]
);

// ---------------------------------------------------------------------------
// Meta numbers kept in our own database by the 30-minute sync. The dashboard
// and the ZIP download read these tables; nothing here writes to Meta.

/** Campaigns, ad sets and ads as Meta last described them, with the brand each belongs to. */
export const metaObjects = pgTable(
  'meta_objects',
  {
    accountKey: text('account_key').notNull(),
    id: text('id').notNull(),
    level: text('level').$type<'campaign' | 'adset' | 'ad'>().notNull(),
    name: text('name').notNull().default(''),
    status: text('status').notNull().default(''),
    campaignId: text('campaign_id').notNull().default(''),
    campaignName: text('campaign_name').notNull().default(''),
    adsetId: text('adset_id'),
    adsetName: text('adset_name'),
    /** brand id this row was matched to, or null when no brand fits */
    brandId: uuid('brand_id'),
    dailyBudget: doublePrecision('daily_budget'),
    createdTime: timestamp('created_time', { withTimezone: true }),
    learning: text('learning'),
    bid: jsonb('bid').$type<{ strategy: string | null; amount: number | null; roasFloor: number | null } | null>(),
    thumbnail: text('thumbnail'),
    pageId: text('page_id'),
    instagramId: text('instagram_id'),
    seenAt: timestamp('seen_at', { withTimezone: true }).notNull().defaultNow()
  },
  t => [primaryKey({ columns: [t.accountKey, t.id] }), index('meta_objects_level_idx').on(t.accountKey, t.level)]
);

const metricCols = () => ({
  spend: doublePrecision('spend').notNull().default(0),
  impressions: bigint('impressions', { mode: 'number' }).notNull().default(0),
  clicks: bigint('clicks', { mode: 'number' }).notNull().default(0),
  purchases: doublePrecision('purchases').notNull().default(0),
  metaPurchases: doublePrecision('meta_purchases').notNull().default(0),
  purchaseValue: doublePrecision('purchase_value').notNull().default(0),
  landingPageViews: bigint('landing_page_views', { mode: 'number' }).notNull().default(0),
  addToCart: bigint('add_to_cart', { mode: 'number' }).notNull().default(0),
  initiateCheckout: bigint('initiate_checkout', { mode: 'number' }).notNull().default(0),
  syncedAt: timestamp('synced_at', { withTimezone: true }).notNull().defaultNow()
});

/** One campaign, ad set or ad on one day (India time), with that day's reach and frequency. Kept for good. */
export const metaDaily = pgTable(
  'meta_daily',
  {
    accountKey: text('account_key').notNull(),
    level: text('level').$type<'campaign' | 'adset' | 'ad'>().notNull(),
    objectId: text('object_id').notNull(),
    day: date('day').notNull(),
    reach: bigint('reach', { mode: 'number' }).notNull().default(0),
    frequency: doublePrecision('frequency'),
    ...metricCols()
  },
  t => [primaryKey({ columns: [t.accountKey, t.level, t.objectId, t.day] }), index('meta_daily_day_idx').on(t.accountKey, t.level, t.day)]
);

/** One campaign, ad set or ad in one hour of one day (account time). Meta gives no reach per hour. Kept 30 days. */
export const metaHourly = pgTable(
  'meta_hourly',
  {
    accountKey: text('account_key').notNull(),
    level: text('level').$type<'campaign' | 'adset' | 'ad'>().notNull(),
    objectId: text('object_id').notNull(),
    day: date('day').notNull(),
    hour: smallint('hour').notNull(),
    ...metricCols()
  },
  t => [primaryKey({ columns: [t.accountKey, t.level, t.objectId, t.day, t.hour] }), index('meta_hourly_day_idx').on(t.accountKey, t.level, t.day)]
);

/** One campaign's numbers for one slice (age group, placement, state…) on one day. Kept 90 days. */
export const metaBreakdowns = pgTable(
  'meta_breakdowns',
  {
    accountKey: text('account_key').notNull(),
    kind: text('kind').notNull(),
    campaignId: text('campaign_id').notNull(),
    day: date('day').notNull(),
    slice: text('slice').notNull(),
    reach: bigint('reach', { mode: 'number' }).notNull().default(0),
    ...metricCols()
  },
  t => [primaryKey({ columns: [t.accountKey, t.kind, t.campaignId, t.day, t.slice] }), index('meta_breakdowns_day_idx').on(t.accountKey, t.kind, t.day)]
);

/** Each sync: what started it, where it is now and how it ended. The dashboard's progress bar reads this. */
export const metaSyncRuns = pgTable(
  'meta_sync_runs',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    accountKey: text('account_key').notNull(),
    mode: text('mode').$type<'quick' | 'nightly' | 'backfill'>().notNull(),
    trigger: text('trigger').$type<'schedule' | 'button'>().notNull(),
    status: text('status').$type<'running' | 'ok' | 'failed'>().notNull().default('running'),
    step: text('step').notNull().default(''),
    stepsDone: integer('steps_done').notNull().default(0),
    stepsTotal: integer('steps_total').notNull().default(0),
    rows: integer('rows').notNull().default(0),
    since: date('since'),
    until: date('until'),
    error: text('error'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }).notNull().defaultNow()
  },
  t => [index('meta_sync_runs_acct_idx').on(t.accountKey, t.startedAt)]
);

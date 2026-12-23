import crypto from 'node:crypto';
import type { ProductImage, ProductVariant } from '@/db/schema';

/**
 * Read-only Shopify Admin GraphQL client. The tool only ever runs queries here:
 * no mutation is defined, so it cannot change a store.
 */

export class ShopifyError extends Error {}

export const SHOPIFY_API_VERSION = process.env.SHOPIFY_API_VERSION || '2026-10';

export type ShopifyCreds = { shopDomain: string; accessToken: string };

export function normalizeShopDomain(raw: string): string {
  let s = String(raw || '').trim().toLowerCase();
  s = s.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (s && !s.includes('.')) s = `${s}.myshopify.com`;
  return s;
}

type BrandShopify = { shopifyDomain: string | null; shopifyTokenEnv: string | null };

/**
 * Shopify credentials come from the environment (or mounted secrets), found by the NAME stored on the brand.
 * Two set-ups are supported, for a name like SHOPIFY_TOKEN_AKSHAYAVEDA:
 *  - Dev Dashboard app (new apps):  SHOPIFY_TOKEN_AKSHAYAVEDA_CLIENT_ID + SHOPIFY_TOKEN_AKSHAYAVEDA_CLIENT_SECRET.
 *    The tool exchanges them for a 24-hour token (client credentials grant) and refreshes it itself.
 *  - Older admin-created custom app: SHOPIFY_TOKEN_AKSHAYAVEDA holds the Admin API access token.
 * Values never touch the database.
 */
export function isShopifyConfigured(brand: BrandShopify): boolean {
  if (!brand.shopifyDomain || !brand.shopifyTokenEnv) return false;
  const n = brand.shopifyTokenEnv;
  return !!process.env[n] || (!!process.env[`${n}_CLIENT_ID`] && !!process.env[`${n}_CLIENT_SECRET`]);
}

const tokenCache = new Map<string, { token: string; expiresAt: number }>();

export async function getCreds(brand: BrandShopify): Promise<ShopifyCreds | null> {
  if (!isShopifyConfigured(brand)) return null;
  const shopDomain = normalizeShopDomain(brand.shopifyDomain!);
  const n = brand.shopifyTokenEnv!;
  const clientId = process.env[`${n}_CLIENT_ID`];
  const clientSecret = process.env[`${n}_CLIENT_SECRET`];
  if (clientId && clientSecret) {
    const cached = tokenCache.get(shopDomain);
    if (cached && cached.expiresAt > Date.now() + 5 * 60_000) return { shopDomain, accessToken: cached.token };
    const res = await fetch(`https://${shopDomain}/admin/oauth/access_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: 'client_credentials' }),
      signal: AbortSignal.timeout(20_000)
    });
    const json = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string; error?: string };
    if (!res.ok || !json.access_token) {
      throw new ShopifyError(`Shopify sign-in failed: ${json.error_description || json.error || `HTTP ${res.status}`}`);
    }
    tokenCache.set(shopDomain, { token: json.access_token, expiresAt: Date.now() + (json.expires_in ?? 86399) * 1000 });
    return { shopDomain, accessToken: json.access_token };
  }
  return { shopDomain, accessToken: process.env[n]! };
}

/** The secret that signs webhooks: a named webhook secret if set, else the Dev Dashboard app's client secret. */
export function webhookSecretFor(brand: BrandShopify & { shopifyWebhookSecretEnv: string | null }): string {
  if (brand.shopifyWebhookSecretEnv && process.env[brand.shopifyWebhookSecretEnv]) return process.env[brand.shopifyWebhookSecretEnv]!;
  if (brand.shopifyTokenEnv) return process.env[`${brand.shopifyTokenEnv}_CLIENT_SECRET`] ?? '';
  return '';
}

const PRODUCT_FIELDS = `
  id handle title descriptionHtml productType vendor tags status onlineStoreUrl updatedAt
  featuredMedia { ... on MediaImage { image { url } } }
  media(first: 20) { nodes { ... on MediaImage { id image { url altText width height } } } }
  priceRangeV2 { minVariantPrice { amount currencyCode } maxVariantPrice { amount currencyCode } }
  compareAtPriceRange { maxVariantCompareAtPrice { amount } }
  variants(first: 50) { nodes { id title sku price compareAtPrice availableForSale } }
`;

export const PRODUCTS_PAGE_QUERY = `query ProductsPage($cursor: String) {
  products(first: 50, after: $cursor, sortKey: ID) {
    pageInfo { hasNextPage endCursor }
    nodes { ${PRODUCT_FIELDS} }
  }
}`;

export const PRODUCT_QUERY = `query OneProduct($id: ID!) { product(id: $id) { ${PRODUCT_FIELDS} } }`;

type Money = { amount: string; currencyCode?: string };
export type ShopifyProductNode = {
  id: string;
  handle: string;
  title: string;
  descriptionHtml: string;
  productType: string;
  vendor: string;
  tags: string[];
  status: string;
  onlineStoreUrl: string | null;
  updatedAt: string;
  featuredMedia: { image?: { url: string } | null } | null;
  media: { nodes: Array<{ id?: string; image?: { url: string; altText: string | null; width: number | null; height: number | null } | null }> };
  priceRangeV2: { minVariantPrice: Money; maxVariantPrice: Money };
  compareAtPriceRange: { maxVariantCompareAtPrice: Money } | null;
  variants: { nodes: Array<{ id: string; title: string; sku: string | null; price: string; compareAtPrice: string | null; availableForSale: boolean }> };
};

export type MappedProduct = {
  shopifyId: string;
  handle: string;
  title: string;
  descriptionHtml: string;
  productType: string | null;
  vendor: string | null;
  tags: string[];
  shopifyStatus: string;
  onlineUrl: string | null;
  priceMin: string | null;
  priceMax: string | null;
  compareAtMax: string | null;
  currency: string | null;
  featuredImageUrl: string | null;
  images: ProductImage[];
  variants: ProductVariant[];
  shopifyUpdatedAt: Date | null;
};

/** Turns a Shopify product node into the columns the tool keeps. Pure, so it is unit-tested. */
export function mapProduct(node: ShopifyProductNode, shopDomain?: string): MappedProduct {
  const images: ProductImage[] = (node.media?.nodes ?? [])
    .filter(m => m && m.image && m.image.url)
    .map(m => ({
      id: m.id ?? m.image!.url,
      url: m.image!.url,
      altText: m.image!.altText ?? null,
      width: m.image!.width ?? null,
      height: m.image!.height ?? null
    }));
  const compareAt = node.compareAtPriceRange?.maxVariantCompareAtPrice?.amount ?? null;
  return {
    shopifyId: node.id,
    handle: node.handle,
    title: node.title,
    descriptionHtml: node.descriptionHtml ?? '',
    productType: node.productType || null,
    vendor: node.vendor || null,
    tags: node.tags ?? [],
    shopifyStatus: node.status,
    onlineUrl: node.onlineStoreUrl ?? (shopDomain ? `https://${shopDomain}/products/${node.handle}` : null),
    priceMin: node.priceRangeV2?.minVariantPrice?.amount ?? null,
    priceMax: node.priceRangeV2?.maxVariantPrice?.amount ?? null,
    compareAtMax: compareAt && Number(compareAt) > 0 ? compareAt : null,
    currency: node.priceRangeV2?.minVariantPrice?.currencyCode ?? null,
    featuredImageUrl: node.featuredMedia?.image?.url ?? images[0]?.url ?? null,
    images,
    variants: (node.variants?.nodes ?? []).map(v => ({
      id: v.id,
      title: v.title,
      sku: v.sku ?? null,
      price: v.price,
      compareAtPrice: v.compareAtPrice ?? null,
      available: !!v.availableForSale
    })),
    shopifyUpdatedAt: node.updatedAt ? new Date(node.updatedAt) : null
  };
}

export async function shopifyQuery<T>(creds: ShopifyCreds, query: string, variables: Record<string, unknown> = {}, retries = 3): Promise<T> {
  if (/^\s*mutation\b/i.test(query)) throw new ShopifyError('This tool is read-only and never sends Shopify mutations.');
  const url = `https://${creds.shopDomain}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': creds.accessToken },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(30_000)
      });
      if (res.status === 429 || res.status >= 500) throw new ShopifyError(`Shopify HTTP ${res.status}`);
      const json = (await res.json()) as { data?: T; errors?: Array<{ message: string; extensions?: { code?: string } }> };
      if (json.errors?.length) {
        const throttled = json.errors.some(e => e.extensions?.code === 'THROTTLED');
        const msg = json.errors.map(e => e.message).join('; ');
        if (throttled) throw new ShopifyError(`Throttled: ${msg}`);
        throw Object.assign(new ShopifyError(msg), { fatal: true });
      }
      if (!res.ok || !json.data) throw Object.assign(new ShopifyError(`Shopify HTTP ${res.status}`), { fatal: res.status === 401 || res.status === 403 });
      return json.data;
    } catch (err) {
      lastErr = err;
      if ((err as { fatal?: boolean }).fatal || attempt === retries) break;
      await new Promise(r => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
  throw lastErr instanceof Error ? lastErr : new ShopifyError(String(lastErr));
}

export async function* fetchAllProducts(creds: ShopifyCreds): AsyncGenerator<ShopifyProductNode> {
  let cursor: string | null = null;
  for (let page = 0; page < 200; page++) {
    const data: { products: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: ShopifyProductNode[] } } =
      await shopifyQuery(creds, PRODUCTS_PAGE_QUERY, { cursor });
    for (const n of data.products.nodes) yield n;
    if (!data.products.pageInfo.hasNextPage) return;
    cursor = data.products.pageInfo.endCursor;
  }
}

export async function fetchProduct(creds: ShopifyCreds, gid: string): Promise<ShopifyProductNode | null> {
  const data = await shopifyQuery<{ product: ShopifyProductNode | null }>(creds, PRODUCT_QUERY, { id: gid });
  return data.product;
}

/** Shopify signs each webhook with HMAC-SHA256 of the raw body, base64, in X-Shopify-Hmac-Sha256. */
export function verifyWebhookHmac(rawBody: string | Buffer, hmacHeader: string | null, secret: string): boolean {
  if (!hmacHeader || !secret) return false;
  const digest = crypto.createHmac('sha256', secret).update(rawBody).digest();
  let given: Buffer;
  try {
    given = Buffer.from(hmacHeader, 'base64');
  } catch {
    return false;
  }
  return given.length === digest.length && crypto.timingSafeEqual(given, digest);
}

/** Webhook bodies use the REST shape; this pulls out the GraphQL id. */
export function webhookProductGid(body: { admin_graphql_api_id?: string; id?: number | string }): string | null {
  if (body.admin_graphql_api_id) return body.admin_graphql_api_id;
  if (body.id !== undefined && body.id !== null) return `gid://shopify/Product/${body.id}`;
  return null;
}

/** Plain text from Shopify's description HTML, for copy prompts and previews. */
export function htmlToText(html: string): string {
  return String(html || '')
    .replace(/<\s*(br|\/p|\/li|\/h[1-6])\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

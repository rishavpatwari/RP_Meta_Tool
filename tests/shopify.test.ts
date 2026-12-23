import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { htmlToText, mapProduct, normalizeShopDomain, shopifyQuery, verifyWebhookHmac, webhookProductGid, type ShopifyProductNode } from '@/lib/shopify';

const node: ShopifyProductNode = {
  id: 'gid://shopify/Product/1',
  handle: 'herbal-chai',
  title: 'Herbal Chai',
  descriptionHtml: '<p>Daily <b>chai</b></p><ul><li>Ginger</li></ul>',
  productType: 'Tea',
  vendor: 'AkshayaVeda',
  tags: ['tea'],
  status: 'ACTIVE',
  onlineStoreUrl: null,
  updatedAt: '2026-12-20T10:00:00Z',
  featuredMedia: null,
  media: { nodes: [{ id: 'gid://shopify/MediaImage/9', image: { url: 'https://cdn.shopify.com/a.jpg', altText: null, width: 1000, height: 1000 } }, {}] },
  priceRangeV2: { minVariantPrice: { amount: '399.0', currencyCode: 'INR' }, maxVariantPrice: { amount: '699.0', currencyCode: 'INR' } },
  compareAtPriceRange: { maxVariantCompareAtPrice: { amount: '0.0' } },
  variants: { nodes: [{ id: 'v1', title: 'Default', sku: null, price: '399.0', compareAtPrice: null, availableForSale: true }] }
};

describe('shopify mapping', () => {
  it('keeps prices, images and a store link', () => {
    const m = mapProduct(node, 'akshayaveda.myshopify.com');
    expect(m.priceMin).toBe('399.0');
    expect(m.priceMax).toBe('699.0');
    expect(m.compareAtMax).toBeNull();
    expect(m.currency).toBe('INR');
    expect(m.images).toHaveLength(1);
    expect(m.featuredImageUrl).toBe('https://cdn.shopify.com/a.jpg');
    expect(m.onlineUrl).toBe('https://akshayaveda.myshopify.com/products/herbal-chai');
    expect(m.variants[0].available).toBe(true);
  });
  it('normalizes store domains', () => {
    expect(normalizeShopDomain('https://Foo.myshopify.com/admin')).toBe('foo.myshopify.com');
    expect(normalizeShopDomain('foo')).toBe('foo.myshopify.com');
  });
  it('turns description HTML into text', () => {
    expect(htmlToText(node.descriptionHtml)).toBe('Daily chai\n- Ginger');
  });
  it('checks webhook signatures', () => {
    const body = '{"id":1}';
    const sig = crypto.createHmac('sha256', 'shh').update(body).digest('base64');
    expect(verifyWebhookHmac(body, sig, 'shh')).toBe(true);
    expect(verifyWebhookHmac(body, sig, 'other')).toBe(false);
    expect(verifyWebhookHmac(body, null, 'shh')).toBe(false);
  });
  it('finds the product id in webhook bodies', () => {
    expect(webhookProductGid({ admin_graphql_api_id: 'gid://shopify/Product/5' })).toBe('gid://shopify/Product/5');
    expect(webhookProductGid({ id: 7 })).toBe('gid://shopify/Product/7');
  });
  it('refuses to send mutations', async () => {
    await expect(shopifyQuery({ shopDomain: 'x.myshopify.com', accessToken: 't' }, 'mutation { productDelete(input:{id:"1"}) { deletedProductId } }')).rejects.toThrow(/read-only/);
  });
});

import { describe, expect, it } from 'vitest';
import { decodeImage, intakeSchema, matchProduct, productGid, signIntake, verifyIntake } from '@/lib/intake';

const secret = 'x'.repeat(40);
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

describe('Creative Studio intake', () => {
  it('accepts a fresh, correctly signed request and refuses everything else', () => {
    const now = 1_800_000_000_000;
    const ts = String(now / 1000);
    const body = '{"a":1}';
    const sig = signIntake(secret, ts, body);
    expect(verifyIntake({ secret, timestamp: ts, signature: sig, rawBody: body, now }).ok).toBe(true);
    expect(verifyIntake({ secret, timestamp: ts, signature: sig, rawBody: '{"a":2}', now }).ok).toBe(false);
    expect(verifyIntake({ secret: 'y'.repeat(40), timestamp: ts, signature: sig, rawBody: body, now }).ok).toBe(false);
    expect(verifyIntake({ secret, timestamp: ts, signature: sig, rawBody: body, now: now + 600_000 }).ok).toBe(false);
    expect(verifyIntake({ secret, timestamp: ts, signature: null, rawBody: body, now }).ok).toBe(false);
    expect(verifyIntake({ secret: 'short', timestamp: ts, signature: signIntake('short', ts, body), rawBody: body, now }).ok).toBe(false);
  });

  it('needs a brand, a route and an image', () => {
    const ok = intakeSchema.safeParse({ brand: 'akshayaveda', product: { handle: 'chai' }, externalId: 'img-1', route: 'Before-after', image: { base64: 'iVBORw0KGgoAAAANS', mimeType: 'image/png' } });
    expect(ok.success).toBe(true);
    expect(intakeSchema.safeParse({ product: {}, externalId: 'a', route: 'r', image: { base64: 'iVBORw0KGgoAAAANS', mimeType: 'image/png' } }).success).toBe(false);
    expect(intakeSchema.safeParse({ brand: 'a', product: {}, externalId: 'a', route: '', image: { base64: 'iVBORw0KGgoAAAANS', mimeType: 'image/png' } }).success).toBe(false);
    expect(intakeSchema.safeParse({ brand: 'a', product: {}, externalId: 'a', route: 'r', image: { base64: 'iVBORw0KGgoAAAANS', mimeType: 'image/gif' } }).success).toBe(false);
  });

  it('matches products by Shopify id, then handle, then a single exact title', () => {
    const list = [
      { id: 'p1', shopifyId: 'gid://shopify/Product/11', handle: 'gymnema-chai', title: 'Gymnema Mulberry Chai' },
      { id: 'p2', shopifyId: 'gid://shopify/Product/22', handle: 'karela-caps', title: 'Karela Capsules' },
      { id: 'p3', shopifyId: 'gid://shopify/Product/33', handle: 'karela-caps-2', title: 'Karela Capsules' }
    ];
    expect(productGid(11)).toBe('gid://shopify/Product/11');
    expect(productGid('abc')).toBeNull();
    expect(matchProduct({ shopifyId: '22' }, list)?.id).toBe('p2');
    expect(matchProduct({ handle: 'gymnema-chai' }, list)?.id).toBe('p1');
    expect(matchProduct({ title: 'gymnema mulberry chai' }, list)?.id).toBe('p1');
    expect(matchProduct({ title: 'Karela Capsules' }, list)).toBeNull();
    expect(matchProduct({ title: 'Something else' }, list)).toBeNull();
  });

  it('checks the bytes are really the image type claimed', () => {
    expect(decodeImage({ base64: png.toString('base64'), mimeType: 'image/png' }).length).toBe(png.length);
    expect(decodeImage({ base64: `data:image/png;base64,${png.toString('base64')}`, mimeType: 'image/png' }).length).toBe(png.length);
    expect(() => decodeImage({ base64: png.toString('base64'), mimeType: 'image/jpeg' })).toThrow(/not a real JPEG/);
    expect(() => decodeImage({ base64: Buffer.from('<svg/>').toString('base64'), mimeType: 'image/png' })).toThrow();
  });
});

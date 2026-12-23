import { describe, expect, it } from 'vitest';
import { buildAdSvg, ctaLabel, escapeXml, fitText, fontFamilyFor, formatPrice, resolveColors, safeArea, wrap, LAYOUT_KEYS, SIZE_KEYS, SIZES } from '@/lib/creative/templates';

describe('ad image templates', () => {
  it('wraps words without breaking them', () => {
    const lines = wrap('Ayurvedic support for healthy sugar levels every morning', 60, 600)!;
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(' ')).toBe('Ayurvedic support for healthy sugar levels every morning');
  });

  it('shrinks text to fit and cuts with an ellipsis when it still cannot', () => {
    const short = fitText('Order today', { max: 72, min: 40, width: 900, lines: 2 });
    expect(short.size).toBe(72);
    const long = fitText('word '.repeat(200), { max: 72, min: 40, width: 900, lines: 2 });
    expect(long.size).toBe(40);
    expect(long.lines).toHaveLength(2);
    expect(long.lines[1].endsWith('…')).toBe(true);
  });

  it('escapes text so product names cannot break the SVG', () => {
    expect(escapeXml('A & B <script>')).toBe('A &amp; B &lt;script&gt;');
    const svg = buildAdSvg({ layout: 'hero', size: '4:5', brandName: 'X', headline: 'Tea & <Tonic>', cta: 'Order now' });
    expect(svg).toContain('Tea &amp; &lt;Tonic&gt;');
    expect(svg).not.toContain('<Tonic>');
  });

  it('draws every layout in every size at the right pixel size', () => {
    for (const layout of LAYOUT_KEYS)
      for (const size of SIZE_KEYS) {
        const svg = buildAdSvg({ layout, size, brandName: 'AkshayaVeda', headline: 'हर सुबह के लिए', subline: 'करेला और जामुन', offer: '30% off', benefits: ['a', 'b', 'c'], price: '₹899', compareAt: '₹1,299', cta: 'Order now', photo: { href: 'data:image/png;base64,AA==', width: 10, height: 10 } });
        expect(svg).toContain(`width="${SIZES[size].w}" height="${SIZES[size].h}"`);
        expect(svg).toContain('<image');
      }
  });

  it('keeps text out of the top 14% and bottom 25% on 9:16', () => {
    const a = safeArea('9:16');
    expect(a.y).toBeGreaterThanOrEqual(1920 * 0.14 - 1);
    expect(a.y + a.h).toBeLessThanOrEqual(1920 * 0.75 + 1);
  });

  it('puts the Hindi font first for Hindi text', () => {
    expect(fontFamilyFor('अभी ऑर्डर करें')).toMatch(/^'Noto Sans Devanagari'/);
    expect(fontFamilyFor('Order now')).toMatch(/^'Noto Sans'/);
  });

  it('formats prices and button words', () => {
    expect(formatPrice('1299.00', 'INR')).toBe('₹1,299');
    expect(formatPrice(null, 'INR')).toBeNull();
    expect(formatPrice('0', 'INR')).toBeNull();
    expect(ctaLabel('ORDER_NOW', 'Hindi')).toBe('अभी ऑर्डर करें');
    expect(ctaLabel('SHOP_NOW', 'Tamil')).toBe('Shop now');
  });

  it('ignores colours that are not plain hex', () => {
    const c = resolveColors({ primary: '#112233', accent: 'red; fill:url(x)' });
    expect(c.primary).toBe('#112233');
    expect(c.accent).toBe('#E8A33D');
  });
});

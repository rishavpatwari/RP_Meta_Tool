/**
 * Ad image templates, drawn as SVG so the same layout works in every size and language.
 * Pure functions: no files, no network. render.ts turns the SVG into a JPEG.
 *
 * Text never runs into Meta's safe zones on 9:16 (top 14%, bottom 25% are kept clear),
 * and long text shrinks and wraps instead of overflowing.
 */

export const SIZES = {
  '4:5': { w: 1080, h: 1350, label: 'Feed 4:5' },
  '1:1': { w: 1080, h: 1080, label: 'Square 1:1' },
  '9:16': { w: 1080, h: 1920, label: 'Stories and Reels 9:16' }
} as const;
export type SizeKey = keyof typeof SIZES;
export const SIZE_KEYS = Object.keys(SIZES) as SizeKey[];

export const LAYOUTS = {
  hero: 'Product photo with headline and price',
  offer: 'Big offer on top, product below',
  benefits: 'Headline with three benefits beside the product'
} as const;
export type LayoutKey = keyof typeof LAYOUTS;
export const LAYOUT_KEYS = Object.keys(LAYOUTS) as LayoutKey[];

export type BrandColors = { primary: string; accent: string; background: string; text: string; onPrimary: string };

export const DEFAULT_COLORS: BrandColors = {
  primary: '#1F5E3B',
  accent: '#E8A33D',
  background: '#FBF6EC',
  text: '#1D1D1B',
  onPrimary: '#FFFFFF'
};

export type AdImageInput = {
  layout: LayoutKey;
  size: SizeKey;
  brandName: string;
  headline: string;
  /** Second line under the headline, often the offer. */
  subline?: string;
  /** Large offer text for the "offer" layout, e.g. "Flat 30% off". */
  offer?: string;
  /** Up to three short points for the "benefits" layout. */
  benefits?: string[];
  price?: string | null;
  compareAt?: string | null;
  cta: string;
  colors?: Partial<BrandColors>;
  photo?: { href: string; width: number; height: number } | null;
};

const FONT_STACK =
  "'Noto Sans', 'Noto Sans Devanagari', 'Noto Sans Bengali', 'Noto Sans Tamil', 'Noto Sans Telugu', 'Noto Sans Gujarati', 'Noto Sans Kannada', 'Noto Sans Malayalam', 'Noto Sans Gurmukhi', 'Noto Sans Oriya', sans-serif";

const SCRIPT_FONTS: [RegExp, string][] = [
  [/[\u0900-\u097F]/, 'Noto Sans Devanagari'],
  [/[\u0980-\u09FF]/, 'Noto Sans Bengali'],
  [/[\u0A00-\u0A7F]/, 'Noto Sans Gurmukhi'],
  [/[\u0A80-\u0AFF]/, 'Noto Sans Gujarati'],
  [/[\u0B00-\u0B7F]/, 'Noto Sans Oriya'],
  [/[\u0B80-\u0BFF]/, 'Noto Sans Tamil'],
  [/[\u0C00-\u0C7F]/, 'Noto Sans Telugu'],
  [/[\u0C80-\u0CFF]/, 'Noto Sans Kannada'],
  [/[\u0D00-\u0D7F]/, 'Noto Sans Malayalam']
];

/** Puts the script's own font first, so spaces and vowel signs are shaped by one font instead of falling back mid-word. */
export function fontFamilyFor(text: string): string {
  for (const [re, font] of SCRIPT_FONTS) if (re.test(text)) return `'${font}', ${FONT_STACK}`;
  return FONT_STACK;
}

const HEX = /^#[0-9a-f]{6}$/i;

export function resolveColors(c?: Partial<BrandColors> | Record<string, string> | null): BrandColors {
  const out = { ...DEFAULT_COLORS };
  for (const k of Object.keys(DEFAULT_COLORS) as (keyof BrandColors)[]) {
    const v = (c as Record<string, string> | undefined)?.[k];
    if (v && HEX.test(v)) out[k] = v;
  }
  return out;
}

export function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/** Rough width of one character as a share of the font size; Indian scripts run a little wider than Latin. */
function charWidth(ch: string, bold: boolean): number {
  const cp = ch.codePointAt(0) ?? 0;
  if (cp >= 0x0900 && cp <= 0x0dff) {
    // Indic: combining marks take no width of their own
    if ((cp & 0x7f) >= 0x3e && (cp & 0x7f) <= 0x4d) return 0.05;
    return bold ? 0.66 : 0.62;
  }
  if (ch === ' ') return 0.27;
  if (/[ilI.,'!|:;]/.test(ch)) return 0.3;
  if (/[mwMW@%]/.test(ch)) return 0.88;
  if (/[A-Z0-9₹]/.test(ch)) return bold ? 0.68 : 0.64;
  return bold ? 0.58 : 0.54;
}

export function textWidth(text: string, size: number, bold = true): number {
  let w = 0;
  for (const ch of text) w += charWidth(ch, bold);
  return w * size;
}

/** Greedy word wrap. Returns null when a single word is wider than the box. */
export function wrap(text: string, size: number, maxWidth: number, bold = true): string[] | null {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let line = '';
  for (const word of words) {
    if (textWidth(word, size, bold) > maxWidth) return null;
    const next = line ? `${line} ${word}` : word;
    if (textWidth(next, size, bold) <= maxWidth) line = next;
    else {
      out.push(line);
      line = word;
    }
  }
  if (line) out.push(line);
  return out;
}

/** Biggest font size (stepping down) at which the text fits in maxLines; ends with an ellipsis if even minSize won't fit. */
export function fitText(text: string, opts: { max: number; min: number; width: number; lines: number; bold?: boolean }) {
  const bold = opts.bold ?? true;
  const t = text.trim();
  for (let size = opts.max; size >= opts.min; size -= 2) {
    const ls = wrap(t, size, opts.width, bold);
    if (ls && ls.length <= opts.lines) return { size, lines: ls };
  }
  // Still too long: wrap at min size and cut.
  const size = opts.min;
  const ls = wrap(t, size, opts.width, bold) ?? [t];
  const kept = ls.slice(0, opts.lines);
  if (ls.length > opts.lines) {
    let last = kept[kept.length - 1];
    while (last.length > 1 && textWidth(`${last}…`, size, bold) > opts.width) last = last.slice(0, -1).trimEnd();
    kept[kept.length - 1] = `${last}…`;
  }
  return { size, lines: kept, cut: true };
}

function textBlock(lines: string[], x: number, y: number, size: number, color: string, opts: { weight?: number; anchor?: 'start' | 'middle' | 'end'; lineHeight?: number } = {}) {
  const lh = Math.round(size * (opts.lineHeight ?? 1.22));
  const anchor = opts.anchor ?? 'start';
  const tspans = lines
    .map((l, i) => `<tspan x="${x}" y="${y + size + i * lh}">${escapeXml(l)}</tspan>`)
    .join('');
  return {
    svg: `<text font-family="${fontFamilyFor(lines.join(' '))}" font-size="${size}" font-weight="${opts.weight ?? 700}" fill="${color}" text-anchor="${anchor}">${tspans}</text>`,
    height: lines.length ? size + (lines.length - 1) * lh + Math.round(size * 0.25) : 0
  };
}

function photoSvg(photo: AdImageInput['photo'], x: number, y: number, w: number, h: number, bg: string) {
  const card = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="36" fill="${bg}"/>`;
  if (!photo) return card;
  const pad = 24;
  return `${card}<image href="${photo.href}" x="${x + pad}" y="${y + pad}" width="${w - pad * 2}" height="${h - pad * 2}" preserveAspectRatio="xMidYMid meet"/>`;
}

function pill(label: string, x: number, y: number, h: number, fill: string, color: string, anchor: 'start' | 'end' = 'start') {
  const size = Math.round(h * 0.46);
  const w = Math.round(textWidth(label, size) + h * 0.9);
  const left = anchor === 'start' ? x : x - w;
  return {
    svg: `<rect x="${left}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="${fill}"/><text x="${left + w / 2}" y="${y + h / 2 + size * 0.36}" font-family="${fontFamilyFor(label)}" font-size="${size}" font-weight="700" fill="${color}" text-anchor="middle">${escapeXml(label)}</text>`,
    width: w
  };
}

function priceSvg(price: string | null | undefined, compareAt: string | null | undefined, x: number, y: number, color: string, muted: string) {
  if (!price) return '';
  let s = `<text x="${x}" y="${y}" font-family="${FONT_STACK}" font-size="64" font-weight="800" fill="${color}">${escapeXml(price)}</text>`;
  if (compareAt && compareAt !== price) {
    const px = x + textWidth(price, 64) + 24;
    const w = textWidth(compareAt, 40, false);
    s += `<text x="${px}" y="${y}" font-family="${FONT_STACK}" font-size="40" font-weight="400" fill="${muted}">${escapeXml(compareAt)}</text>`;
    s += `<line x1="${px}" y1="${y - 15}" x2="${px + w}" y2="${y - 15}" stroke="${muted}" stroke-width="4"/>`;
  }
  return s;
}

/** The area text may use: everything on 4:5 and 1:1; on 9:16 the top 14% and bottom 25% stay clear for Meta's buttons. */
export function safeArea(size: SizeKey) {
  const { w, h } = SIZES[size];
  const pad = 64;
  if (size === '9:16') return { x: pad, y: Math.round(h * 0.14), w: w - pad * 2, h: Math.round(h * 0.61) };
  return { x: pad, y: pad, w: w - pad * 2, h: h - pad * 2 };
}

export function buildAdSvg(input: AdImageInput): string {
  const { w: W, h: H } = SIZES[input.size];
  const c = resolveColors(input.colors);
  const area = safeArea(input.size);
  const parts: string[] = [`<rect width="${W}" height="${H}" fill="${c.background}"/>`];
  const muted = '#7A766E';

  // Brand name, top left
  const brand = textBlock([input.brandName], area.x, area.y - 8, 34, c.primary, { weight: 700 });
  parts.push(brand.svg);
  let top = area.y + 60;
  const bottom = area.y + area.h;

  if (input.layout === 'offer') {
    const offerText = (input.offer || input.subline || input.headline).trim();
    const offer = fitText(offerText, { max: 120, min: 64, width: area.w - 48, lines: 2 });
    const head = fitText(input.headline, { max: 54, min: 38, width: area.w - 48, lines: 2 });
    const offerB = textBlock(offer.lines, area.x + 24, 0, offer.size, c.onPrimary, { weight: 800 });
    const headB = textBlock(head.lines, area.x + 24, 0, head.size, c.onPrimary, { weight: 600 });
    const boxH = 48 + offerB.height + 16 + headB.height + 40;
    parts.push(`<rect x="${area.x}" y="${top}" width="${area.w}" height="${boxH}" rx="36" fill="${c.primary}"/>`);
    parts.push(textBlock(offer.lines, area.x + 24, top + 40, offer.size, c.onPrimary, { weight: 800 }).svg);
    parts.push(textBlock(head.lines, area.x + 24, top + 40 + offerB.height + 16, head.size, c.onPrimary, { weight: 600 }).svg);
    top += boxH + 32;
    const footer = 110;
    const photoH = Math.max(260, bottom - top - footer);
    parts.push(photoSvg(input.photo, area.x, top, area.w, photoH, '#FFFFFF'));
    parts.push(priceSvg(input.price, input.compareAt, area.x, bottom - 24, c.text, muted));
    parts.push(pill(input.cta, area.x + area.w, bottom - footer + 22, 88, c.accent, c.text, 'end').svg);
  } else if (input.layout === 'benefits') {
    const head = fitText(input.headline, { max: 72, min: 44, width: area.w, lines: 3 });
    const headB = textBlock(head.lines, area.x, top, head.size, c.text, { weight: 800 });
    parts.push(headB.svg);
    top += headB.height + 36;
    const footer = 120;
    const colW = Math.round(area.w * 0.48);
    const bodyH = bottom - top - footer;
    const items = (input.benefits ?? []).filter(Boolean).slice(0, 3);
    let by = top + 10;
    for (const b of items) {
      const f = fitText(b, { max: 40, min: 28, width: colW - 70, lines: 3, bold: false });
      parts.push(`<circle cx="${area.x + 22}" cy="${by + f.size * 0.7}" r="22" fill="${c.primary}"/>`);
      parts.push(`<path d="M ${area.x + 12} ${by + f.size * 0.7} l 7 8 l 14 -16" stroke="${c.onPrimary}" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`);
      const tb = textBlock(f.lines, area.x + 64, by - 4, f.size, c.text, { weight: 500 });
      parts.push(tb.svg);
      by += Math.max(tb.height, 56) + 34;
    }
    parts.push(photoSvg(input.photo, area.x + colW + 24, top, area.w - colW - 24, Math.max(300, bodyH), '#FFFFFF'));
    if (input.subline) {
      const s = fitText(input.subline, { max: 40, min: 30, width: colW, lines: 2 });
      parts.push(textBlock(s.lines, area.x, Math.min(by + 8, bottom - footer - 100), s.size, c.primary, { weight: 700 }).svg);
    }
    parts.push(priceSvg(input.price, input.compareAt, area.x, bottom - 24, c.text, muted));
    parts.push(pill(input.cta, area.x + area.w, bottom - 110, 88, c.accent, c.text, 'end').svg);
  } else {
    // hero
    const head = fitText(input.headline, { max: 72, min: 44, width: area.w, lines: 2 });
    const sub = input.subline ? fitText(input.subline, { max: 42, min: 32, width: area.w, lines: 2, bold: false }) : null;
    const headH = textBlock(head.lines, 0, 0, head.size, c.text).height;
    const subH = sub ? textBlock(sub.lines, 0, 0, sub.size, c.text).height + 8 : 0;
    const footer = 120;
    const photoH = Math.max(300, bottom - top - headH - subH - footer - 40);
    parts.push(photoSvg(input.photo, area.x, top, area.w, photoH, '#FFFFFF'));
    let ty = top + photoH + 28;
    parts.push(textBlock(head.lines, area.x, ty, head.size, c.text, { weight: 800 }).svg);
    ty += headH;
    if (sub) {
      parts.push(textBlock(sub.lines, area.x, ty + 4, sub.size, c.primary, { weight: 600 }).svg);
    }
    parts.push(priceSvg(input.price, input.compareAt, area.x, bottom - 24, c.text, muted));
    parts.push(pill(input.cta, area.x + area.w, bottom - 110, 88, c.accent, c.text, 'end').svg);
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${parts.join('')}</svg>`;
}

/** Meta CTA codes to short button words on the image. */
export const CTA_LABELS: Record<string, Record<string, string>> = {
  ORDER_NOW: { English: 'Order now', Hindi: 'अभी ऑर्डर करें' },
  SHOP_NOW: { English: 'Shop now', Hindi: 'अभी खरीदें' },
  BUY_NOW: { English: 'Buy now', Hindi: 'अभी खरीदें' },
  LEARN_MORE: { English: 'Learn more', Hindi: 'और जानें' },
  GET_OFFER: { English: 'Get offer', Hindi: 'ऑफ़र पाएं' }
};

export function ctaLabel(cta: string, language: string): string {
  const row = CTA_LABELS[cta] ?? CTA_LABELS.ORDER_NOW;
  return row[language] ?? row.English;
}

export function formatPrice(amount: string | number | null | undefined, currency?: string | null): string | null {
  if (amount === null || amount === undefined || amount === '') return null;
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return null;
  const sym = !currency || currency === 'INR' ? '₹' : `${currency} `;
  return `${sym}${n.toLocaleString('en-IN', { maximumFractionDigits: n % 1 ? 2 : 0 })}`;
}

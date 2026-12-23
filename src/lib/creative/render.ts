import fs from 'node:fs';
import sharp from 'sharp';
import { buildAdSvg, type AdImageInput } from './templates';

/**
 * Images are drawn by sharp (librsvg with HarfBuzz shaping), which joins Hindi and other
 * Indian scripts correctly. Fonts come from the system: the Docker image installs fonts-noto-core.
 */
const NOTO_DIRS = ['/usr/share/fonts/truetype/noto', '/usr/share/fonts/noto', '/usr/share/fonts/opentype/noto'];

export function fontsReady(): boolean {
  return NOTO_DIRS.some(d => fs.existsSync(`${d}/NotoSans-Bold.ttf`) && fs.existsSync(`${d}/NotoSansDevanagari-Bold.ttf`));
}

/** Turns any product photo (JPG, PNG, WebP) into a PNG small enough to embed, keeping its shape. */
export async function preparePhoto(data: Buffer): Promise<NonNullable<AdImageInput['photo']>> {
  const { data: png, info } = await sharp(data, { failOn: 'none' })
    .rotate()
    .resize({ width: 1400, height: 1400, fit: 'inside', withoutEnlargement: true })
    .png()
    .toBuffer({ resolveWithObject: true });
  return { href: `data:image/png;base64,${png.toString('base64')}`, width: info.width, height: info.height };
}

/** Renders one ad image to JPEG. */
export async function renderAdImage(input: AdImageInput): Promise<Buffer> {
  if (!fontsReady()) throw new Error('Ad image fonts are missing on the server (the Docker image installs fonts-noto-core)');
  const svg = buildAdSvg(input);
  return sharp(Buffer.from(svg), { density: 72 })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 90, mozjpeg: true })
    .toBuffer();
}

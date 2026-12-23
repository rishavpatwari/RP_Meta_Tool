/** Small, dependency-free helpers for reading image size and picking the ad aspect ratio. */

export type ImageSize = { width: number; height: number };

export function readImageSize(buf: Buffer): ImageSize | null {
  if (buf.length < 24) return null;
  // PNG
  if (buf.readUInt32BE(0) === 0x89504e47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  // JPEG: walk the segments to the first SOFn marker
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let off = 2;
    while (off + 9 < buf.length) {
      if (buf[off] !== 0xff) { off++; continue; }
      const marker = buf[off + 1];
      const len = buf.readUInt16BE(off + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { height: buf.readUInt16BE(off + 5), width: buf.readUInt16BE(off + 7) };
      }
      off += 2 + len;
    }
    return null;
  }
  // WebP
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    if (chunk === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    if (chunk === 'VP8L') {
      const b = buf.readUInt32LE(21);
      return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
    }
  }
  return null;
}

/** Nearest ad aspect: 4:5 (feed), 9:16 (stories/reels), 1:1 (square), within 3%. */
export function detectAspect(size: ImageSize | null): '4:5' | '9:16' | '1:1' | 'other' {
  if (!size || !size.width || !size.height) return 'other';
  const r = size.width / size.height;
  const near = (target: number) => Math.abs(r - target) / target <= 0.03;
  if (near(4 / 5)) return '4:5';
  if (near(9 / 16)) return '9:16';
  if (near(1)) return '1:1';
  return 'other';
}

export function kindFromMime(mime: string): 'image' | 'video' | null {
  if (/^image\/(jpeg|png|webp)$/i.test(mime)) return 'image';
  if (/^video\/(mp4|quicktime|webm)$/i.test(mime)) return 'video';
  return null;
}

export function mimeFromName(name: string): string {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  return (
    { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' } as Record<string, string>
  )[ext] ?? 'application/octet-stream';
}

/**
 * Drive file names from the old tool: "121.1.jpg" = 4:5 feed, "121.2.jpg" = 9:16 story, "121.jpg" = single.
 * Returns the creative number and variant (1 = feed, 2 = vertical, 0 = single).
 */
export function parseDriveCreativeName(name: string): { num: number; variant: 0 | 1 | 2 } | null {
  const stem = name.replace(/\.[a-z0-9]{2,5}$/i, '').trim();
  let m = stem.match(/^(\d+)\s*\.\s*([12])$/);
  if (m) return { num: parseInt(m[1], 10), variant: parseInt(m[2], 10) as 1 | 2 };
  m = stem.match(/(\d+)\s*\.\s*([12])(?:\s*$|[^0-9])/);
  if (m) return { num: parseInt(m[1], 10), variant: parseInt(m[2], 10) as 1 | 2 };
  m = stem.match(/^(\d+)/) ?? stem.match(/(\d+)(?!.*\d)/);
  if (m) return { num: parseInt(m[1], 10), variant: 0 };
  return null;
}

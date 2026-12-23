import { describe, expect, it } from 'vitest';
import { detectAspect, parseDriveCreativeName, readImageSize, kindFromMime } from '@/lib/media';

function png(w: number, h: number) {
  const b = Buffer.alloc(33);
  b.writeUInt32BE(0x89504e47, 0);
  b.writeUInt32BE(0x0d0a1a0a, 4);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'ascii');
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
}

function jpeg(w: number, h: number) {
  return Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x03, 0, 0, 0, 0, 0, 0, 0, 0]);
}

describe('media helpers', () => {
  it('reads PNG and JPEG sizes', () => {
    expect(readImageSize(png(1080, 1350))).toEqual({ width: 1080, height: 1350 });
    expect(readImageSize(jpeg(1080, 1920))).toEqual({ width: 1080, height: 1920 });
  });
  it('maps sizes to ad aspects', () => {
    expect(detectAspect({ width: 1080, height: 1350 })).toBe('4:5');
    expect(detectAspect({ width: 1080, height: 1920 })).toBe('9:16');
    expect(detectAspect({ width: 1080, height: 1080 })).toBe('1:1');
    expect(detectAspect({ width: 1200, height: 628 })).toBe('other');
    expect(detectAspect(null)).toBe('other');
  });
  it('parses the old Drive numbering', () => {
    expect(parseDriveCreativeName('121.1.jpg')).toEqual({ num: 121, variant: 1 });
    expect(parseDriveCreativeName('121.2.mp4')).toEqual({ num: 121, variant: 2 });
    expect(parseDriveCreativeName('121.png')).toEqual({ num: 121, variant: 0 });
    expect(parseDriveCreativeName('Copy of Cycle1 Ben.mp4')).toEqual({ num: 1, variant: 0 });
    expect(parseDriveCreativeName('banner.jpg')).toBeNull();
  });
  it('only accepts ad file types', () => {
    expect(kindFromMime('image/png')).toBe('image');
    expect(kindFromMime('video/mp4')).toBe('video');
    expect(kindFromMime('image/svg+xml')).toBeNull();
  });
});

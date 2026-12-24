import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { zipChunks } from '@/lib/zip';
import { covers, type SyncState } from '@/lib/sync/read';
import { noteUsage } from '@/lib/meta/live';

async function collect(gen: AsyncGenerator<Buffer>) {
  const parts: Buffer[] = [];
  for await (const b of gen) parts.push(b);
  return Buffer.concat(parts);
}

describe('ZIP download', () => {
  it('writes files that unzip back to the same text', async () => {
    const big = 'date,spend\r\n' + Array.from({ length: 5000 }, (_, i) => `2026-12-${String((i % 28) + 1).padStart(2, '0')},${i}\r\n`).join('');
    const zip = await collect(
      zipChunks([
        { name: 'a.csv', chunks: async function* () { yield big.slice(0, 1000); yield big.slice(1000); } },
        { name: 'README.txt', chunks: async function* () { yield 'hello'; } }
      ])
    );
    // end of central directory says 2 files
    const eocd = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    expect(zip.readUInt16LE(eocd + 10)).toBe(2);
    // first file: local header, then deflated data, then descriptor with crc and sizes
    const nameLen = zip.readUInt16LE(26);
    expect(zip.subarray(30, 30 + nameLen).toString()).toBe('a.csv');
    const cdStart = zip.readUInt32LE(eocd + 16);
    const csize = zip.readUInt32LE(cdStart + 20);
    const size = zip.readUInt32LE(cdStart + 24);
    const data = zip.subarray(30 + nameLen, 30 + nameLen + csize);
    const text = zlib.inflateRawSync(data).toString();
    expect(text).toBe(big);
    expect(size).toBe(Buffer.byteLength(big));
    expect(zip.readUInt32LE(cdStart + 16)).toBe(zlib.crc32(Buffer.from(big)));
  });
});

describe('when the dashboard reads the saved numbers', () => {
  const state: SyncState = { coveredSince: '2026-11-25', lastOk: new Date(), running: null, last: null, failedInRow: 0 };
  it('only for days the sync has saved', () => {
    expect(covers(state, '2026-12-01', 'daily', '2026-12-24')).toBe(true);
    expect(covers(state, '2026-11-01', 'daily', '2026-12-24')).toBe(false);
    expect(covers(null, '2026-12-20')).toBe(false);
    expect(covers({ ...state, coveredSince: null }, '2026-12-20')).toBe(false);
  });
  it('hourly only within the 30 days kept', () => {
    const old: SyncState = { ...state, coveredSince: '2026-09-01' };
    expect(covers(old, '2026-11-25', 'hourly', '2026-12-24')).toBe(true);
    expect(covers(old, '2026-11-20', 'hourly', '2026-12-24')).toBe(false);
    expect(covers(old, '2026-10-01', 'breakdown', '2026-12-24')).toBe(true);
  });
});

describe("Meta's busy signal", () => {
  it('reads the usage headers without failing on odd ones', () => {
    expect(() => noteUsage('{"123":[{"call_count":95,"total_time":10,"total_cputime":5}]}', 'not json', null)).not.toThrow();
  });
});

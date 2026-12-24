import zlib from 'node:zlib';
import { once } from 'node:events';

/** One file in the ZIP: its name and its text, produced piece by piece. */
export type ZipEntry = { name: string; chunks: () => AsyncIterable<string | Buffer> };

const u16 = (n: number) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n & 0xffff);
  return b;
};
const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0);
  return b;
};

function dosTime(d: Date) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

/**
 * Writes a ZIP while its files are still being produced, so a large download starts at once
 * and never sits whole in memory. Each file is compressed (deflate) as it streams.
 */
export async function* zipChunks(entries: ZipEntry[], now = new Date()): AsyncGenerator<Buffer> {
  const { time, date } = dosTime(now);
  const central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    // flags: bit 3 = sizes follow the data, bit 11 = UTF-8 names
    const local = Buffer.concat([u32(0x04034b50), u16(20), u16(0x0808), u16(8), u16(time), u16(date), u32(0), u32(0), u32(0), u16(name.length), u16(0), name]);
    yield local;
    let crc = 0;
    let size = 0;
    let csize = 0;
    const def = zlib.createDeflateRaw({ level: 6 });
    const feed = (async () => {
      try {
        for await (const c of e.chunks()) {
          const b = typeof c === 'string' ? Buffer.from(c, 'utf8') : c;
          if (!b.length) continue;
          crc = zlib.crc32(b, crc);
          size += b.length;
          if (!def.write(b)) await once(def, 'drain');
        }
        def.end();
      } catch (err) {
        def.destroy(err as Error);
      }
    })();
    for await (const out of def as AsyncIterable<Buffer>) {
      csize += out.length;
      yield out;
    }
    await feed;
    yield Buffer.concat([u32(0x08074b50), u32(crc), u32(csize), u32(size)]);
    central.push(
      Buffer.concat([u32(0x02014b50), u16(20), u16(20), u16(0x0808), u16(8), u16(time), u16(date), u32(crc), u32(csize), u32(size), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset), name])
    );
    offset += local.length + csize + 16;
  }
  const dir = Buffer.concat(central);
  yield dir;
  yield Buffer.concat([u32(0x06054b50), u16(0), u16(0), u16(entries.length), u16(entries.length), u32(dir.length), u32(offset), u16(0)]);
}

/** The ZIP as a web stream, for a download response. */
export function zipStream(entries: ZipEntry[]): ReadableStream<Uint8Array> {
  const it = zipChunks(entries);
  return new ReadableStream<Uint8Array>({
    async pull(ctrl) {
      try {
        const { value, done } = await it.next();
        if (done) ctrl.close();
        else ctrl.enqueue(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
      } catch (e) {
        ctrl.error(e);
      }
    },
    async cancel() {
      await it.return(undefined);
    }
  });
}

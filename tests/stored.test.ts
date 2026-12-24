import { describe, expect, it } from 'vitest';
import { ageLabel, stored, withFreshness, type ReadStore } from '@/lib/report/stored';

function memStore() {
  const m = new Map<string, { value: unknown; fetchedAt: Date }>();
  const store: ReadStore = {
    async get(k) { return m.get(k) ?? null; },
    async put(k, _a, v) { m.set(k, { value: v, fetchedAt: new Date() }); }
  };
  return { m, store };
}

describe('saved Meta reads', () => {
  it('asks Meta once, then serves the saved answer', async () => {
    const { store } = memStore();
    let calls = 0;
    const fetch = async () => { calls++; return [1, 2, 3]; };
    expect(await stored(store, 'k', 'a', fetch)).toEqual([1, 2, 3]);
    expect(await stored(store, 'k', 'a', fetch)).toEqual([1, 2, 3]);
    expect(calls).toBe(1);
  });

  it('a refresh asks Meta again and saves the new answer', async () => {
    const { store, m } = memStore();
    let n = 0;
    const fetch = async () => ++n;
    await stored(store, 'k', 'a', fetch);
    const r = await withFreshness('refresh', () => stored(store, 'k', 'a', fetch));
    expect(r.value).toBe(2);
    expect(r.fromMeta).toBe(1);
    expect(m.get('k')?.value).toBe(2);
  });

  it('parts of one page asking the same thing share one Meta call', async () => {
    const { store } = memStore();
    let calls = 0;
    const fetch = async () => { calls++; await new Promise(r => setTimeout(r, 20)); return 'x'; };
    const out = await Promise.all([stored(store, 'same', 'a', fetch), stored(store, 'same', 'a', fetch), stored(store, 'same', 'a', fetch)]);
    expect(out).toEqual(['x', 'x', 'x']);
    expect(calls).toBe(1);
  });

  it('reports how old the oldest saved answer on the page is', async () => {
    const { store, m } = memStore();
    const old = new Date(Date.now() - 3 * 3600_000);
    m.set('a', { value: 1, fetchedAt: old });
    m.set('b', { value: 2, fetchedAt: new Date() });
    const r = await withFreshness('saved', async () => [await stored(store, 'a', 'x', async () => 0), await stored(store, 'b', 'x', async () => 0)]);
    expect(r.value).toEqual([1, 2]);
    expect(r.oldest?.getTime()).toBe(old.getTime());
    expect(r.fromMeta).toBe(0);
  });

  it('still answers when the database is down', async () => {
    const store: ReadStore = { get: async () => { throw new Error('db down'); }, put: async () => { throw new Error('db down'); } };
    expect(await stored(store, 'k', 'a', async () => 'live')).toBe('live');
  });

  it('says how old in plain words', () => {
    const now = new Date('2026-12-24T12:00:00Z');
    expect(ageLabel(new Date('2026-12-24T11:59:30Z'), now)).toBe('just now');
    expect(ageLabel(new Date('2026-12-24T11:48:00Z'), now)).toBe('12 min ago');
    expect(ageLabel(new Date('2026-12-24T09:00:00Z'), now)).toBe('3 h ago');
    expect(ageLabel(new Date('2026-12-20T12:00:00Z'), now)).toBe('4 days ago');
  });
});

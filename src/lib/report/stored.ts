import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Saved Meta reads for the dashboard.
 *
 * Opening the dashboard serves what was saved last time, straight from the database, and notes
 * how old it is. Only a Refresh (the button, or the page asking for one when the copy is stale)
 * goes back to Meta and saves the new answer. Nothing here writes to Meta.
 */

export type Freshness = 'saved' | 'refresh';

export type ReadStore = {
  get(key: string): Promise<{ value: unknown; fetchedAt: Date } | null>;
  put(key: string, accountKey: string, value: unknown): Promise<void>;
};

type Ctx = { freshness: Freshness; oldest: Date | null; fromMeta: number; fromSync?: boolean };
const als = new AsyncLocalStorage<Ctx>();

/** Runs fn with a freshness policy and reports how old the oldest saved answer it used was. */
export async function withFreshness<T>(freshness: Freshness, fn: () => Promise<T>): Promise<{ value: T; oldest: Date | null; fromMeta: number; fromSync: boolean }> {
  const ctx: Ctx = { freshness, oldest: null, fromMeta: 0 };
  const value = await als.run(ctx, fn);
  return { value, oldest: ctx.oldest, fromMeta: ctx.fromMeta, fromSync: !!ctx.fromSync };
}

/** Numbers read from the synced tables count with the time of the last finished sync. */
export function noteSaved(at: Date | null) {
  const ctx = als.getStore();
  if (!ctx) return;
  ctx.fromSync = true;
  if (at && (!ctx.oldest || at < ctx.oldest)) ctx.oldest = at;
}

/** True inside a Refresh, so short in-memory copies are skipped too. */
export function refreshing(): boolean {
  return als.getStore()?.freshness === 'refresh';
}

const inflight = new Map<string, Promise<unknown>>();

/** A saved answer counts as stale after this long; the page then refreshes it in the background. */
export const STALE_MS = 15 * 60_000;

export async function stored<T>(store: ReadStore, key: string, accountKey: string, fetch: () => Promise<T>): Promise<T> {
  const ctx = als.getStore();
  const note = (at: Date) => {
    if (ctx && (!ctx.oldest || at < ctx.oldest)) ctx.oldest = at;
  };
  if (ctx?.freshness !== 'refresh') {
    const hit = await store.get(key).catch(() => null);
    if (hit) {
      note(hit.fetchedAt);
      return hit.value as T;
    }
  }
  // Several parts of one page often ask Meta the same question at once: ask it once.
  const running = inflight.get(key) as Promise<T> | undefined;
  const p =
    running ??
    (async () => {
      try {
        const value = await fetch();
        await store.put(key, accountKey, value).catch(() => undefined);
        return value;
      } finally {
        inflight.delete(key);
      }
    })();
  if (!running) inflight.set(key, p);
  if (ctx) ctx.fromMeta++;
  const value = await p;
  note(new Date());
  return value;
}

export function ageLabel(at: Date | null, now = new Date()): string {
  if (!at) return 'just now';
  const s = Math.max(0, Math.round((now.getTime() - at.getTime()) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

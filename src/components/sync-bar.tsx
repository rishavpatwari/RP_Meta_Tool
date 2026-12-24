'use client';

import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { startMetaSyncAction } from '@/app/actions';

type Run = { id: number; mode: string; status: string; step: string; stepsDone: number; stepsTotal: number; rows: number; error: string | null; startedAt: string; finishedAt: string | null };
type Status = { running: boolean; lastOk: string | null; failedInRow: number; run: Run | null };

const ago = (iso: string | null, now: number) => {
  if (!iso) return 'never';
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
};

/**
 * The dashboard reads Meta numbers that the sync saved in the database.
 * This bar says how old they are, runs "Fetch now" and shows how far a sync has got.
 */
export function SyncBar(p: { brand: string; account: string; covered: boolean; initial: Status }) {
  const router = useRouter();
  const [st, setSt] = useState<Status>(p.initial);
  const [now, setNow] = useState(() => Date.now());
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const wasRunning = useRef(p.initial.running);

  const poll = useCallback(async () => {
    try {
      const r = await fetch(`/b/${p.brand}/dashboard/sync-status?account=${encodeURIComponent(p.account)}`, { cache: 'no-store' });
      if (!r.ok) return;
      const s = (await r.json()) as Status;
      setSt(s);
      if (wasRunning.current && !s.running) startTransition(() => router.refresh());
      wasRunning.current = s.running;
    } catch {
      /* try again on the next tick */
    }
  }, [p.brand, p.account, router]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!st.running && !starting) return;
    const t = setInterval(() => void poll(), 1500);
    return () => clearInterval(t);
  }, [st.running, starting, poll]);

  const fetchNow = async () => {
    setStarting(true);
    setError(null);
    wasRunning.current = true;
    // The sync runs inside this request; the bar polls its progress meanwhile.
    const done = startMetaSyncAction({ brand: p.brand, account: p.account });
    setTimeout(() => void poll(), 800);
    try {
      const r = await done;
      if (!r.ok && r.error) setError(r.error);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStarting(false);
      await poll();
      startTransition(() => router.refresh());
    }
  };

  const run = st.run;
  const busy = st.running || starting;
  const pct = run && run.stepsTotal ? Math.round((Math.min(run.stepsDone, run.stepsTotal) / run.stepsTotal) * 100) : 0;
  return (
    <div className="panel syncbar" style={{ padding: '10px 14px', marginBottom: 10 }}>
      <div className="row small" style={{ gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <span>
          {p.covered ? (
            <>Meta numbers saved <b>{ago(st.lastOk, now)}</b> · refreshed every 30 minutes, last 28 days again each night</>
          ) : (
            <>Meta numbers aren&apos;t saved yet for this account. The first fetch saves the last 30 days (about 10 to 20 minutes).</>
          )}
        </span>
        <button type="button" className="btn primary small" onClick={() => void fetchNow()} disabled={busy}>
          {busy ? 'Fetching…' : p.covered ? 'Fetch now' : 'Fetch the last 30 days'}
        </button>
      </div>
      {busy && run && (
        <div style={{ marginTop: 8 }}>
          <div className="progress"><span style={{ width: `${Math.max(3, pct)}%` }} /></div>
          <div className="small muted" style={{ marginTop: 4 }}>
            Step {Math.min(run.stepsDone + 1, run.stepsTotal || 1)} of {run.stepsTotal || '…'}: {run.step} · {run.rows.toLocaleString('en-IN')} rows saved
            {run.mode === 'backfill' ? ' · first 30-day fetch' : ''}
          </div>
        </div>
      )}
      {busy && !run && <div className="small muted" style={{ marginTop: 6 }}>Starting…</div>}
      {!busy && run?.status === 'failed' && <div className="small err" style={{ marginTop: 6 }}>Last sync had a problem: {run.error}</div>}
      {!busy && st.failedInRow >= 3 && <div className="flash err" style={{ marginTop: 8 }}>The last {st.failedInRow} syncs failed, so these numbers may be old. Check Meta access in Settings.</div>}
      {error && <div className="small err" style={{ marginTop: 6 }}>{error}</div>}
    </div>
  );
}

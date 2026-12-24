'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { refreshDashboardAction } from '@/app/actions';

type Props = {
  brand: string;
  account: string;
  view: string;
  range: string;
  since: string;
  until: string;
  breakdown?: string;
  /** how old the saved numbers on screen are, in words */
  age: string;
  /** true when the saved numbers are old (or missing): refresh by itself once */
  stale: boolean;
  /** how long the page took to load its numbers, in ms */
  loadMs: number;
};

/**
 * Shows when the numbers were read from Meta, with a Refresh button.
 * The page shows saved numbers at once; when they are old this asks Meta in the background
 * and swaps the new numbers in when they arrive, so nobody waits on a blank page.
 */
export function RefreshBar(p: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const auto = useRef<string>('');

  const refresh = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await refreshDashboardAction({ brand: p.brand, account: p.account, view: p.view, range: p.range, since: p.since, until: p.until, breakdown: p.breakdown ?? '' });
      if (!r.ok && r.error) setError(r.error);
      startTransition(() => router.refresh());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const key = `${p.account}|${p.view}|${p.range}|${p.since}|${p.until}|${p.breakdown ?? ''}`;
  useEffect(() => {
    if (p.stale && auto.current !== key) {
      auto.current = key;
      void refresh();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, p.stale]);

  return (
    <div className="row small muted" style={{ marginBottom: 8, gap: 10, alignItems: 'center' }}>
      <span>
        {busy ? 'Getting the latest numbers from Meta… the ones below are from ' + p.age + '.' : `Numbers from Meta, updated ${p.age}.`}
      </span>
      <button type="button" className="btn secondary small" onClick={() => void refresh()} disabled={busy}>
        {busy ? 'Refreshing…' : 'Refresh'}
      </button>
      {error && <span className="err">Refresh failed: {error}</span>}
      <span title="Time this page took to load its numbers">({(p.loadMs / 1000).toFixed(1)} s)</span>
    </div>
  );
}

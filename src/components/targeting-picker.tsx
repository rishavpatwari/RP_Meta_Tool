'use client';

import { useEffect, useMemo, useState } from 'react';
import { TARGET_TYPE_LABEL, type TargetItem } from '@/lib/launch/settings';

const people = (n?: number | null) => (!n ? '' : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1000)}K`);
const keyOf = (i: TargetItem) => `${i.type}:${i.id}`;

type Tab = 'search' | 'browse' | 'suggest';

/**
 * Meta's detailed targeting, like Ads Manager's: search interests, behaviours and demographics,
 * browse by category, see Meta's suggestions next to what's picked, and tick to add.
 */
export function TargetingPicker(props: {
  brand: string;
  accountId: string;
  title: string;
  initial: TargetItem[];
  onClose: () => void;
  onDone: (items: TargetItem[]) => void;
  onSaveGroup?: (name: string, items: TargetItem[]) => Promise<string>;
  defaultGroupName?: string;
}) {
  const { brand, accountId } = props;
  const [tab, setTab] = useState<Tab>('search');
  const [q, setQ] = useState('');
  const [results, setResults] = useState<TargetItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [picked, setPicked] = useState<TargetItem[]>(props.initial);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [groupName, setGroupName] = useState(props.defaultGroupName ?? '');
  const [saved, setSaved] = useState('');
  const has = useMemo(() => new Set(picked.map(keyOf)), [picked]);

  async function load(mode: Tab, word = q) {
    setBusy(true);
    const qs = new URLSearchParams({ mode, account: accountId });
    if (mode === 'search') qs.set('q', word);
    if (mode === 'suggest') qs.set('names', picked.filter(p => p.type === 'interests').map(p => p.name).join('|'));
    const r = (await fetch(`/b/${brand}/launch/targeting?${qs}`).then(x => x.json()).catch(() => ({ results: [], error: 'failed' }))) as { results: TargetItem[]; error?: string; mode?: string };
    setResults(r.results ?? []);
    setNote(r.error ? `Meta said: ${r.error}` : r.mode === 'demo' ? 'Demo list: connect the ad account token for Meta\u2019s full list' : '');
    setBusy(false);
  }

  useEffect(() => {
    if (tab !== 'search') return;
    if (q.trim().length < 2) {
      setResults([]);
      return;
    }
    const t = setTimeout(() => void load('search', q), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, tab]);

  const toggle = (i: TargetItem) => setPicked(p => (has.has(keyOf(i)) ? p.filter(x => keyOf(x) !== keyOf(i)) : [...p, i]));
  const total = picked.reduce((n, i) => n + (i.size ?? 0), 0);

  const row = (i: TargetItem) => (
    <label key={keyOf(i)} className={`tp-row${has.has(keyOf(i)) ? ' on' : ''}`}>
      <input type="checkbox" checked={has.has(keyOf(i))} onChange={() => toggle(i)} />
      <span className="tp-name">
        <b>{i.name}</b>
        {i.path && <small>{i.path}</small>}
      </span>
      <span className={`tp-type t-${i.type}`}>{TARGET_TYPE_LABEL[i.type]}</span>
      <span className="tp-size">{people(i.size)}</span>
    </label>
  );

  // Browse: group the tree by its first two levels, like Ads Manager's categories.
  const tree = useMemo(() => {
    const m = new Map<string, TargetItem[]>();
    for (const i of results) {
      const top = (i.path || TARGET_TYPE_LABEL[i.type]).split(' › ').slice(0, 2).join(' › ');
      if (!m.has(top)) m.set(top, []);
      m.get(top)!.push(i);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [results]);

  return (
    <div className="tp-overlay" onClick={props.onClose}>
      <div className="tp-modal" onClick={e => e.stopPropagation()}>
        <header>
          <b>{props.title}</b>
          <span className="grow" />
          <button type="button" className="small" onClick={props.onClose}>Close</button>
        </header>
        <div className="tp-picked">
          {picked.length ? (
            picked.map(i => (
              <button type="button" key={keyOf(i)} className="chip on" onClick={() => toggle(i)} title={i.path}>
                {i.name} <span className="muted">· {TARGET_TYPE_LABEL[i.type]}</span> ×
              </button>
            ))
          ) : (
            <span className="small muted">Nothing picked yet: Broad (Meta finds the people).</span>
          )}
          {picked.length > 0 && <span className="small muted">People match any one of these{total ? ` · up to ${people(total)} people, before your location and age` : ''}</span>}
        </div>
        <div className="seg" style={{ margin: '10px 0' }}>
          <button type="button" className={tab === 'search' ? 'on' : ''} onClick={() => { setTab('search'); setResults([]); }}>Search</button>
          <button type="button" className={tab === 'browse' ? 'on' : ''} onClick={() => { setTab('browse'); void load('browse'); }}>Browse</button>
          <button type="button" className={tab === 'suggest' ? 'on' : ''} disabled={!picked.some(p => p.type === 'interests')} onClick={() => { setTab('suggest'); void load('suggest'); }}>Suggestions</button>
        </div>
        {tab === 'search' && <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Search interests, behaviours or demographics, like protein, engaged shoppers, parents" />}
        {note && <p className="small muted" style={{ margin: '6px 0' }}>{note}</p>}
        <div className="tp-list">
          {busy && <p className="small muted">Asking Meta…</p>}
          {!busy && tab !== 'browse' && results.map(row)}
          {!busy && tab === 'browse' &&
            tree.map(([cat, list]) => (
              <div key={cat} className="tp-cat">
                <button type="button" className="tp-cat-head" onClick={() => setOpen(o => ({ ...o, [cat]: !o[cat] }))}>
                  <b>{cat}</b> <span className="muted small">{list.length}</span> <i>{open[cat] ? '−' : '+'}</i>
                </button>
                {open[cat] && list.map(row)}
              </div>
            ))}
          {!busy && !results.length && tab === 'search' && q.trim().length >= 2 && <p className="small muted">Nothing found for that word.</p>}
          {!busy && !results.length && tab === 'suggest' && <p className="small muted">No suggestions for these interests.</p>}
        </div>
        <footer>
          {props.onSaveGroup && (
            <>
              <input value={groupName} onChange={e => setGroupName(e.target.value)} placeholder="Group name" style={{ maxWidth: 200 }} />
              <button type="button" disabled={!picked.length || !groupName.trim()} onClick={async () => setSaved(await props.onSaveGroup!(groupName, picked))}>Save as interest group</button>
              <span className="small muted">{saved}</span>
            </>
          )}
          <span className="grow" />
          <button type="button" className="primary" onClick={() => props.onDone(picked)}>Use {picked.length ? `these ${picked.length}` : 'Broad'}</button>
        </footer>
      </div>
    </div>
  );
}

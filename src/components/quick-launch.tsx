'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { launchTextsAction, quickLaunchAction, saveLaunchDefaultsAction, saveTargetGroupAction } from '@/app/quick-launch-actions';
import type { AutoCopy } from '@/lib/services/auto-copy';
import { LaunchSettingsForm, InterestSearch } from '@/components/launch-settings';
import { TargetingPicker } from '@/components/targeting-picker';
import { TARGET_TYPE_LABEL, budgetAdvice, costGoal, type LaunchSettings, type TargetItem } from '@/lib/launch/settings';
import type { QuickLaunchResult } from '@/lib/launch/quick';

type Product = { id: string; title: string; image: string | null; hasLink: boolean };
type Copy = { id: string; productId: string | null; language: string; headline: string; primaryText: string };
type Group = { id: string; name: string; keywords: string[]; own: boolean; items?: TargetItem[] };
type Account = { id: string; name: string; live: boolean };

type Img = { file: File; url: string; done: boolean; error?: string };
type Row = { route: string; theme: string; images: Img[]; groupId: string; interests: string; budget: string; skip: boolean; reach?: string; items?: TargetItem[] };

const IMG = /\.(jpe?g|png|webp)$/i;
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
const themeOf = (route: string) => route.replace(/^\s*\d+\s*[._\-) ]\s*/, '').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim() || route;
const rs = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

/** Every file from a dropped folder, with its path inside the drop. */
async function readEntry(entry: FileSystemEntry, path: string, out: Array<{ file: File; path: string }>): Promise<void> {
  if (entry.isFile) {
    const file = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej));
    out.push({ file, path: `${path}${file.name}` });
    return;
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
    if (!batch.length) break;
    for (const e of batch) await readEntry(e, `${path}${entry.name}/`, out);
  }
}

export function QuickLaunch(props: {
  brand: string;
  brandCode: string;
  products: Product[];
  copies: Copy[];
  groups: Group[];
  accounts: Account[];
  languages: string[];
  states: string[];
  defaults: LaunchSettings;
  isAdmin: boolean;
}) {
  const { brand, products, copies, accounts, languages, states } = props;
  const [groups, setGroups] = useState(props.groups);
  const [picking, setPicking] = useState<number | null>(null);
  const [productId, setProductId] = useState(products[0]?.id ?? '');
  const [language, setLanguage] = useState(languages[0] ?? 'English');
  const [campaignName, setCampaignName] = useState('');
  const [accountId, setAccountId] = useState(accounts.find(a => a.live)?.id ?? accounts[0]?.id ?? '');
  const [total, setTotal] = useState('4000');
  const [where, setWhere] = useState<'india' | 'states' | 'pincodes'>('india');
  const [pickedStates, setPickedStates] = useState<string[]>([]);
  const [pincodes, setPincodes] = useState('');
  const [ageMin, setAgeMin] = useState('25');
  const [ageMax, setAgeMax] = useState('60');
  const [gender, setGender] = useState<'all' | 'male' | 'female'>('all');
  const [copyId, setCopyId] = useState('');
  const [newText, setNewText] = useState('');
  const [newHeadline, setNewHeadline] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState<QuickLaunchResult | null>(null);
  const [confirmLive, setConfirmLive] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [settings, setSettings] = useState<LaunchSettings>(props.defaults);
  const [savedNote, setSavedNote] = useState('');
  const cbo = settings.campaign.budgetMode === 'cbo';

  const account = accounts.find(a => a.id === accountId);
  const live = !!account?.live;
  const product = products.find(p => p.id === productId);
  const productCopies = copies.filter(c => c.language === language && (c.productId === productId || c.productId === null));
  // The 5 automatic texts for this product and language, written as soon as the product is picked.
  const [auto, setAuto] = useState<{ key: string; busy: boolean; message: string; copies: AutoCopy[] }>({ key: '', busy: false, message: '', copies: [] });
  const autoKey = `${productId}|${language}`;
  async function loadTexts(force = false) {
    if (!productId) return;
    setAuto(a => ({ ...a, key: autoKey, busy: true, message: force ? 'Rewriting the 5 texts…' : 'Writing the 5 texts for this product…' }));
    const r = await launchTextsAction(brand, productId, language, force).catch(e => ({ ok: false, message: (e as Error).message, copies: [] as AutoCopy[] }));
    setAuto({ key: autoKey, busy: false, message: r.message, copies: r.copies });
  }
  useEffect(() => {
    if (auto.key !== autoKey && !auto.busy) void loadTexts(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoKey]);
  const autoReady = auto.copies.filter(c => c.status === 'approved' || c.status === 'live');
  const allCount = new Set([...productCopies.map(c => c.id), ...autoReady.map(c => c.id)]).size;
  const copyChoice =
    copyId && (copyId === '__new' || copyId === '__all' || productCopies.some(c => c.id === copyId)) ? copyId : allCount ? '__all' : '__new';
  const writing = copyChoice === '__new';
  const activeCopy = writing || copyChoice === '__all' ? '' : copyChoice;
  const active = rows.filter(r => !r.skip);
  const totalNum = Number(total) || 0;
  const even = active.length ? Math.floor(totalNum / active.length) : 0;
  const budgetOf = (r: Row) => (cbo ? 0 : Number(r.budget) > 0 ? Number(r.budget) : even);
  const dayTotal = cbo ? totalNum : active.reduce((n, r) => n + budgetOf(r), 0);
  const adCount = settings.ad.format === 'carousel' ? active.filter(r => r.images.length >= 2).length : active.reduce((n, r) => n + Math.min(10, r.images.length), 0);

  const guessGroup = useMemo(() => {
    // Only this brand's own groups, matched on a real name (at least 4 letters), so a shared group
    // called "5" never lands on a folder called "3 Rotis 5 Eggs". No match means Broad.
    const words = (x: string) => x.toLowerCase().replace(/%/g, ' percent ').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
    const list = groups
      .filter(g => g.own)
      .map(g => ({ id: g.id, w: words(g.name) }))
      .filter(g => g.w.length >= 2 || (g.w[0]?.length ?? 0) >= 4)
      .sort((a, b) => b.w.length - a.w.length);
    return (theme: string) => {
      const t = new Set(words(theme));
      // Every word of the group's name must be in the folder name: "15% OFF" fits "15_Percent_OFF".
      return list.find(g => g.w.every(x => t.has(x)))?.id ?? '';
    };
  }, [groups]);

  function addFiles(list: Array<{ file: File; path: string }>) {
    const byFolder = new Map<string, Img[]>();
    for (const { file, path } of list) {
      if (!IMG.test(file.name)) continue;
      const parts = path.split('/').filter(Boolean);
      const folder = parts.length >= 2 ? parts[parts.length - 2] : 'Ad set 1';
      if (!byFolder.has(folder)) byFolder.set(folder, []);
      byFolder.get(folder)!.push({ file, url: URL.createObjectURL(file), done: false });
    }
    const next = [...rows];
    for (const [route, images] of [...byFolder.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))) {
      images.sort((a, b) => a.file.name.localeCompare(b.file.name, undefined, { numeric: true }));
      const existing = next.find(r => r.route === route);
      if (existing) existing.images.push(...images);
      else next.push({ route, theme: themeOf(route), images, groupId: guessGroup(themeOf(route)), interests: '', budget: '', skip: false });
    }
    setRows(next);
    setResult(null);
  }

  async function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragging(false);
    const out: Array<{ file: File; path: string }> = [];
    const entries = Array.from(e.dataTransfer.items).map(i => i.webkitGetAsEntry?.()).filter((x): x is FileSystemEntry => !!x);
    for (const en of entries) await readEntry(en, '', out);
    addFiles(out);
  }

  function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    addFiles(files.map(f => ({ file: f, path: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name })));
    e.target.value = '';
  }

  const update = (i: number, patch: Partial<Row>) => setRows(rs => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  async function uploadAll() {
    const todo: Array<{ r: number; k: number }> = [];
    rows.forEach((r, ri) => !r.skip && r.images.forEach((im, k) => !im.done && todo.push({ r: ri, k })));
    let n = 0;
    const errors: string[] = [];
    const work = async () => {
      for (;;) {
        const job = todo.shift();
        if (!job) return;
        const row = rows[job.r];
        const im = row.images[job.k];
        const fd = new FormData();
        fd.append('file', im.file);
        fd.append('productId', productId);
        fd.append('route', row.route);
        const res = await fetch(`/b/${brand}/launch/upload`, { method: 'POST', body: fd });
        const j = (await res.json().catch(() => ({}))) as { error?: string; approved?: boolean };
        if (res.ok) {
          im.done = true;
          if (!j.approved) errors.push(`${im.file.name}: saved but not approved (your role can't approve)`);
        } else {
          im.error = j.error ?? `Upload failed (${res.status})`;
          errors.push(`${im.file.name}: ${im.error}`);
        }
        n++;
        setBusy(`Uploading images: ${n} of ${n + todo.length}`);
      }
    };
    await Promise.all([work(), work(), work()]);
    setRows(rs => [...rs]);
    return errors;
  }

  async function estimate() {
    const fmt = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1000)}K`);
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (r.skip) continue;
      update(i, { reach: '…' });
      const res = await fetch(`/b/${brand}/launch/reach`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          accountId,
          settings,
          states: where === 'states' ? pickedStates : [],
          pincodes: where === 'pincodes' ? pincodes.split(/[\s,;]+/).filter(Boolean) : [],
          ageMin: Number(ageMin),
          ageMax: Number(ageMax),
          gender,
          interestGroupId: r.groupId && r.groupId !== '__custom' && r.groupId !== '__picked' ? r.groupId : '',
          items: r.groupId === '__picked' ? r.items ?? [] : undefined,
          interests: r.groupId === '__custom' ? r.interests : ''
        })
      }).then(x => x.json()).catch(() => ({ error: 'failed' }));
      const j = res as { lower?: number | null; upper?: number | null; error?: string; mode?: string };
      update(i, { reach: j.error ? 'Not available' : j.lower ? `${fmt(j.lower)}–${fmt(j.upper ?? j.lower)}${j.mode === 'demo' ? ' (demo)' : ''}` : 'Not available' });
    }
  }

  async function go(op: 'check' | 'create') {
    if (!productId) return setResult({ ok: false, message: 'Pick the product' });
    if (!active.length) return setResult({ ok: false, message: 'Drop your creatives folder first' });
    if (writing && !newText.trim()) return setResult({ ok: false, message: 'Pick an ad copy or write one' });
    if (copyChoice === '__all' && !allCount) return setResult({ ok: false, message: 'No approved texts yet for this product and language' });
    const prevLaunch = result?.launchId ?? '';
    setResult(null);
    setBusy('Uploading images…');
    const upErrors = await uploadAll();
    if (upErrors.length) {
      setBusy('');
      return setResult({ ok: false, message: `${upErrors.length} image(s) did not upload`, log: upErrors.map(t => ({ level: 'error', text: t })) });
    }
    setBusy(op === 'check' ? 'Checking with Meta…' : 'Creating everything paused…');
    const r = await quickLaunchAction({
      brand,
      op,
      campaignName,
      accountId,
      productId,
      language,
      totalBudget: totalNum,
      states: where === 'states' ? pickedStates : [],
      pincodes: where === 'pincodes' ? pincodes.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean) : [],
      ageMin: Number(ageMin) || 18,
      ageMax: Number(ageMax) || 65,
      gender,
      copyId: activeCopy,
      newCopy: writing ? { primaryText: newText, headline: newHeadline } : undefined,
      confirmLive,
      launchId: prevLaunch,
      settings: cbo ? { ...settings, campaign: { ...settings.campaign, campaignBudget: totalNum } } : settings,
      rows: rows.map(r => ({ route: r.route, budget: Number(r.budget) || undefined, interestGroupId: r.groupId, interests: r.interests, items: r.groupId === '__picked' ? r.items ?? [] : undefined, skip: r.skip }))
    }).catch(e => ({ ok: false, message: (e as Error).message }) as QuickLaunchResult);
    setBusy('');
    setResult(r);
  }

  return (
    <div className="ql">
      <div className="panel ql-top">
        <div className="ql-grid">
          <label className="ql-field">
            <span>Product</span>
            <select value={productId} onChange={e => setProductId(e.target.value)}>
              {products.map(p => <option key={p.id} value={p.id}>{p.title}{p.hasLink ? '' : ' (no store link)'}</option>)}
            </select>
          </label>
          <label className="ql-field">
            <span>Campaign name</span>
            <input value={campaignName} onChange={e => setCampaignName(e.target.value)} placeholder={`${props.brandCode} | ${product?.title.split('|')[0].trim() ?? 'Launch'}`} />
          </label>
          <label className="ql-field">
            <span>Ad account</span>
            <select value={accountId} onChange={e => setAccountId(e.target.value)}>
              {!accounts.length && <option value="">Demo account</option>}
              {accounts.map(a => <option key={a.id} value={a.id}>{a.name}{a.live ? '' : ' (demo until live mode is on)'}</option>)}
            </select>
          </label>
          <label className="ql-field">
            <span>{cbo ? 'Campaign daily budget (₹, CBO)' : 'Total daily budget (₹)'}</span>
            <input type="number" min={0} value={total} onChange={e => setTotal(e.target.value)} />
            <small>{cbo ? 'Meta moves it between the ad sets' : active.length ? `${rs(even)} per ad set, split evenly` : 'Split evenly across the ad sets'}</small>
          </label>
          {(() => {
            const adv = budgetAdvice(dayTotal, active.length, costGoal(settings));
            return adv ? (
              <div className={adv.tone === 'warn' ? 'warn small' : 'small muted'} style={{ gridColumn: '1 / -1', margin: 0 }}>
                <b>Budget check: </b>
                {adv.lines.join(' ')}
              </div>
            ) : null;
          })()}
          <label className="ql-field">
            <span>Language</span>
            <select value={language} onChange={e => setLanguage(e.target.value)}>
              {languages.map(l => <option key={l}>{l}</option>)}
            </select>
          </label>
          <label className="ql-field">
            <span>Age</span>
            <span className="ql-pair">
              <input type="number" min={18} max={65} value={ageMin} onChange={e => setAgeMin(e.target.value)} />
              <span>to</span>
              <input type="number" min={18} max={65} value={ageMax} onChange={e => setAgeMax(e.target.value)} />
            </span>
          </label>
          <div className="ql-field">
            <span>Gender</span>
            <div className="seg">
              {(['all', 'female', 'male'] as const).map(g => (
                <button type="button" key={g} className={gender === g ? 'on' : ''} onClick={() => setGender(g)}>{g === 'all' ? 'All' : g === 'female' ? 'Women' : 'Men'}</button>
              ))}
            </div>
          </div>
          <div className="ql-field">
            <span>Location</span>
            <div className="seg">
              <button type="button" className={where === 'india' ? 'on' : ''} onClick={() => setWhere('india')}>All India</button>
              <button type="button" className={where === 'states' ? 'on' : ''} onClick={() => setWhere('states')}>States</button>
              <button type="button" className={where === 'pincodes' ? 'on' : ''} onClick={() => setWhere('pincodes')}>Pincodes</button>
            </div>
          </div>
        </div>
        {where === 'states' && (
          <div className="ql-chips">
            {states.map(s => (
              <button type="button" key={s} className={pickedStates.includes(s) ? 'chip on' : 'chip'} onClick={() => setPickedStates(p => (p.includes(s) ? p.filter(x => x !== s) : [...p, s]))}>{s}</button>
            ))}
          </div>
        )}
        {where === 'pincodes' && <textarea value={pincodes} onChange={e => setPincodes(e.target.value)} placeholder="Pincodes, comma or one per line" rows={3} />}
        <div className="ql-copy">
          <label className="ql-field" style={{ flex: 1 }}>
            <span>Ad texts</span>
            <select value={copyChoice} onChange={e => setCopyId(e.target.value)}>
              {allCount > 0 && <option value="__all">All approved texts ({allCount}): up to 5 of each on every ad</option>}
              {productCopies.map(c => <option key={c.id} value={c.id}>Only: {c.headline || c.primaryText.slice(0, 60)}</option>)}
              <option value="__new">Write my own…</option>
            </select>
          </label>
          {writing && (
            <>
              <label className="ql-field" style={{ flex: 2 }}><span>Primary text</span><textarea rows={2} value={newText} onChange={e => setNewText(e.target.value)} /></label>
              <label className="ql-field" style={{ flex: 1 }}><span>Headline</span><input value={newHeadline} onChange={e => setNewHeadline(e.target.value)} /></label>
            </>
          )}
        </div>
        <div className="ql-texts">
          <div className="ql-texts-head">
            <b>AI texts for this product ({language})</b>
            <span className="small muted">{auto.busy ? auto.message : auto.message}</span>
            <span className="grow" />
            <button type="button" className="small" disabled={auto.busy || !productId} onClick={() => loadTexts(true)}>{auto.busy ? 'Writing…' : 'Rewrite all 5'}</button>
            <a className="small" href={`/b/${brand}/copy`}>Edit on the Copy page</a>
          </div>
          {auto.copies.length > 0 && (
            <div className="ql-texts-grid">
              {auto.copies.map(c => (
                <div key={c.id} className={`ql-text${c.status === 'approved' || c.status === 'live' ? '' : ' flagged'}`}>
                  <div className="small muted">{c.angle}{c.status === 'approved' || c.status === 'live' ? '' : ' · waits for review'}</div>
                  <div className="ql-text-body">{c.primaryText}</div>
                  <div><b>{c.headline}</b></div>
                  <div className="small muted">{c.description}</div>
                  {c.warnings.length > 0 && <div className="warn" style={{ margin: '6px 0 0' }}>{c.warnings[0]}</div>}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <LaunchSettingsForm value={settings} onChange={setSettings} adsetCount={Math.max(1, active.length)} brand={brand} accountId={accountId} />
      {props.isAdmin && (
        <p className="small" style={{ margin: '-6px 0 12px' }}>
          <button type="button" className="small" onClick={async () => { const r = await saveLaunchDefaultsAction(brand, settings); setSavedNote(r.message); }}>Save these settings as this brand&apos;s defaults</button>{' '}
          <span className="muted">{savedNote}</span>
        </p>
      )}

      <div
        className={`ql-drop${dragging ? ' over' : ''}`}
        onDragOver={e => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        onClick={() => fileInput.current?.click()}
      >
        <b>Drop your creatives folder here</b>
        <span>or click to choose it. Each folder inside becomes one ad set, and each image in it becomes one ad.</span>
        <input
          ref={fileInput}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp"
          style={{ display: 'none' }}
          onChange={onPick}
          {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
        />
      </div>

      {rows.length > 0 && (
        <div className="panel flush">
          <div className="ql-head">
            <b>{active.length} ad sets · {adCount} ads · {rs(dayTotal)} a day</b>
            <span className="row">
              <button type="button" className="small" onClick={estimate}>Estimate audience sizes</button>
              <button type="button" className="small" onClick={() => setRows([])}>Clear</button>
            </span>
          </div>
          <div className="tablewrap">
            <table className="ql-table">
              <thead>
                <tr>
                  <th style={{ width: 30 }}>On</th>
                  <th>Ad set (folder)</th>
                  <th>Ads</th>
                  <th>Interests</th>
                  <th>Audience</th>
                  {!cbo && <th style={{ width: 110 }}>Budget ₹/day</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const g = groups.find(x => x.id === r.groupId);
                  return (
                    <tr key={r.route} className={r.skip ? 'off' : ''}>
                      <td><input type="checkbox" checked={!r.skip} onChange={e => update(i, { skip: !e.target.checked })} /></td>
                      <td>
                        <b>{r.theme}</b>
                        <div className="small muted">{r.route}</div>
                      </td>
                      <td>
                        <div className="ql-thumbs">
                          {r.images.slice(0, 10).map(im => (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img key={im.url} src={im.url} alt={im.file.name} title={im.error ?? im.file.name} className={im.error ? 'bad' : im.done ? 'done' : ''} />
                          ))}
                        </div>
                        {r.images.length > 10 && <div className="small muted">Only the first 10 are used</div>}
                      </td>
                      <td>
                        <select value={r.groupId} onChange={e => update(i, { groupId: e.target.value })}>
                          <option value="">Broad (no interests)</option>
                          {groups.filter(x => x.own).length > 0 && (
                            <optgroup label="This brand">
                              {groups.filter(x => x.own).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
                            </optgroup>
                          )}
                          <optgroup label="Shared (old tool)">
                            {groups.filter(x => !x.own).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
                          </optgroup>
                          <option value="__custom">Type my own…</option>
                          {r.groupId === '__picked' && <option value="__picked">Picked in detailed targeting ({r.items?.length ?? 0})</option>}
                        </select>
                        <button type="button" className="small" style={{ marginTop: 4 }} onClick={() => setPicking(i)}>Detailed targeting…</button>
                        {r.groupId === '__custom' ? (
                          <>
                            <input value={r.interests} onChange={e => update(i, { interests: e.target.value })} placeholder="Gym, Physical fitness, Protein" />
                            <InterestSearch brand={brand} accountId={accountId} onPick={n => update(i, { interests: [r.interests, n].filter(Boolean).join(', ') })} />
                          </>
                        ) : r.groupId === '__picked' ? (
                          <div className="small muted">{(r.items ?? []).map(x => `${x.name} (${TARGET_TYPE_LABEL[x.type]})`).join(', ') || 'Broad'}</div>
                        ) : (
                          <div className="small muted">{g ? g.keywords.join(', ') || 'Broad' : 'Broad'}</div>
                        )}
                      </td>
                      <td className="small" style={{ whiteSpace: 'nowrap' }}>{r.reach ?? <span className="muted">-</span>}</td>
                      {!cbo && (
                        <td>
                          <input type="number" min={0} value={r.budget} placeholder={String(even)} onChange={e => update(i, { budget: e.target.value })} />
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {result && (
        <div className={`panel ${result.ok ? 'ql-ok' : 'ql-err'}`}>
          <b>{result.message}</b>
          {result.log && result.log.filter(l => l.level !== 'info').length > 0 && (
            <ul className="ql-log">
              {result.log.filter(l => l.level !== 'info').slice(0, 60).map((l, i) => <li key={i} className={l.level}>{l.text}</li>)}
            </ul>
          )}
          {result.launchId && <p className="small"><a href={`/b/${brand}/launch/${result.launchId}`}>Open this launch</a></p>}
        </div>
      )}

      {picking !== null && rows[picking] && (() => {
        const r = rows[picking];
        const g = groups.find(x => x.id === r.groupId);
        return (
          <TargetingPicker
            brand={brand}
            accountId={accountId}
            title={`Detailed targeting: ${r.theme}`}
            initial={r.groupId === '__picked' ? r.items ?? [] : (g as { items?: TargetItem[] } | undefined)?.items ?? []}
            defaultGroupName={r.theme}
            onClose={() => setPicking(null)}
            onDone={items => {
              update(picking, { items, groupId: items.length ? '__picked' : '' });
              setPicking(null);
            }}
            onSaveGroup={async (name, items) => {
              const res = await saveTargetGroupAction(brand, name, items);
              if (res.group) setGroups(gs => [...gs.filter(x => x.id !== res.group!.id), { ...res.group!, items } ]);
              return res.message;
            }}
          />
        );
      })()}

      <div className="ql-actions">
        {live && (
          <label className="inline small">
            <input type="checkbox" checked={confirmLive} onChange={e => setConfirmLive(e.target.checked)} style={{ width: 'auto' }} /> I&apos;ve checked it: {active.length} ad sets, {rs(dayTotal)} a day in total, created paused in {account?.name}
          </label>
        )}
        {!live && <span className="small muted">Live mode is off, so this uses the demo account and nothing reaches Meta.</span>}
        <span className="grow" />
        {busy && <span className="small">{busy}</span>}
        <button type="button" disabled={!!busy} onClick={() => go('check')}>Check (creates nothing)</button>
        <button type="button" className="primary" disabled={!!busy || (live && !confirmLive)} onClick={() => go('create')}>Create paused</button>
      </div>
    </div>
  );
}

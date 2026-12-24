'use client';

import { useEffect, useState } from 'react';
import { TargetingPicker } from '@/components/targeting-picker';
import {
  ATTRIBUTIONS,
  BID_STRATEGIES,
  CTAS,
  ENHANCEMENTS,
  PLATFORMS,
  POSITIONS,
  SPECIAL_CATEGORIES,
  settingsErrors,
  settingsWarnings,
  type BidStrategy,
  type LaunchSettings,
  type Platform,
  TARGET_TYPE_LABEL
} from '@/lib/launch/settings';

type Props = {
  value: LaunchSettings;
  onChange: (s: LaunchSettings) => void;
  adsetCount: number;
  brand: string;
  accountId: string;
};

const toLocal = (iso: string) => (iso ? new Date(new Date(iso).getTime() - new Date(iso).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');

const PLATFORM_LABEL: Record<Platform, string> = { facebook: 'Facebook', instagram: 'Instagram', messenger: 'Messenger', audience_network: 'Audience Network' };

function Seg<T extends string>({ value, options, onChange }: { value: T; options: Array<[T, string]>; onChange: (v: T) => void }) {
  return (
    <div className="seg">
      {options.map(([k, l]) => (
        <button type="button" key={k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{l}</button>
      ))}
    </div>
  );
}

function BidFields({ strategy, amount, roas, onChange }: { strategy: BidStrategy; amount: number; roas: number; onChange: (p: { bidStrategy?: BidStrategy; bidAmount?: number; roasGoal?: number }) => void }) {
  return (
    <>
      <label className="ql-field">
        <span>Bid strategy</span>
        <select value={strategy} onChange={e => onChange({ bidStrategy: e.target.value as BidStrategy })}>
          {BID_STRATEGIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </label>
      {(strategy === 'COST_CAP' || strategy === 'LOWEST_COST_WITH_BID_CAP') && (
        <label className="ql-field">
          <span>{strategy === 'COST_CAP' ? 'Cost per result goal (₹)' : 'Bid cap (₹)'}</span>
          <input type="number" min={1} value={amount || ''} placeholder="300" onChange={e => onChange({ bidAmount: Number(e.target.value) })} />
        </label>
      )}
      {strategy === 'LOWEST_COST_WITH_MIN_ROAS' && (
        <label className="ql-field">
          <span>ROAS goal</span>
          <input type="number" min={0} step={0.1} value={roas || ''} placeholder="2.5" onChange={e => onChange({ roasGoal: Number(e.target.value) })} />
        </label>
      )}
    </>
  );
}

/** A word box that suggests Meta's own interests as you type. */
export function InterestSearch({ brand, accountId, onPick, placeholder }: { brand: string; accountId: string; onPick: (name: string) => void; placeholder?: string }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Array<{ id: string; name: string; size: number | null; path: string }>>([]);
  useEffect(() => {
    if (q.trim().length < 2) {
      setHits([]);
      return;
    }
    const t = setTimeout(async () => {
      const r = await fetch(`/b/${brand}/launch/interests?q=${encodeURIComponent(q)}&account=${encodeURIComponent(accountId)}`).then(x => x.json()).catch(() => ({ results: [] }));
      setHits((r as { results: typeof hits }).results ?? []);
    }, 350);
    return () => clearTimeout(t);
  }, [q, brand, accountId]);
  return (
    <div className="ql-search">
      <input value={q} onChange={e => setQ(e.target.value)} placeholder={placeholder ?? 'Search Meta interests…'} />
      {hits.length > 0 && (
        <div className="ql-hits">
          {hits.map(h => (
            <button type="button" key={h.id} onClick={() => { onPick(h.name); setQ(''); setHits([]); }}>
              <b>{h.name}</b>
              <span>{h.size ? `${(h.size / 1e6).toFixed(1)}M people` : ''}{h.path ? ` · ${h.path}` : ''}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function LaunchSettingsForm({ value: st, onChange, adsetCount, brand, accountId }: Props) {
  const [open, setOpen] = useState<'' | 'campaign' | 'adset' | 'ad'>('');
  const [narrowPick, setNarrowPick] = useState(false);
  const set = (fn: (s: LaunchSettings) => void) => {
    const n = structuredClone(st);
    fn(n);
    onChange(n);
  };
  const errs = settingsErrors(st, adsetCount);
  const warns = settingsWarnings(st, adsetCount);
  const cbo = st.campaign.budgetMode === 'cbo';
  const onCount = Object.values(st.ad.enhancements).filter(Boolean).length;
  const summary = {
    campaign: `${cbo ? 'Campaign budget (CBO)' : 'Ad set budgets (ABO)'}${st.campaign.catalogId ? ' · catalog' : ''}${st.campaign.spendCap ? ` · limit ₹${st.campaign.spendCap}` : ''}`,
    adset: `${BID_STRATEGIES.find(([k]) => k === (cbo ? st.campaign.bidStrategy : st.adset.bidStrategy))?.[1]}${(cbo ? st.campaign.bidAmount : st.adset.bidAmount) ? ` ₹${cbo ? st.campaign.bidAmount : st.adset.bidAmount}` : ''} · ${ATTRIBUTIONS.find(([k]) => k === st.adset.attribution)?.[1]} · Advantage+ audience ${st.adset.advantageAudience ? 'on' : 'off'} · ${st.adset.placements === 'advantage' ? 'Advantage+ placements' : `${st.adset.platforms.length} platform(s)`}${st.adset.customers === 'new' ? ' · new customers' : ''}`,
    ad: `${st.ad.format === 'carousel' ? 'Carousel' : 'Single image'} · ${CTAS.find(([k]) => k === st.ad.cta)?.[1]} · ${st.ad.multiText ? 'up to 5 texts each' : 'one text'} · Advantage+ edits ${onCount ? `${onCount} on` : 'off'}`
  };
  const section = (key: 'campaign' | 'adset' | 'ad', title: string, body: React.ReactNode) => (
    <div className={`ql-sec${open === key ? ' open' : ''}`}>
      <button type="button" className="ql-sec-head" onClick={() => setOpen(open === key ? '' : key)}>
        <b>{title}</b>
        <span>{summary[key]}</span>
        <i>{open === key ? '−' : '+'}</i>
      </button>
      {open === key && <div className="ql-sec-body">{body}</div>}
    </div>
  );

  return (
    <div className="ql-settings">
      {section(
        'campaign',
        'Campaign',
        <div className="ql-grid">
          <div className="ql-field">
            <span>Budget</span>
            <Seg value={st.campaign.budgetMode} options={[['abo', 'Ad set budget (ABO)'], ['cbo', 'Campaign budget (CBO)']]} onChange={v => set(s => void (s.campaign.budgetMode = v))} />
            <small>{cbo ? 'Meta moves one campaign budget between the ad sets. The total daily budget above becomes the campaign budget.' : 'Each ad set gets its own fixed budget, split evenly from the total above.'}</small>
          </div>
          {cbo && <BidFields strategy={st.campaign.bidStrategy} amount={st.campaign.bidAmount} roas={st.campaign.roasGoal} onChange={p => set(s => void Object.assign(s.campaign, p))} />}
          <label className="ql-field">
            <span>Campaign spending limit (₹, optional)</span>
            <input type="number" min={0} value={st.campaign.spendCap || ''} placeholder="No limit" onChange={e => set(s => void (s.campaign.spendCap = Number(e.target.value)))} />
          </label>
          <label className="ql-field">
            <span>Product catalog id (optional)</span>
            <input value={st.campaign.catalogId} placeholder="None" onChange={e => set(s => void (s.campaign.catalogId = e.target.value.trim()))} />
          </label>
          {st.campaign.catalogId && (
            <label className="ql-field">
              <span>Product set id</span>
              <input value={st.adset.productSetId} onChange={e => set(s => void (s.adset.productSetId = e.target.value.trim()))} />
            </label>
          )}
          <label className="ql-field">
            <span>Special ad category</span>
            <select value={st.campaign.specialCategories[0] ?? ''} onChange={e => set(s => void (s.campaign.specialCategories = e.target.value ? [e.target.value] : []))}>
              <option value="">None</option>
              {SPECIAL_CATEGORIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          <div className="ql-field">
            <span>Multi-advertiser ads</span>
            <Seg value={st.campaign.multiAdvertiser ? 'on' : 'off'} options={[['off', 'Off'], ['on', 'On']]} onChange={v => set(s => void (s.campaign.multiAdvertiser = v === 'on'))} />
            <small>On lets Meta show your ad next to other brands&apos; ads.</small>
          </div>
        </div>
      )}
      {section(
        'adset',
        'Ad sets',
        <>
          <div className="ql-grid">
            <div className="ql-field">
              <span>Conversion</span>
              <b className="small">Website · Purchase · your brand pixel</b>
            </div>
            {!cbo && <BidFields strategy={st.adset.bidStrategy} amount={st.adset.bidAmount} roas={st.adset.roasGoal} onChange={p => set(s => void Object.assign(s.adset, p))} />}
            <label className="ql-field">
              <span>Attribution</span>
              <select value={st.adset.attribution} onChange={e => set(s => void (s.adset.attribution = e.target.value as LaunchSettings['adset']['attribution']))}>
                {ATTRIBUTIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </label>
            <div className="ql-field">
              <span>Customers</span>
              <Seg value={st.adset.customers} options={[['all', 'All'], ['new', 'New only']]} onChange={v => set(s => void (s.adset.customers = v))} />
            </div>
            {st.adset.customers === 'new' && (
              <label className="ql-field">
                <span>Existing customers audience id</span>
                <input value={st.adset.existingCustomersAudienceId} placeholder="From Meta Audiences" onChange={e => set(s => void (s.adset.existingCustomersAudienceId = e.target.value.trim()))} />
              </label>
            )}
            <label className="ql-field">
              <span>Start (optional)</span>
              <input type="datetime-local" value={toLocal(st.adset.startTime)} onChange={e => set(s => void (s.adset.startTime = e.target.value ? new Date(e.target.value).toISOString() : ''))} />
            </label>
            <label className="ql-field">
              <span>End (optional)</span>
              <input type="datetime-local" value={toLocal(st.adset.endTime)} onChange={e => set(s => void (s.adset.endTime = e.target.value ? new Date(e.target.value).toISOString() : ''))} />
            </label>
            <div className="ql-field">
              <span>Advantage+ audience</span>
              <Seg value={st.adset.advantageAudience ? 'on' : 'off'} options={[['off', 'Off: hard limits'], ['on', 'On: suggestions']]} onChange={v => set(s => void (s.adset.advantageAudience = v === 'on'))} />
              <small>{st.adset.advantageAudience ? 'Minimum age (up to 25) stays a limit. Max age, gender and interests become suggestions; Meta can go beyond them.' : 'Age, gender and interests are strict limits.'}</small>
            </div>
          </div>
          <div className="ql-field" style={{ marginTop: 10 }}>
            <span>Narrow further (people must also match one of these)</span>
            <div className="ql-chips">
              {st.adset.narrowInterests.map(n => (
                <button type="button" key={n} className="chip on" onClick={() => set(s => void (s.adset.narrowInterests = s.adset.narrowInterests.filter(x => x !== n)))}>{n} ×</button>
              ))}
            </div>
            <div className="ql-chips">
              {st.adset.narrowItems.map(n => (
                <button type="button" key={`${n.type}:${n.id}`} className="chip on" onClick={() => set(s => void (s.adset.narrowItems = s.adset.narrowItems.filter(x => !(x.id === n.id && x.type === n.type))))}>{n.name} · {TARGET_TYPE_LABEL[n.type]} ×</button>
              ))}
              <button type="button" className="small" onClick={() => setNarrowPick(true)}>Pick behaviours, demographics or interests…</button>
            </div>
            <InterestSearch brand={brand} accountId={accountId} placeholder="Or type an interest word" onPick={name => set(s => void (s.adset.narrowInterests = Array.from(new Set([...s.adset.narrowInterests, name]))))} />
            {narrowPick && (
              <TargetingPicker
                brand={brand}
                accountId={accountId}
                title="Narrow further: people must also match one of these"
                initial={st.adset.narrowItems}
                onClose={() => setNarrowPick(false)}
                onDone={items => {
                  set(s => void (s.adset.narrowItems = items));
                  setNarrowPick(false);
                }}
              />
            )}
          </div>
          <div className="ql-field" style={{ marginTop: 10 }}>
            <span>Placements</span>
            <Seg value={st.adset.placements} options={[['advantage', 'Advantage+ placements'], ['manual', 'Manual']]} onChange={v => set(s => void (s.adset.placements = v))} />
          </div>
          {st.adset.placements === 'manual' && (
            <div className="ql-places">
              {PLATFORMS.map(p => {
                const on = st.adset.platforms.includes(p);
                return (
                  <div key={p} className={`ql-place${on ? ' on' : ''}`}>
                    <label className="inline">
                      <input type="checkbox" checked={on} onChange={e => set(s => void (s.adset.platforms = e.target.checked ? [...s.adset.platforms, p] : s.adset.platforms.filter(x => x !== p)))} />
                      <b>{PLATFORM_LABEL[p]}</b>
                    </label>
                    {on && (
                      <div className="ql-chips">
                        {POSITIONS[p].map(([k, l]) => {
                          const has = st.adset.positions[p].includes(k);
                          return (
                            <button type="button" key={k} className={has ? 'chip on' : 'chip'} onClick={() => set(s => void (s.adset.positions[p] = has ? s.adset.positions[p].filter(x => x !== k) : [...s.adset.positions[p], k]))}>{l}</button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
      {section(
        'ad',
        'Ads',
        <>
          <div className="ql-grid">
            <div className="ql-field">
              <span>Format</span>
              <Seg value={st.ad.format} options={[['single', 'Single image'], ['carousel', 'Carousel']]} onChange={v => set(s => void (s.ad.format = v))} />
              <small>{st.ad.format === 'carousel' ? 'Each folder becomes one carousel ad, its images are the cards (2 to 10).' : 'Each image becomes its own ad.'}</small>
            </div>
            <label className="ql-field">
              <span>Call to action</span>
              <select value={st.ad.cta} onChange={e => set(s => void (s.ad.cta = e.target.value as LaunchSettings['ad']['cta']))}>
                {CTAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </label>
            <div className="ql-field">
              <span>Text options</span>
              <Seg value={st.ad.multiText ? 'multi' : 'one'} options={[['multi', 'Up to 5 of each'], ['one', 'One per ad']]} onChange={v => set(s => void (s.ad.multiText = v === 'multi'))} />
              <small>{st.ad.multiText ? 'Every ad gets up to 5 primary texts, 5 headlines and 5 descriptions; Meta shows the best mix.' : 'Each ad gets one text, taking turns through your approved copy.'}</small>
            </div>
            <div className="ql-field">
              <span>Identity and link</span>
              <b className="small">Brand Page + Instagram, product page with UTM tags</b>
            </div>
          </div>
          <div className="ql-field" style={{ marginTop: 10 }}>
            <span>Advantage+ creative edits (Meta changes your ads when on)</span>
            <div className="ql-enh">
              {ENHANCEMENTS.map(([k, l]) => (
                <label key={k} className="inline">
                  <input type="checkbox" checked={!!st.ad.enhancements[k]} onChange={e => set(s => void (s.ad.enhancements[k] = e.target.checked))} /> {l}
                </label>
              ))}
            </div>
            <small>After building, the tool reads back what Meta saved and tells you if Meta changed any of these.</small>
          </div>
        </>
      )}
      {(errs.length > 0 || warns.length > 0) && (
        <ul className="ql-log" style={{ marginTop: 8 }}>
          {errs.map(e => <li key={e} className="error">{e}</li>)}
          {warns.map(w => <li key={w} className="warn">{w}</li>)}
        </ul>
      )}
    </div>
  );
}

'use client';

import { useState } from 'react';
import { LaunchSettingsForm } from '@/components/launch-settings';
import { TargetingPicker } from '@/components/targeting-picker';
import { saveTargetGroupAction } from '@/app/quick-launch-actions';
import { TARGET_TYPE_LABEL, budgetAdvice, costGoal, type LaunchSettings, type TargetItem } from '@/lib/launch/settings';

/** Every Ads Manager setting of a saved launch, editable after a Check or a failed Build. Posts as one hidden field. */
export function LaunchEditSettings(props: { initial: LaunchSettings; adsetCount: number; perAdsetTotal: number; brand: string; accountId: string; campaignBuilt: boolean }) {
  const [st, setSt] = useState<LaunchSettings>(props.initial);
  const cbo = st.campaign.budgetMode === 'cbo';
  return (
    <div className="panel">
      <h3>Campaign, ad set and ad settings</h3>
      {props.campaignBuilt && (
        <p className="small muted">The campaign already exists in Meta, so changes to its budget type, budget and bid apply to ad sets built from now on; change the existing campaign in Ads Manager.</p>
      )}
      {cbo && (
        <label className="ql-field" style={{ maxWidth: 320, marginBottom: 10 }}>
          <span>Campaign daily budget (₹, CBO)</span>
          <input
            type="number"
            min={0}
            value={st.campaign.campaignBudget || ''}
            placeholder={props.perAdsetTotal ? String(props.perAdsetTotal) : ''}
            onChange={e => setSt(s => ({ ...s, campaign: { ...s.campaign, campaignBudget: Number(e.target.value) || 0 } }))}
          />
          <small>Meta moves it between the {props.adsetCount} ad sets; the ad set budget boxes below are not used</small>
        </label>
      )}
      {(() => {
        const adv = budgetAdvice(cbo ? st.campaign.campaignBudget || props.perAdsetTotal : props.perAdsetTotal, props.adsetCount, costGoal(st));
        return adv ? <div className={adv.tone === 'warn' ? 'warn small' : 'small muted'} style={{ marginBottom: 10 }}><b>Budget check: </b>{adv.lines.join(' ')}</div> : null;
      })()}
      <LaunchSettingsForm value={st} onChange={setSt} adsetCount={props.adsetCount} brand={props.brand} accountId={props.accountId} />
      <input type="hidden" name="settings" value={JSON.stringify(st)} />
    </div>
  );
}

type Group = { id: string; name: string; items: TargetItem[] };

/** One ad set's targeting: an interest group from the list, or exact Meta items from the picker. */
export function RowTargeting(props: { rowKey: string; brand: string; accountId: string; groups: Group[]; groupId: string; items: TargetItem[]; theme: string; disabled?: boolean }) {
  const [groups, setGroups] = useState(props.groups);
  const [groupId, setGroupId] = useState(props.groupId);
  const [items, setItems] = useState<TargetItem[]>(props.items);
  const [open, setOpen] = useState(false);
  const k = props.rowKey;
  const group = groups.find(g => g.id === groupId);
  return (
    <div style={{ flex: 2, minWidth: 220 }}>
      <label>Interests</label>
      <div style={{ display: 'flex', gap: 6 }}>
        <select
          name={`row_${k}_interestGroupId`}
          value={items.length ? '' : groupId}
          onChange={e => {
            setGroupId(e.target.value);
            setItems([]);
          }}
          disabled={props.disabled}
        >
          <option value="">{items.length ? `Picked: ${items.length} item(s)` : 'Broad (no interests)'}</option>
          {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
        <button type="button" disabled={props.disabled} onClick={() => setOpen(true)} style={{ whiteSpace: 'nowrap' }}>Detailed targeting…</button>
      </div>
      {items.length > 0 && (
        <div className="small" style={{ marginTop: 4 }}>
          {items.map(i => <span key={`${i.type}:${i.id}`} className="chip on" style={{ marginRight: 4 }}>{i.name} <span className="muted">· {TARGET_TYPE_LABEL[i.type]}</span></span>)}
        </div>
      )}
      <input type="hidden" name={`row_${k}_items`} value={JSON.stringify(items)} />
      {open && (
        <TargetingPicker
          brand={props.brand}
          accountId={props.accountId}
          title={`Detailed targeting: ${props.theme}`}
          initial={items.length ? items : group?.items ?? []}
          defaultGroupName={props.theme}
          onClose={() => setOpen(false)}
          onDone={picked => {
            setItems(picked);
            if (!picked.length) setGroupId('');
            setOpen(false);
          }}
          onSaveGroup={async (name, picked) => {
            const res = await saveTargetGroupAction(props.brand, name, picked);
            if (res.group) setGroups(gs => [...gs.filter(x => x.id !== res.group!.id), { id: res.group!.id, name: res.group!.name, items: picked }]);
            return res.message;
          }}
        />
      )}
    </div>
  );
}

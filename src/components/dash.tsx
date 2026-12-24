/** Dashboard pieces drawn on the server (no chart library). */

import { change } from '@/lib/report/metrics';

/** A number card with its change against the days just before. */
export function Kpi({ label, value, now, before, lowGood, title }: { label: string; value: string; now?: number | null; before?: number | null; lowGood?: boolean; title?: string }) {
  const d = now === undefined || before === undefined ? null : change(now ?? null, before ?? null);
  const good = d === null ? null : lowGood ? d < 0 : d > 0;
  return (
    <div className="kpi" title={title}>
      <span className="kpi-label">{label}</span>
      <b>{value}</b>
      {d !== null && (
        <span className={`kpi-delta ${Math.abs(d) < 0.5 ? '' : good ? 'up' : 'down'}`} title="Change against the same number of days just before">
          {d > 0 ? '▲' : d < 0 ? '▼' : '•'} {Math.abs(d).toFixed(Math.abs(d) < 10 ? 1 : 0)}%
        </span>
      )}
      {d === null && before !== undefined && <span className="kpi-delta">no earlier numbers</span>}
    </div>
  );
}

/** Impressions → clicks → page views → carts → checkouts → purchases, with the rate between steps. */
export function Funnel({ steps }: { steps: Array<{ label: string; value: number }> }) {
  const max = Math.max(1, steps[0]?.value ?? 1);
  return (
    <div className="funnel">
      {steps.map((s, i) => {
        const prev = i ? steps[i - 1].value : null;
        const rate = prev ? (s.value / prev) * 100 : null;
        return (
          <div key={s.label} className="funnel-row">
            <span className="small">{s.label}</span>
            <span className="funnel-bar">
              <span style={{ width: `${Math.max(1.5, (Math.log10(s.value + 1) / Math.log10(max + 1)) * 100)}%` }} />
            </span>
            <span className="small">
              <b>{Math.round(s.value).toLocaleString('en-IN')}</b>
              {rate !== null && <span className="muted"> · {rate < 1 ? rate.toFixed(2) : rate.toFixed(1)}%</span>}
            </span>
          </div>
        );
      })}
      <p className="small muted" style={{ marginTop: 6 }}>Bars use a log scale so small steps stay visible; % is the share that reached the next step.</p>
    </div>
  );
}

/** A creative's picture, or a plain tile when there is none. */
export function Thumb({ src, size = 44, alt = '' }: { src: string | null | undefined; size?: number; alt?: string }) {
  if (!src) return <span className="thumb thumb-empty" style={{ width: size, height: size }} aria-hidden>▦</span>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img className="thumb" src={src} alt={alt} width={size} height={size} loading="lazy" referrerPolicy="no-referrer" />;
}

/** Background for a cost-per-purchase cell: green under target, amber near it, red above, grey with no sales. */
export function cppTone(cpp: number | null, spend: number, target: number): string {
  if (spend <= 0) return 'heat-0';
  if (cpp === null) return spend >= target ? 'heat-bad' : 'heat-0';
  if (cpp <= target * 0.8) return 'heat-good';
  if (cpp <= target) return 'heat-ok';
  if (cpp <= target * 1.4) return 'heat-warn';
  return 'heat-bad';
}

/** Share bars: each row shows its share of the total and a second number beside it. */
export function Share({ items, format, note }: { items: Array<{ label: string; value: number; note?: string; tone?: string }>; format: (n: number) => string; note?: string }) {
  const total = items.reduce((n, i) => n + i.value, 0) || 1;
  const max = Math.max(1, ...items.map(i => i.value));
  return (
    <div>
      {items.map(i => (
        <div key={i.label} className="share-row small">
          <span className="share-label" title={i.label}>{i.label}</span>
          <span className="share-track">
            <span className={`share-fill ${i.tone ?? ''}`} style={{ width: `${(i.value / max) * 100}%` }} />
          </span>
          <span>
            {format(i.value)} <span className="muted">({((i.value / total) * 100).toFixed(0)}%)</span>
            {i.note ? <span className="muted"> · {i.note}</span> : null}
          </span>
        </div>
      ))}
      {note && <p className="small muted">{note}</p>}
    </div>
  );
}

/** Spend bars with a purchases line, for 24 hours or any short list of slots. */
export function SlotChart({ slots }: { slots: Array<{ label: string; spend: number; purchases: number }> }) {
  if (!slots.length) return <p className="small muted">Nothing to show.</p>;
  const W = 900;
  const H = 200;
  const pad = { l: 50, r: 34, t: 12, b: 28 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const maxS = Math.max(1, ...slots.map(d => d.spend));
  const maxP = Math.max(1, ...slots.map(d => d.purchases));
  const bw = iw / slots.length;
  const x = (i: number) => pad.l + i * bw + bw / 2;
  const yS = (v: number) => pad.t + ih - (v / maxS) * ih;
  const yP = (v: number) => pad.t + ih - (v / maxP) * ih;
  const line = slots.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${yP(d.purchases).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto' }} role="img" aria-label="Spend and purchases per slot">
      {[0, 0.5, 1].map(f => (
        <g key={f}>
          <line x1={pad.l} x2={W - pad.r} y1={pad.t + ih * (1 - f)} y2={pad.t + ih * (1 - f)} stroke="#e7e4dc" />
          <text x={pad.l - 6} y={pad.t + ih * (1 - f) + 4} fontSize="11" textAnchor="end" fill="#7a766e">₹{Math.round(maxS * f).toLocaleString('en-IN')}</text>
          <text x={W - pad.r + 6} y={pad.t + ih * (1 - f) + 4} fontSize="11" fill="#2f6f4f">{Math.round(maxP * f)}</text>
        </g>
      ))}
      {slots.map((d, i) => (
        <rect key={d.label} x={x(i) - bw * 0.36} y={yS(d.spend)} width={bw * 0.72} height={pad.t + ih - yS(d.spend)} fill="#d9cfb8">
          <title>{`${d.label}: ₹${Math.round(d.spend).toLocaleString('en-IN')} spend, ${d.purchases} purchases`}</title>
        </rect>
      ))}
      <path d={line} fill="none" stroke="#2f6f4f" strokeWidth="2.5" />
      {slots.map((d, i) => <circle key={d.label} cx={x(i)} cy={yP(d.purchases)} r="3" fill="#2f6f4f" />)}
      {slots.map((d, i) => (
        <text key={d.label} x={x(i)} y={H - 10} fontSize="11" textAnchor="middle" fill="#7a766e">{d.label}</text>
      ))}
    </svg>
  );
}

/** A small badge for Meta's learning phase. */
export function LearningBadge({ v }: { v: 'learning' | 'limited' | 'done' | null | undefined }) {
  if (v === 'limited') return <span className="badge learn-limited" title="Not getting about 50 results a week, so delivery is less steady. A bigger budget or audience usually helps.">Learning limited</span>;
  if (v === 'learning') return <span className="badge learn-on" title="Still learning: results can swing, so avoid big edits">Learning</span>;
  return null;
}

/** Delivery status as a coloured dot and plain words. */
export function StatusPill({ status }: { status: string }) {
  const s = status.toUpperCase();
  const tone = s === 'ACTIVE' ? 'on' : /PAUSED/.test(s) ? 'off' : /ISSUES|DISAPPROVED/.test(s) ? 'bad' : /ARCHIVED|DELETED/.test(s) ? 'off' : 'wait';
  return (
    <span className={`pill pill-${tone}`}>
      <i /> {s.replace(/_/g, ' ').toLowerCase()}
    </span>
  );
}

/** Small server-drawn charts (no chart library). */

const rs = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

export function TrendChart({ days }: { days: Array<{ date: string; spend: number; purchases: number }> }) {
  if (!days.length) return <p className="small muted">No spend in these days.</p>;
  const W = 900;
  const H = 240;
  const pad = { l: 56, r: 40, t: 16, b: 34 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const maxS = Math.max(1, ...days.map(d => d.spend));
  const maxP = Math.max(1, ...days.map(d => d.purchases));
  const bw = iw / days.length;
  const x = (i: number) => pad.l + i * bw + bw / 2;
  const yS = (v: number) => pad.t + ih - (v / maxS) * ih;
  const yP = (v: number) => pad.t + ih - (v / maxP) * ih;
  const line = days.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${yP(d.purchases).toFixed(1)}`).join(' ');
  const every = Math.max(1, Math.ceil(days.length / 10));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto' }} role="img" aria-label="Spend and purchases per day">
      {[0, 0.5, 1].map(f => (
        <g key={f}>
          <line x1={pad.l} x2={W - pad.r} y1={pad.t + ih * (1 - f)} y2={pad.t + ih * (1 - f)} stroke="#e7e4dc" />
          <text x={pad.l - 6} y={pad.t + ih * (1 - f) + 4} fontSize="11" textAnchor="end" fill="#7a766e">{rs(maxS * f)}</text>
          <text x={W - pad.r + 6} y={pad.t + ih * (1 - f) + 4} fontSize="11" fill="#2f6f4f">{Math.round(maxP * f)}</text>
        </g>
      ))}
      {days.map((d, i) => (
        <rect key={d.date} x={x(i) - bw * 0.35} y={yS(d.spend)} width={bw * 0.7} height={pad.t + ih - yS(d.spend)} fill="#d9cfb8">
          <title>{`${d.date}: ${rs(d.spend)} spend, ${d.purchases} purchases`}</title>
        </rect>
      ))}
      <path d={line} fill="none" stroke="#2f6f4f" strokeWidth="2.5" />
      {days.map((d, i) => <circle key={d.date} cx={x(i)} cy={yP(d.purchases)} r="3" fill="#2f6f4f" />)}
      {days.map((d, i) =>
        i % every === 0 ? (
          <text key={d.date} x={x(i)} y={H - 12} fontSize="11" textAnchor="middle" fill="#7a766e">
            {new Date(`${d.date}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' })}
          </text>
        ) : null
      )}
    </svg>
  );
}

/** One horizontal bar per item, for comparing routes or campaigns. */
export function Bars({ items, format }: { items: Array<{ label: string; value: number; note?: string }>; format: (n: number) => string }) {
  const max = Math.max(1, ...items.map(i => i.value));
  return (
    <div>
      {items.map(i => (
        <div key={i.label} className="small" style={{ display: 'grid', gridTemplateColumns: 'minmax(120px, 28%) 1fr auto', gap: 8, alignItems: 'center', margin: '4px 0' }}>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={i.label}>{i.label}</span>
          <span style={{ background: '#efebe2', borderRadius: 4, height: 14 }}>
            <span style={{ display: 'block', width: `${(i.value / max) * 100}%`, height: 14, background: '#2f6f4f', borderRadius: 4 }} />
          </span>
          <span>{format(i.value)}{i.note ? <span className="muted"> · {i.note}</span> : null}</span>
        </div>
      ))}
    </div>
  );
}

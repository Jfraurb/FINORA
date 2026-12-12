/**
 * Hand-written SVG charts. Rules (dataviz method): one axis, thin marks, 2px
 * lines, recessive grid, hover tooltip on every chart, data table available,
 * series colours from the validated pair (--series-1 / --series-2), text in
 * text inks, red reserved for losses.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';

/** Chart drawing width follows the container so text keeps its real size. */
function useWidth(ref: RefObject<HTMLDivElement | null>) {
  const [w, setW] = useState(640);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const ro = new ResizeObserver(([e]) => { const x = Math.round(e.contentRect.width); if (x > 0) setW(x); });
    ro.observe(el); return () => ro.disconnect();
  }, [ref]);
  return w;
}

function niceTicks(min: number, max: number, count = 4): number[] {
  if (min === max) { max = min + 1; }
  const span = max - min;
  const step0 = span / count;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0) ?? step0;
  const start = Math.floor(min / step) * step;
  const out: number[] = [];
  for (let v = start, i = 0; i < 20; v += step, i++) { out.push(Math.round(v * 1e6) / 1e6); if (v >= max - 1e-9) break; }
  return out;
}

function useTip() {
  const ref = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ x: number; y: number; content: ReactNode } | null>(null);
  return { ref, tip, setTip };
}

function Tip({ tip }: { tip: { x: number; y: number; content: ReactNode } | null }) {
  if (!tip) return null;
  return <div className="chart-tip" style={{ left: Math.max(4, tip.x), top: tip.y, transform: 'translate(-50%, -110%)' }}>{tip.content}</div>;
}

export interface LineSeries { name: string; color: string; values: number[] }

export function LineChart({ labels, series, format, height = 200, area = true }: { labels: string[]; series: LineSeries[]; format: (v: number) => string; height?: number; area?: boolean }) {
  const { ref, tip, setTip } = useTip();
  const W = useWidth(ref);
  const [hover, setHover] = useState<number | null>(null);
  const pad = { l: 8, r: 64, t: 12, b: 24 };
  const all = series.flatMap((s) => s.values);
  const ticks = useMemo(() => niceTicks(Math.min(0, ...all), Math.max(...all, 1)), [all.join()]);
  const lo = ticks[0], hi = ticks[ticks.length - 1];
  const n = labels.length;
  const x = (i: number) => pad.l + (n <= 1 ? (W - pad.l - pad.r) / 2 : (i / (n - 1)) * (W - pad.l - pad.r));
  const y = (v: number) => pad.t + (1 - (v - lo) / (hi - lo)) * (height - pad.t - pad.b);
  // Keep ~56px between month labels so they never collide (first and last are anchored to the edges).
  const labelStep = Math.max(1, Math.ceil(56 / ((W - pad.l - pad.r) / Math.max(1, n - 1))));
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const i = Math.max(0, Math.min(n - 1, Math.round(((px - pad.l) / (W - pad.l - pad.r)) * (n - 1))));
    setHover(i);
    setTip({ x: (x(i) / W) * r.width, y: (y(Math.max(...series.map((s) => s.values[i]))) / height) * r.height, content: <><b>{labels[i]}</b>{series.map((s) => <div key={s.name}><i style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: s.color, marginRight: 6 }} />{series.length > 1 ? `${s.name}: ` : ''}<span className="num">{format(s.values[i])}</span></div>)}</> });
  };
  if (!n) return null;
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      {series.length > 1 && <div className="legend">{series.map((s) => <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>)}</div>}
      <svg className="chart" viewBox={`0 0 ${W} ${height}`} role="img" aria-label={series.map((s) => s.name).join(', ')} onPointerMove={onMove} onPointerLeave={() => { setHover(null); setTip(null); }}>
        {ticks.map((t) => <g key={t}><line className="gridline" x1={pad.l} x2={W - pad.r + 6} y1={y(t)} y2={y(t)} /><text x={W - 4} y={y(t) + 4} textAnchor="end">{format(t)}</text></g>)}
        {lo < 0 && <line x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} stroke="var(--text-3)" strokeWidth={1} />}
        {series.map((s) => {
          const d = s.values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
          return <g key={s.name}>
            {area && series.length === 1 && n > 1 && <path d={`${d}L${x(n - 1)},${y(Math.max(lo, 0))}L${x(0)},${y(Math.max(lo, 0))}Z`} fill={s.color} opacity={0.1} />}
            <path d={d} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {n === 1 && <circle cx={x(0)} cy={y(s.values[0])} r={4} fill={s.color} />}
          </g>;
        })}
        {hover != null && <><line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={height - pad.b} stroke="var(--text-3)" strokeDasharray="3 3" />
          {series.map((s) => <circle key={s.name} cx={x(hover)} cy={y(s.values[hover])} r={4.5} fill={s.color} stroke="var(--surface)" strokeWidth={2} />)}</>}
        {labels.map((l, i) => (i === n - 1 || (i % labelStep === 0 && n - 1 - i >= labelStep)) && <text key={i} x={x(i)} y={height - 6} textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}>{l}</text>)}
      </svg>
      <Tip tip={tip} />
      <DataTable labels={labels} series={series} format={format} />
    </div>
  );
}

export function GroupedBars({ labels, series, format, height = 200 }: { labels: string[]; series: LineSeries[]; format: (v: number) => string; height?: number }) {
  const { ref, tip, setTip } = useTip();
  const W = useWidth(ref);
  const pad = { l: 8, r: 64, t: 12, b: 24 };
  const all = series.flatMap((s) => s.values);
  const ticks = niceTicks(Math.min(0, ...all), Math.max(...all, 1));
  const lo = ticks[0], hi = ticks[ticks.length - 1];
  const n = labels.length;
  const band = (W - pad.l - pad.r) / Math.max(1, n);
  const bw = Math.min(22, (band * 0.7) / series.length);
  const y = (v: number) => pad.t + (1 - (v - lo) / (hi - lo)) * (height - pad.t - pad.b);
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <div className="legend">{series.map((s) => <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>)}</div>
      <svg className="chart" viewBox={`0 0 ${W} ${height}`} role="img" aria-label={series.map((s) => s.name).join(' y ')} onPointerLeave={() => setTip(null)}>
        {ticks.map((t) => <g key={t}><line className="gridline" x1={pad.l} x2={W - pad.r + 6} y1={y(t)} y2={y(t)} /><text x={W - 4} y={y(t) + 4} textAnchor="end">{format(t)}</text></g>)}
        {labels.map((l, i) => {
          const cx = pad.l + band * i + band / 2;
          const group = series.length * bw + (series.length - 1) * 2;
          return <g key={l} onPointerMove={(e) => { const r = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect(); setTip({ x: (cx / W) * r.width, y: (y(Math.max(...series.map((s) => s.values[i]))) / height) * r.height, content: <><b>{l}</b>{series.map((s) => <div key={s.name}>{s.name}: <span className="num">{format(s.values[i])}</span></div>)}</> }); }}>
            <rect x={cx - band / 2} y={pad.t} width={band} height={height - pad.t - pad.b} fill="transparent" />
            {series.map((s, k) => {
              const v = s.values[i];
              const x0 = cx - group / 2 + k * (bw + 2);
              const top = y(Math.max(0, v)), bottom = y(Math.min(0, v));
              const h = Math.max(1, bottom - top);
              const r = Math.min(4, bw / 2, h);
              // Rounded data-end, square baseline.
              const d = v >= 0
                ? `M${x0},${bottom}V${top + r}Q${x0},${top} ${x0 + r},${top}H${x0 + bw - r}Q${x0 + bw},${top} ${x0 + bw},${top + r}V${bottom}Z`
                : `M${x0},${top}V${bottom - r}Q${x0},${bottom} ${x0 + r},${bottom}H${x0 + bw - r}Q${x0 + bw},${bottom} ${x0 + bw},${bottom - r}V${top}Z`;
              return <path key={s.name} d={d} fill={s.color} />;
            })}
            {i % Math.max(1, Math.ceil(50 / band)) === 0 && <text x={cx} y={height - 6} textAnchor="middle">{l}</text>}
          </g>;
        })}
      </svg>
      <Tip tip={tip} />
      <DataTable labels={labels} series={series} format={format} />
    </div>
  );
}

/** Ranked horizontal bars (magnitude → one hue), direct-labelled. */
export function HBars({ items, format, color = 'var(--series-2)', max }: { items: Array<{ label: string; value: number; sub?: string }>; format: (v: number) => string; color?: string; max?: number }) {
  const m = max ?? Math.max(...items.map((i) => i.value), 1);
  return (
    <div className="col" style={{ gap: 10 }}>
      {items.map((it) => (
        <div key={it.label} title={`${it.label}: ${format(it.value)}`}>
          <div className="row between small"><span className="ellipsis">{it.label}</span><span className="num">{format(it.value)}{it.sub && <span className="faint"> · {it.sub}</span>}</span></div>
          <div className="bar" style={{ height: 8, marginTop: 4 }}><i style={{ width: `${(it.value / m) * 100}%`, background: color }} /></div>
        </div>
      ))}
    </div>
  );
}

/** Score ring 0–100 for the health index; null renders an incomplete state. */
export function ScoreRing({ value, size = 120 }: { value: number | null; size?: number }) {
  const r = size / 2 - 8, c = 2 * Math.PI * r;
  const color = value == null ? 'var(--text-3)' : value >= 70 ? 'var(--pos)' : value >= 45 ? 'var(--warn)' : 'var(--neg)';
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={value == null ? 'Evaluación incompleta' : `Puntuación ${value} de 100`}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--grid)" strokeWidth={8} />
      {value != null && <circle className="ring" style={{ transformOrigin: 'center' }} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={8} strokeLinecap="round" strokeDasharray={`${(value / 100) * c} ${c}`} />}
      <text x="50%" y="50%" textAnchor="middle" dominantBaseline="central" style={{ fontSize: size / 4, fontWeight: 700, fill: 'var(--text)' }}>{value ?? '—'}</text>
    </svg>
  );
}

export function DataTable({ labels, series, format }: { labels: string[]; series: LineSeries[]; format: (v: number) => string }) {
  return (
    <details className="faint" style={{ marginTop: 6 }}>
      <summary style={{ cursor: 'pointer' }}>Ver datos</summary>
      <div className="table-wrap"><table className="t"><thead><tr><th></th>{series.map((s) => <th key={s.name} className="num">{s.name}</th>)}</tr></thead>
        <tbody>{labels.map((l, i) => <tr key={l + i}><td>{l}</td>{series.map((s) => <td key={s.name} className="num">{format(s.values[i])}</td>)}</tr>)}</tbody></table></div>
    </details>
  );
}

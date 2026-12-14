/** A small line with a soft fill and a dot on the latest value. Shape only: it carries no numbers, so it stays visible with numbers hidden. */
export default function Sparkline({ values, label, height = 84 }: { values: number[]; label: string; height?: number }) {
  if (values.length < 2) return <div className="spark-empty muted" style={{ height }}>Not enough history yet</div>;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const W = 300;
  const H = 100;
  const pad = 10;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * W, H - pad - ((v - lo) / span) * (H - pad * 2)] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const [lx, ly] = pts[pts.length - 1];
  return (
    <div className="spark" style={{ height }} role="img" aria-label={label}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        <path d={`${line} L${W} ${H} L0 ${H} Z`} className="spark-fill" />
        <path d={line} className="spark-line" vectorEffect="non-scaling-stroke" />
      </svg>
      <span className="spark-dot" style={{ left: `${(lx / W) * 100}%`, top: `${(ly / H) * 100}%` }} />
    </div>
  );
}

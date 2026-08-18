// ---------------------------------------------------------------------------
// Sparkline — tiny SVG trend line for REAL metric history.
//
// Values come from the systemMetrics store history (real IPC samples). With
// fewer than 2 samples it draws a flat baseline instead of a fabricated trend.
// ---------------------------------------------------------------------------

export interface SparklineProps {
  values: number[];
  width?: number;
  height?: number;
  className?: string;
  title?: string;
}

function polylinePoints(values: number[], width: number, height: number): string {
  if (values.length === 0) return '';
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pad = 1.5;
  const usable = height - pad * 2;
  return values
    .map((v, i) => {
      const x = values.length === 1 ? width / 2 : (i / (values.length - 1)) * (width - 2) + 1;
      const y = pad + usable - ((v - min) / span) * usable;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

export function Sparkline({ values, width = 44, height = 16, className, title }: SparklineProps): React.JSX.Element {
  const points = polylinePoints(values, width, height);
  const flatY = height / 2;
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className={className}
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
    >
      {title ? <title>{title}</title> : null}
      {points ? (
        <polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      ) : (
        <line x1="1" y1={flatY} x2={width - 1} y2={flatY} stroke="currentColor" strokeWidth="1" strokeDasharray="2 2" opacity="0.35" />
      )}
    </svg>
  );
}

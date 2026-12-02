import { forwardRef } from "react";

export interface Theme {
  bg: string; fg: string; grid: string; axis: string; muted: string;
  data: string; fit: string; drag: string; band: string; vx: string; vy: string;
  legendBg: string;
}

export const THEMES: Record<"dark" | "paper", Theme> = {
  dark: {
    bg: "#141820", fg: "#e8ebf0", grid: "#252b37", axis: "#4a5263", muted: "#8b95a7",
    data: "#7cc4ff", fit: "#ff7b8a", drag: "#ffc061", band: "#ff7b8a", vx: "#5fd3b8",
    vy: "#7cc4ff", legendBg: "rgba(20,24,32,0.85)",
  },
  paper: {
    bg: "#ffffff", fg: "#1a1a1a", grid: "#e6e6e6", axis: "#8a8a8a", muted: "#6b6b6b",
    data: "#1f4e9c", fit: "#d1495b", drag: "#e09f3e", band: "#d1495b", vx: "#2a9d8f",
    vy: "#1f4e9c", legendBg: "rgba(255,255,255,0.9)",
  },
};

type Shape = "circle" | "square" | "triangle" | "star";

export type Series =
  | { kind: "line"; x: number[]; y: number[]; color: string; width?: number; dash?: string; label?: string }
  | {
      kind: "points"; x: number[]; y: number[]; color: string; shape?: Shape; size?: number;
      xerr?: number[] | number; yerr?: number[] | number; label?: string;
    }
  | { kind: "band"; x: number[]; lo: number[]; hi: number[]; color: string; opacity?: number; label?: string }
  | { kind: "hline"; y: number; color: string; dash?: string; label?: string }
  | { kind: "hspan"; y0: number; y1: number; color: string; opacity?: number; label?: string };

interface Props {
  title?: string;
  xLabel: string;
  yLabel: string;
  series: Series[];
  theme: Theme;
  width?: number;
  height?: number;
  equal?: boolean;
  yDomain?: [number, number];
  legend?: "tr" | "tl" | "br" | "bl" | "none";
}

const FONT = "Inter, Helvetica, Arial, sans-serif";

function niceStep(range: number, target: number) {
  const raw = range / Math.max(1, target);
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  return (m < 1.5 ? 1 : m < 3 ? 2 : m < 7 ? 5 : 10) * p;
}

function ticks(lo: number, hi: number, target: number) {
  const step = niceStep(hi - lo, target);
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) {
    out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  }
  return { out, step };
}

const fmt = (v: number, step: number) => {
  const d = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  return v.toFixed(Math.min(d, 6)).replace("-", "−");
};

function extent(series: Series[]) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  const ex = (v: number) => { if (Number.isFinite(v)) { x0 = Math.min(x0, v); x1 = Math.max(x1, v); } };
  const ey = (v: number) => { if (Number.isFinite(v)) { y0 = Math.min(y0, v); y1 = Math.max(y1, v); } };
  const errAt = (e: number[] | number | undefined, i: number) => (e === undefined ? 0 : typeof e === "number" ? e : e[i] ?? 0);
  for (const s of series) {
    if (s.kind === "line") { s.x.forEach(ex); s.y.forEach(ey); }
    if (s.kind === "points") {
      s.x.forEach((v, i) => { ex(v - errAt(s.xerr, i)); ex(v + errAt(s.xerr, i)); });
      s.y.forEach((v, i) => { ey(v - errAt(s.yerr, i)); ey(v + errAt(s.yerr, i)); });
    }
    if (s.kind === "band") { s.x.forEach(ex); s.lo.forEach(ey); s.hi.forEach(ey); }
    if (s.kind === "hline") ey(s.y);
  }
  return { x0, x1, y0, y1 };
}

function marker(shape: Shape, x: number, y: number, r: number, color: string, stroke: string) {
  switch (shape) {
    case "square":
      return <rect x={x - r} y={y - r} width={2 * r} height={2 * r} fill={color} stroke={stroke} strokeWidth={0.6} />;
    case "triangle":
      return <polygon points={`${x},${y - r * 1.3} ${x - r * 1.15},${y + r * 0.8} ${x + r * 1.15},${y + r * 0.8}`} fill={color} />;
    case "star": {
      const pts = Array.from({ length: 10 }, (_, i) => {
        const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.45 : r * 1.2;
        return `${x + rr * Math.cos(a)},${y + rr * Math.sin(a)}`;
      }).join(" ");
      return <polygon points={pts} fill={color} />;
    }
    default:
      return <circle cx={x} cy={y} r={r} fill={color} stroke={stroke} strokeWidth={0.6} />;
  }
}

export const Plot = forwardRef<SVGSVGElement, Props>(function Plot(
  { title, xLabel, yLabel, series, theme: c, width = 480, height = 340, equal, yDomain, legend = "tr" },
  ref,
) {
  const m = { l: 58, r: 14, t: title ? 30 : 12, b: 44 };
  const pw = width - m.l - m.r, ph = height - m.t - m.b;
  let { x0, x1, y0, y1 } = extent(series);
  if (!Number.isFinite(x0)) { x0 = 0; x1 = 1; }
  if (!Number.isFinite(y0)) { y0 = 0; y1 = 1; }
  if (yDomain) [y0, y1] = yDomain;
  if (x1 - x0 < 1e-12) { x0 -= 0.5; x1 += 0.5; }
  if (y1 - y0 < 1e-12) { y0 -= 0.5; y1 += 0.5; }
  const px = (x1 - x0) * 0.06, py = (y1 - y0) * 0.08;
  x0 -= px; x1 += px;
  if (!yDomain) { y0 -= py; y1 += py; }
  if (equal) {
    const ux = (x1 - x0) / pw, uy = (y1 - y0) / ph;
    if (ux > uy) { const c2 = (y0 + y1) / 2, h = (ux * ph) / 2; y0 = c2 - h; y1 = c2 + h; }
    else { const c2 = (x0 + x1) / 2, w = (uy * pw) / 2; x0 = c2 - w; x1 = c2 + w; }
  }
  const sx = (v: number) => m.l + ((v - x0) / (x1 - x0)) * pw;
  const sy = (v: number) => m.t + ph - ((v - y0) / (y1 - y0)) * ph;
  const xt = ticks(x0, x1, Math.max(3, Math.round(pw / 80)));
  const yt = ticks(y0, y1, Math.max(3, Math.round(ph / 50)));
  const clip = `clip-${Math.random().toString(36).slice(2, 9)}`;
  const path = (xs: number[], ys: number[]) => {
    let d = "", pen = false;
    xs.forEach((x, i) => {
      const ok = Number.isFinite(x) && Number.isFinite(ys[i]);
      if (!ok) { pen = false; return; }
      d += `${pen ? "L" : "M"}${sx(x).toFixed(2)},${sy(ys[i]).toFixed(2)}`;
      pen = true;
    });
    return d;
  };
  const errAt = (e: number[] | number | undefined, i: number) => (e === undefined ? 0 : typeof e === "number" ? e : e[i] ?? 0);
  const labelled = series.filter((s) => s.label);
  const lw = 170, lh = 8 + labelled.length * 16;
  const lx = legend.includes("l") ? m.l + 8 : m.l + pw - lw - 8;
  const ly = legend.includes("t") ? m.t + 8 : m.t + ph - lh - 8;

  return (
    <svg ref={ref} xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${width} ${height}`}
      width="100%" style={{ display: "block" }} fontFamily={FONT} role="img" aria-label={title}>
      <rect width={width} height={height} fill={c.bg} />
      <defs>
        <clipPath id={clip}><rect x={m.l} y={m.t} width={pw} height={ph} /></clipPath>
      </defs>
      {title && <text x={m.l} y={18} fill={c.fg} fontSize={13} fontWeight={600}>{title}</text>}
      {xt.out.map((v) => (
        <g key={`x${v}`}>
          <line x1={sx(v)} x2={sx(v)} y1={m.t} y2={m.t + ph} stroke={c.grid} />
          <text x={sx(v)} y={m.t + ph + 16} fill={c.muted} fontSize={10.5} textAnchor="middle">{fmt(v, xt.step)}</text>
        </g>
      ))}
      {yt.out.map((v) => (
        <g key={`y${v}`}>
          <line x1={m.l} x2={m.l + pw} y1={sy(v)} y2={sy(v)} stroke={c.grid} />
          <text x={m.l - 6} y={sy(v) + 3.5} fill={c.muted} fontSize={10.5} textAnchor="end">{fmt(v, yt.step)}</text>
        </g>
      ))}
      <rect x={m.l} y={m.t} width={pw} height={ph} fill="none" stroke={c.axis} />
      <text x={m.l + pw / 2} y={height - 8} fill={c.fg} fontSize={12} textAnchor="middle">{xLabel}</text>
      <text transform={`translate(14 ${m.t + ph / 2}) rotate(-90)`} fill={c.fg} fontSize={12} textAnchor="middle">{yLabel}</text>
      <g clipPath={`url(#${clip})`}>
        {series.map((s, i) => {
          switch (s.kind) {
            case "hspan":
              return <rect key={i} x={m.l} width={pw} y={sy(Math.max(s.y0, s.y1))} height={Math.abs(sy(s.y0) - sy(s.y1))} fill={s.color} opacity={s.opacity ?? 0.15} />;
            case "band": {
              const top = s.x.map((x, j) => `${sx(x)},${sy(s.hi[j])}`);
              const bot = s.x.map((x, j) => `${sx(x)},${sy(s.lo[j])}`).reverse();
              return <polygon key={i} points={[...top, ...bot].join(" ")} fill={s.color} opacity={s.opacity ?? 0.18} />;
            }
            case "hline":
              return <line key={i} x1={m.l} x2={m.l + pw} y1={sy(s.y)} y2={sy(s.y)} stroke={s.color} strokeDasharray={s.dash} />;
            case "line":
              return <path key={i} d={path(s.x, s.y)} fill="none" stroke={s.color} strokeWidth={s.width ?? 1.8} strokeDasharray={s.dash} strokeLinejoin="round" />;
            case "points":
              return (
                <g key={i}>
                  {s.x.map((x, j) => {
                    const y = s.y[j];
                    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
                    const ex = errAt(s.xerr, j), ey = errAt(s.yerr, j);
                    return (
                      <g key={j}>
                        {ey > 0 && <><line x1={sx(x)} x2={sx(x)} y1={sy(y - ey)} y2={sy(y + ey)} stroke={s.color} /><line x1={sx(x) - 3} x2={sx(x) + 3} y1={sy(y - ey)} y2={sy(y - ey)} stroke={s.color} /><line x1={sx(x) - 3} x2={sx(x) + 3} y1={sy(y + ey)} y2={sy(y + ey)} stroke={s.color} /></>}
                        {ex > 0 && <line x1={sx(x - ex)} x2={sx(x + ex)} y1={sy(y)} y2={sy(y)} stroke={s.color} />}
                        {marker(s.shape ?? "circle", sx(x), sy(y), s.size ?? 3.6, s.color, c.bg)}
                      </g>
                    );
                  })}
                </g>
              );
          }
        })}
      </g>
      {legend !== "none" && labelled.length > 0 && (
        <g>
          <rect x={lx} y={ly} width={lw} height={lh} rx={4} fill={c.legendBg} stroke={c.grid} />
          {labelled.map((s, i) => {
            const yy = ly + 12 + i * 16;
            const sw = (() => {
              if (s.kind === "line" || s.kind === "hline")
                return <line x1={lx + 8} x2={lx + 30} y1={yy} y2={yy} stroke={s.color} strokeWidth={s.kind === "line" ? s.width ?? 1.8 : 1} strokeDasharray={s.dash} />;
              if (s.kind === "points") return marker(s.shape ?? "circle", lx + 19, yy, 3.6, s.color, c.bg);
              return <rect x={lx + 8} y={yy - 5} width={22} height={10} fill={s.color} opacity={0.3} />;
            })();
            return (
              <g key={i}>
                {sw}
                <text x={lx + 36} y={yy + 3.5} fill={c.fg} fontSize={10.5}>{s.label}</text>
              </g>
            );
          })}
        </g>
      )}
    </svg>
  );
});

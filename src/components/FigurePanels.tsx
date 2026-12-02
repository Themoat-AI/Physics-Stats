import { forwardRef, useImperativeHandle, useMemo, useRef } from "react";
import { Plot, THEMES, type Series } from "./Plot";
import { band, curve, curveEnd, UNITS, velocity, type Analysis, type LengthUnit } from "../lib/physics";

const linspace = (a: number, b: number, n: number) =>
  Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));

export interface FigureHandle {
  svgs: () => SVGSVGElement[];
}

interface Props {
  a: Analysis;
  unit: LengthUnit;
  theme: "dark" | "paper";
  /** one column (sidebar) or a 2×2 grid */
  columns?: 1 | 2;
  /** replaces the default grid classes (used by the standalone report) */
  className?: string;
}

/** The four standard panels: trajectory, height–time, velocity, residuals. */
export const FigurePanels = forwardRef<FigureHandle, Props>(function FigurePanels(
  { a, unit, theme, columns = 2, className },
  ref,
) {
  const c = THEMES[theme];
  const refs = [useRef<SVGSVGElement>(null), useRef<SVGSVGElement>(null),
    useRef<SVGSVGElement>(null), useRef<SVGSVGElement>(null)];
  useImperativeHandle(ref, () => ({ svgs: () => refs.map((r) => r.current!).filter(Boolean) }));

  const data = useMemo(() => {
    const f = a.unit === "m" && unit !== "px" ? 1 / UNITS[unit] : 1;
    const u = a.unit === "m" && unit !== "px" ? unit : "px";
    const S = (arr: number[]) => arr.map((v) => v * f);
    const tEnd = curveEnd(a);
    const tLast = a.t[a.t.length - 1];
    const tFull = linspace(a.t0, tEnd, 300);
    const tData = linspace(a.t0, tLast, 80);
    const full = tFull.map((t) => curve(a, t));
    const dat = tData.map((t) => curve(a, t));
    const sp = a.sigmaPos * f;

    const traj: Series[] = [
      { kind: "line", x: S(full.map((p) => p.x)), y: S(full.map((p) => p.y)), color: c.fit, width: 1.3, dash: "6 4", label: "fit, extrapolated" },
      { kind: "line", x: S(dat.map((p) => p.x)), y: S(dat.map((p) => p.y)), color: c.fit, width: 2.4, label: "fit" },
    ];
    if (a.drag) traj.push({ kind: "line", x: S(a.drag.x), y: S(a.drag.y), color: c.drag, width: 2, dash: "2 4", label: "with air drag" });
    traj.push({ kind: "points", x: S(a.x), y: S(a.y), xerr: sp, yerr: sp, color: c.data, label: "measured" });
    traj.push({ kind: "points", x: [0], y: [0], color: c.fg, shape: "triangle", size: 4.5, label: "origin" });
    const apo = a.results.find((q) => q.id === "tApogee");
    if (apo && Number.isFinite(apo.value)) {
      const p = curve(a, apo.value);
      traj.push({ kind: "points", x: [p.x * f], y: [p.y * f], color: c.fit, shape: "star", size: 6, label: "max height" });
    }

    const height: Series[] = [];
    if (a.samples) {
      const b = band(a, tFull);
      height.push({ kind: "band", x: tFull, lo: S(b.lo), hi: S(b.hi), color: c.band, opacity: 0.18, label: "95 % band" });
    }
    height.push({ kind: "line", x: tFull, y: S(full.map((p) => p.y)), color: c.fit, width: 1.3, dash: "6 4" });
    height.push({ kind: "line", x: tData, y: S(dat.map((p) => p.y)), color: c.fit, width: 2.4, label: "fit" });
    if (a.drag) height.push({ kind: "line", x: a.drag.t, y: S(a.drag.y), color: c.drag, width: 2, dash: "2 4", label: "with drag" });
    height.push({ kind: "points", x: a.t, y: S(a.y), yerr: sp, color: c.data, label: "measured" });

    const pad = Math.max((tLast - a.t[0]) * 0.1, 1e-3);
    const tv = linspace(a.t0 - pad, tLast + pad, 40);
    const vel: Series[] = [
      { kind: "hline", y: 0, color: c.axis },
      { kind: "line", x: tv, y: tv.map((t) => velocity(a, t).vx * f), color: c.vx, label: "vₓ fit" },
      { kind: "line", x: tv, y: tv.map((t) => velocity(a, t).vy * f), color: c.vy, label: "v_y fit" },
      { kind: "points", x: a.tMid, y: S(a.vxFd), yerr: S(a.sigmaVFd), color: c.vx, shape: "square", label: "vₓ frame-to-frame" },
      { kind: "points", x: a.tMid, y: S(a.vyFd), yerr: S(a.sigmaVFd), color: c.vy, label: "v_y frame-to-frame" },
    ];

    const k = a.pxPerUnit;
    const rx = a.t.map((t, i) => (a.x[i] - curve(a, t).x) * k);
    const ry = a.t.map((t, i) => (a.y[i] - curve(a, t).y) * k);
    const s0 = a.sigmaPx, se = a.sigmaEffPx;
    const lim = Math.max(3 * s0, 1.5 * se, ...rx.map(Math.abs), ...ry.map(Math.abs)) * 1.15;
    const res: Series[] = [
      { kind: "hspan", y0: -s0, y1: s0, color: c.muted, opacity: 0.18, label: `±${s0} px stated precision` },
      { kind: "hline", y: 0, color: c.axis },
    ];
    if (se > s0 * 1.01) {
      res.push({ kind: "hline", y: se, color: c.muted, dash: "4 3", label: `±${se.toFixed(1)} px scatter used` });
      res.push({ kind: "hline", y: -se, color: c.muted, dash: "4 3" });
    }
    res.push({ kind: "points", x: a.t, y: rx, color: c.vx, shape: "square", label: "x residual" });
    res.push({ kind: "points", x: a.t, y: ry, color: c.vy, label: "y residual" });

    return { u, traj, height, vel, res, lim };
  }, [a, unit, c]);

  const w = columns === 1 ? 460 : 520;
  const h = columns === 1 ? 330 : 360;
  return (
    <div className={className ?? (columns === 2 ? "grid grid-cols-1 gap-3 md:grid-cols-2" : "grid grid-cols-1 gap-3")}>
      <Plot ref={refs[0]} theme={c} width={w} height={h} equal title="(a) Trajectory"
        xLabel={`Horizontal position x (${data.u})`} yLabel={`Height y (${data.u})`} series={data.traj} legend="tl" />
      <Plot ref={refs[1]} theme={c} width={w} height={h} title="(b) Height vs time"
        xLabel="Time t (s)" yLabel={`Height y (${data.u})`} series={data.height} />
      <Plot ref={refs[2]} theme={c} width={w} height={h} title="(c) Velocity components"
        xLabel="Time t (s)" yLabel={`Velocity (${data.u}/s)`} series={data.vel} legend="br" />
      <Plot ref={refs[3]} theme={c} width={w} height={h} title="(d) Fit residuals"
        xLabel="Time t (s)" yLabel="Data − fit (px)" series={data.res} yDomain={[-data.lim, data.lim]} />
    </div>
  );
});

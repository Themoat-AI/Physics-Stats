/**
 * Flight-physics engine (TypeScript port of python/physics.py).
 *
 * Coordinates: points are clicked in image pixels (x right, y DOWN). The
 * analysis moves them into a physics frame with the origin at the launch
 * point, x right and y UP, in metres (if calibrated) or pixels.
 *
 * Model: after launch the rocket is a projectile,
 *     x(τ) = x0 + vx τ,   y(τ) = y0 + vy τ − ½ g τ²     (τ = t − t_first)
 * fitted by least squares. g is fixed at 9.80665 m/s² or fitted.
 *
 * Uncertainty: clicks (±σ px) and the calibration are randomly perturbed
 * thousands of times and everything is re-fitted (Monte-Carlo propagation).
 * If the points scatter more than σ (reduced χ² > 1), σ is scaled by √χ²
 * (Birge ratio) so the errors stay honest.
 */

export const G0 = 9.80665;
export const RHO_AIR = 1.225;

export const UNITS = { m: 1, cm: 0.01, mm: 0.001, in: 0.0254, ft: 0.3048 } as const;
export type RealUnit = keyof typeof UNITS;
export type LengthUnit = RealUnit | "px";

export type Point = { frame: number; x: number; y: number };

export interface Calibration {
  p1: [number, number];
  p2: [number, number];
  length: number;
  unit: RealUnit;
  /** set when the scale came from gravity instead of a ruler */
  relOverride?: number;
  source?: "line" | "gravity";
}

export const calLengthPx = (c: Calibration) => Math.hypot(c.p2[0] - c.p1[0], c.p2[1] - c.p1[1]);
export const calMPerPx = (c: Calibration) => (c.length * UNITS[c.unit]) / calLengthPx(c);
/** relative scale error from the two calibration clicks */
export const calRelUncertainty = (c: Calibration, sigmaPx: number) =>
  c.relOverride ?? (Math.SQRT2 * sigmaPx) / calLengthPx(c);

export interface RocketProps {
  massKg?: number | null;
  diameterM?: number | null;
  cd?: number;
}

export type GravityMode = "auto" | "fixed" | "fit";

export interface Settings {
  fps: number;
  sigmaPx: number;
  gravityMode: GravityMode;
  g: number;
  mcSamples: number;
  seed: number;
}

export const defaultSettings = (fps = 30): Settings => ({
  fps,
  sigmaPx: 2,
  gravityMode: "auto",
  g: G0,
  mcSamples: 2000,
  seed: 12345,
});

export type Kind =
  | "length" | "speed" | "accel" | "time" | "angle" | "percent"
  | "energy" | "momentum" | "force" | "count" | "plain";

export interface Quantity {
  id: string;
  label: string;
  group: "Motion" | "Predictions" | "Energy & force";
  value: number;
  sigma: number | null;
  kind: Kind;
  note?: string;
}

export interface Params { x0: number; vx: number; y0: number; vy: number; g: number }
export type Samples = { [K in keyof Params]: Float64Array };

export interface Analysis {
  ok: boolean;
  message: string;
  unit: "m" | "px";
  mode: "fixed" | "fit" | "linear" | "";
  nPoints: number;
  t: number[];
  x: number[];
  y: number[];
  sigmaPos: number;
  tMid: number[];
  vxFd: number[];
  vyFd: number[];
  sigmaVFd: number[];
  t0: number;
  params: Params;
  samples: Samples | null;
  residualRmsPx: number;
  chi2Red: number | null;
  sigmaPx: number;
  sigmaEffPx: number;
  pxPerUnit: number;
  results: Quantity[];
  drag: { t: number[]; x: number[]; y: number[]; k: number } | null;
}

// ---------------------------------------------------------------------
// Seeded random numbers (reproducible results)
// ---------------------------------------------------------------------
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalGen(seed: number) {
  const u = mulberry32(seed);
  let spare: number | null = null;
  return () => {
    if (spare !== null) {
      const s = spare;
      spare = null;
      return s;
    }
    let a = 0;
    while (a === 0) a = u();
    const b = u();
    const r = Math.sqrt(-2 * Math.log(a));
    spare = r * Math.sin(2 * Math.PI * b);
    return r * Math.cos(2 * Math.PI * b);
  };
}

// ---------------------------------------------------------------------
// Least squares: solution matrix  S = (AᵀA)⁻¹ Aᵀ  (p × n), p ≤ 3
// ---------------------------------------------------------------------
function invert(M: number[][]): number[][] {
  const n = M.length;
  const A = M.map((r, i) => [...r, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    [A[c], A[piv]] = [A[piv], A[c]];
    const d = A[c][c];
    if (Math.abs(d) < 1e-300) throw new Error("singular fit (are two points on the same frame?)");
    for (let j = 0; j < 2 * n; j++) A[c][j] /= d;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = A[r][c];
      for (let j = 0; j < 2 * n; j++) A[r][j] -= f * A[c][j];
    }
  }
  return A.map((r) => r.slice(n));
}

function solver(tau: number[], quadratic: boolean): number[][] {
  const cols = (t: number) => (quadratic ? [1, t, -0.5 * t * t] : [1, t]);
  const A = tau.map(cols);
  const p = A[0].length;
  const AtA = Array.from({ length: p }, (_, i) =>
    Array.from({ length: p }, (_, j) => A.reduce((s, r) => s + r[i] * r[j], 0)),
  );
  const inv = invert(AtA);
  return inv.map((row) => A.map((r) => row.reduce((s, v, k) => s + v * r[k], 0)));
}

const std = (a: ArrayLike<number>) => {
  let n = 0, m = 0, m2 = 0;
  for (let i = 0; i < a.length; i++) {
    const v = a[i];
    if (!Number.isFinite(v)) continue;
    n++;
    const d = v - m;
    m += d / n;
    m2 += d * (v - m);
  }
  return n > 10 ? Math.sqrt(m2 / n) : null;
};

export function percentile(sorted: ArrayLike<number>, p: number) {
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

// ---------------------------------------------------------------------
// Main analysis
// ---------------------------------------------------------------------
export function analyze(
  points: Point[],
  origin: Point | null,
  calibration: Calibration | null,
  st: Settings,
  rocket: RocketProps = {},
  output: "m" | "px" = "m",
): Analysis {
  const empty: Analysis = {
    ok: false, message: "", unit: "px", mode: "", nPoints: 0, t: [], x: [], y: [],
    sigmaPos: 0, tMid: [], vxFd: [], vyFd: [], sigmaVFd: [], t0: 0,
    params: { x0: 0, vx: 0, y0: 0, vy: 0, g: 0 }, samples: null, residualRmsPx: 0,
    chi2Red: null, sigmaPx: st.sigmaPx, sigmaEffPx: st.sigmaPx, pxPerUnit: 1,
    results: [], drag: null,
  };
  const pts = [...points].sort((a, b) => a.frame - b.frame);
  if (pts.length < 2) {
    return { ...empty, message: "Click the rocket in at least 2 frames to start the analysis." };
  }
  const n = pts.length;
  const org = origin ?? pts[0];
  const t = pts.map((p) => (p.frame - org.frame) / st.fps);
  const X = pts.map((p) => p.x - org.x);
  const Y = pts.map((p) => -(p.y - org.y));

  const calibrated = calibration !== null;
  const useM = calibrated && output === "m";
  const scale = calibrated ? calMPerPx(calibration!) : 1;
  const relS = calibrated ? calRelUncertainty(calibration!, st.sigmaPx) : 0;
  const outScale = useM ? scale : 1;

  // choose the fit model
  let mode: "fixed" | "fit" | "linear";
  if (st.gravityMode === "auto") {
    mode = calibrated ? (n >= 6 ? "fit" : "fixed") : n >= 4 ? "fit" : "linear";
  } else mode = st.gravityMode;
  if (mode === "fixed" && !calibrated) mode = n >= 4 ? "fit" : "linear";
  if (mode === "fit" && n < 3) mode = calibrated ? "fixed" : "linear";

  const t0 = t[0];
  const tau = t.map((v) => v - t0);
  let Sx: number[][], Sy: number[][];
  try {
    Sx = solver(tau, false);
    Sy = solver(tau, mode === "fit");
  } catch (e) {
    return { ...empty, message: (e as Error).message };
  }
  const gPx = st.g / scale;

  // fit one data set -> x0 vx y0 vy g (pixels)
  const fit = (Xc: number[], Yc: number[], gpx: number) => {
    const dot = (row: number[], v: number[]) => row.reduce((s, r, i) => s + r * v[i], 0);
    const x0 = dot(Sx[0], Xc), vx = dot(Sx[1], Xc);
    let y0: number, vy: number, g: number;
    if (mode === "fixed") {
      const Yg = Yc.map((v, i) => v + 0.5 * gpx * tau[i] * tau[i]);
      y0 = dot(Sy[0], Yg); vy = dot(Sy[1], Yg); g = gpx;
    } else if (mode === "fit") {
      y0 = dot(Sy[0], Yc); vy = dot(Sy[1], Yc); g = dot(Sy[2], Yc);
    } else {
      y0 = dot(Sy[0], Yc); vy = dot(Sy[1], Yc); g = 0;
    }
    return { x0, vx, y0, vy, g };
  };

  // nominal fit & quality
  const nom = fit(X, Y, gPx);
  const resid: number[] = [];
  tau.forEach((tt, i) => {
    resid.push(X[i] - (nom.x0 + nom.vx * tt));
    resid.push(Y[i] - (nom.y0 + nom.vy * tt - 0.5 * nom.g * tt * tt));
  });
  const ss = resid.reduce((s, r) => s + r * r, 0);
  const residualRmsPx = Math.sqrt(ss / resid.length);
  const dof = 2 * n - (2 + (mode === "fit" ? 3 : 2));
  const chi2Red = dof > 0 ? ss / (st.sigmaPx * st.sigmaPx) / dof : null;
  const sigmaEff = chi2Red !== null && chi2Red > 1 ? st.sigmaPx * Math.sqrt(chi2Red) : st.sigmaPx;

  // Monte-Carlo: index 0 = nominal, 1..N = perturbed
  const N = st.mcSamples;
  const rnd = normalGen(st.seed);
  const P = {
    x0: new Float64Array(N + 1), vx: new Float64Array(N + 1),
    y0: new Float64Array(N + 1), vy: new Float64Array(N + 1), g: new Float64Array(N + 1),
  };
  const conv = new Float64Array(N + 1);
  const maxY = new Float64Array(N + 1);
  const disp = new Float64Array(N + 1);
  for (let k = 0; k <= N; k++) {
    const Xk = k === 0 ? X : X.map((v) => v + sigmaEff * rnd());
    const Yk = k === 0 ? Y : Y.map((v) => v + sigmaEff * rnd());
    const sk = k === 0 ? scale : scale * (1 + relS * rnd());
    const r = fit(Xk, Yk, st.g / sk);
    const c = useM ? sk : 1;
    conv[k] = c;
    P.x0[k] = r.x0 * c; P.vx[k] = r.vx * c; P.y0[k] = r.y0 * c; P.vy[k] = r.vy * c; P.g[k] = r.g * c;
    maxY[k] = Math.max(...Yk) * c;
    disp[k] = Math.hypot(Xk[n - 1] - Xk[0], Yk[n - 1] - Yk[0]) * c;
  }

  const x = X.map((v) => v * outScale);
  const y = Y.map((v) => v * outScale);
  const sigmaPos = sigmaEff * outScale;
  const tMid: number[] = [], vxFd: number[] = [], vyFd: number[] = [], sigmaVFd: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const dt = t[i + 1] - t[i];
    if (dt <= 0) continue;
    tMid.push(t[i] + dt / 2);
    vxFd.push((x[i + 1] - x[i]) / dt);
    vyFd.push((y[i + 1] - y[i]) / dt);
    sigmaVFd.push((Math.SQRT2 * sigmaPos) / dt);
  }

  // derived quantities
  const results: Quantity[] = [];
  const add = (
    id: string, label: string, group: Quantity["group"], arr: (k: number) => number,
    kind: Kind, note?: string,
  ) => {
    const vals = new Float64Array(N + 1);
    for (let k = 0; k <= N; k++) vals[k] = arr(k);
    const nomv = vals[0];
    let sig = Number.isFinite(nomv) ? std(vals.subarray(1)) : null;
    if (sig !== null && sig <= 1e-9 * Math.max(Math.abs(nomv), 1e-300)) sig = null;
    results.push({ id, label, group, value: nomv, sigma: sig, kind, note });
  };
  const speed = (k: number) => Math.hypot(P.vx[k], P.vy[k]);
  const span = t[n - 1] - t[0];

  // Launch velocity: the fit extrapolated back to the origin frame (t = 0),
  // when the user marked the launch point.
  if (origin && mode !== "linear" && t0 > 0) {
    const vyL = (k: number) => P.vy[k] + P.g[k] * t0;
    add("launchSpeed", "Launch speed", "Motion",
      (k) => Math.hypot(P.vx[k], vyL(k)), "speed", "fit extrapolated back to the origin frame");
    add("launchAngle", "Launch angle (from horizontal)", "Motion",
      (k) => (Math.atan2(vyL(k), P.vx[k]) * 180) / Math.PI, "angle");
  }

  add("speed", "Speed at first point", "Motion", speed, "speed");
  add("vx", "Horizontal velocity", "Motion", (k) => P.vx[k], "speed");
  add("vy", "Vertical velocity", "Motion", (k) => P.vy[k], "speed");
  add("angle", "Flight angle (from horizontal)", "Motion",
    (k) => (Math.atan2(P.vy[k], P.vx[k]) * 180) / Math.PI, "angle");
  add("tilt", "Tilt from vertical", "Motion",
    (k) => (Math.atan2(Math.abs(P.vx[k]), P.vy[k]) * 180) / Math.PI, "angle");
  if (mode === "fit") {
    add("g", "Measured gravity g", "Motion", (k) => P.g[k], "accel", "fitted from the curve of the path");
    if (useM) add("gErr", "g error vs 9.81", "Motion", (k) => ((P.g[k] - st.g) / st.g) * 100, "percent");
  }
  add("maxSeen", "Max height seen", "Motion", (k) => maxY[k], "length");
  add("span", "Time span tracked", "Motion", () => span, "time");
  if (span > 0) add("avgSpeed", "Average speed (first → last)", "Motion", (k) => disp[k] / span, "speed");

  let apogee: ((k: number) => number) | null = null;
  if (mode !== "linear") {
    apogee = (k) => P.y0[k] + (P.vy[k] > 0 ? (P.vy[k] ** 2) / (2 * P.g[k]) : 0);
    const tauLand = (k: number) => {
      const d = P.vy[k] ** 2 + 2 * P.g[k] * P.y0[k];
      return d > 0 ? (P.vy[k] + Math.sqrt(d)) / P.g[k] : NaN;
    };
    add("apogee", "Predicted max height (no drag)", "Predictions", apogee, "length", "y₀ + v_y²/2g");
    add("tApogee", "Time to max height", "Predictions",
      (k) => t0 + (P.vy[k] > 0 ? P.vy[k] / P.g[k] : 0), "time", "from origin frame");
    add("tLand", "Predicted landing time (no drag)", "Predictions",
      (k) => t0 + tauLand(k), "time", "back to origin height");
    add("range", "Predicted range (no drag)", "Predictions", (k) => P.x0[k] + P.vx[k] * tauLand(k), "length");
  }

  const m = rocket.massKg;
  if (useM && m) {
    add("momentum", "Momentum p = m v", "Energy & force", (k) => m * speed(k), "momentum");
    add("ke", "Kinetic energy ½mv²", "Energy & force", (k) => 0.5 * m * speed(k) ** 2, "energy");
    if (apogee) {
      const ap = apogee;
      add("pe", "Potential energy at max height mgh", "Energy & force", (k) => m * P.g[k] * ap(k), "energy");
    }
    if (origin && t0 > 0) {
      add("force", "Avg launch force (lower bound)", "Energy & force",
        (k) => (m * speed(k)) / t0, "force", `push lasted ≤ ${(t0 * 1000).toFixed(0)} ms`);
    }
  }

  let drag: Analysis["drag"] = null;
  const d = rocket.diameterM;
  if (useM && m && d && mode !== "linear") {
    const cd = rocket.cd ?? 0.75;
    const kk = (RHO_AIR * cd * Math.PI * (d / 2) ** 2) / (2 * m);
    const nsim = Math.min(400, N);
    const sims = Array.from({ length: nsim + 1 }, (_, k) =>
      simulateDrag(P.x0[k], P.y0[k], P.vx[k], P.vy[k], P.g[k], kk, k === 0),
    );
    // only the first nsim samples are simulated; the rest are NaN and ignored
    const take = (f: (s: DragResult) => number) => (k: number) => (k <= nsim ? f(sims[k]) : NaN);
    add("apogeeDrag", "Predicted max height (with drag)", "Predictions", take((s) => s.apogee), "length",
      `Cd = ${cd}, d = ${(d * 1000).toFixed(0)} mm`);
    add("rangeDrag", "Predicted range (with drag)", "Predictions", take((s) => s.range), "length");
    add("tLandDrag", "Predicted landing time (with drag)", "Predictions", take((s) => t0 + s.tLand), "time");
    add("vTerm", "Terminal velocity", "Predictions", () => Math.sqrt(st.g / kk), "speed", "√(g/k)");
    const p0 = sims[0].path!;
    drag = { t: p0.t.map((v) => v + t0), x: p0.x, y: p0.y, k: kk };
  }

  return {
    ok: true,
    message: {
      fixed: "Fit: straight line in x, parabola in y with g = 9.81 m/s².",
      fit: "Fit: straight line in x, parabola in y with g measured from the data.",
      linear: "Fit: constant velocity (calibrate or add points to include gravity).",
    }[mode],
    unit: useM ? "m" : "px",
    mode,
    nPoints: n,
    t, x, y, sigmaPos, tMid, vxFd, vyFd, sigmaVFd, t0,
    params: { x0: P.x0[0], vx: P.vx[0], y0: P.y0[0], vy: P.vy[0], g: P.g[0] },
    samples: {
      x0: P.x0.slice(1), vx: P.vx.slice(1), y0: P.y0.slice(1), vy: P.vy.slice(1), g: P.g.slice(1),
    },
    residualRmsPx,
    chi2Red,
    sigmaPx: st.sigmaPx,
    sigmaEffPx: sigmaEff,
    pxPerUnit: 1 / outScale,
    results,
    drag,
  };
}

// fitted curve helpers ---------------------------------------------------
export function curve(a: Analysis, t: number) {
  const p = a.params, tau = t - a.t0;
  return { x: p.x0 + p.vx * tau, y: p.y0 + p.vy * tau - 0.5 * p.g * tau * tau };
}
export function velocity(a: Analysis, t: number) {
  return { vx: a.params.vx, vy: a.params.vy - a.params.g * (t - a.t0) };
}
/** 95 % band of the fitted height at each time */
export function band(a: Analysis, ts: number[], level = 0.95) {
  const s = a.samples!;
  const lo: number[] = [], hi: number[] = [];
  const buf = new Float64Array(s.y0.length);
  for (const t of ts) {
    const tau = t - a.t0;
    for (let k = 0; k < buf.length; k++) buf[k] = s.y0[k] + s.vy[k] * tau - 0.5 * s.g[k] * tau * tau;
    buf.sort();
    lo.push(percentile(buf, (1 - level) / 2));
    hi.push(percentile(buf, 1 - (1 - level) / 2));
  }
  return { lo, hi };
}
/** Last time worth drawing the fitted curve to (predicted landing). */
export function curveEnd(a: Analysis) {
  const tl = a.results.find((q) => q.id === "tLand");
  const tLast = a.t[a.t.length - 1];
  if (tl && Number.isFinite(tl.value) && tl.value > tLast) {
    const span = Math.max(tLast - a.t[0], 1e-3);
    return Math.min(tl.value, tLast + 60 * span);
  }
  return tLast;
}

// ---------------------------------------------------------------------
// Quadratic air drag, RK4
// ---------------------------------------------------------------------
export interface DragResult {
  apogee: number;
  range: number;
  tLand: number;
  path?: { t: number[]; x: number[]; y: number[] };
}

export function simulateDrag(
  x0: number, y0: number, vx0: number, vy0: number, g: number, k: number,
  keepPath = false, steps = 3000,
): DragResult {
  const disc = Math.max(vy0 * vy0 + 2 * g * Math.max(y0, 0), 0);
  const tMax = (1.5 * (vy0 + Math.sqrt(disc))) / g + 0.5;
  const dt = tMax / steps;
  let s = [x0, y0, vx0, vy0];
  const f = (u: number[]) => {
    const v = Math.hypot(u[2], u[3]);
    return [u[2], u[3], -k * v * u[2], -k * v * u[3] - g];
  };
  const axpy = (u: number[], h: number, d: number[]) => u.map((v, i) => v + h * d[i]);
  let apogee = y0, tLand = NaN, range = NaN;
  const path = keepPath ? { t: [0], x: [x0], y: [y0] } : undefined;
  for (let i = 0; i < steps; i++) {
    const k1 = f(s), k2 = f(axpy(s, dt / 2, k1)), k3 = f(axpy(s, dt / 2, k2)), k4 = f(axpy(s, dt, k3));
    const nw = s.map((v, j) => v + (dt / 6) * (k1[j] + 2 * k2[j] + 2 * k3[j] + k4[j]));
    if (nw[1] <= 0 && s[1] > 0 && nw[3] < 0) {
      const frac = s[1] / (s[1] - nw[1]);
      tLand = (i + frac) * dt;
      range = s[0] + frac * (nw[0] - s[0]);
      break;
    }
    s = nw;
    apogee = Math.max(apogee, s[1]);
    if (path) {
      path.t.push((i + 1) * dt); path.x.push(s[0]); path.y.push(s[1]);
    }
  }
  return { apogee, range, tLand, path };
}

// ---------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------
/** Round value & uncertainty like a paper: σ to 2 significant figures. */
export function roundSig(value: number, sigma: number | null): [string, string] {
  if (!Number.isFinite(value)) return ["—", ""];
  if (sigma === null || !Number.isFinite(sigma) || sigma <= 0) {
    return [Number(value.toPrecision(4)).toString(), ""];
  }
  const digits = Math.max(0, -Math.floor(Math.log10(sigma)) + 1);
  return [value.toFixed(digits), sigma.toFixed(digits)];
}

/** Convert a quantity from base units (m or px) into the display unit. */
export function convertQ(q: { value: number; sigma: number | null; kind: Kind }, lu: LengthUnit) {
  const f = lu === "px" ? 1 : 1 / UNITS[lu];
  const lab: Partial<Record<Kind, string>> = { length: lu, speed: `${lu}/s`, accel: `${lu}/s²` };
  if (lab[q.kind]) {
    return { value: q.value * f, sigma: q.sigma === null ? null : q.sigma * f, unit: lab[q.kind]! };
  }
  const other: Partial<Record<Kind, string>> = {
    angle: "°", time: "s", percent: "%", energy: "J", momentum: "kg·m/s", force: "N",
  };
  return { value: q.value, sigma: q.sigma, unit: other[q.kind] ?? "" };
}

export function formatQ(q: Quantity, lu: LengthUnit) {
  const c = convertQ(q, lu);
  const [v, s] = roundSig(c.value, c.sigma);
  return { v, s, unit: c.unit };
}

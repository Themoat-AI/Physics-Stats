/**
 * Session files (compatible with the Python desktop app) and CSV export.
 */
import { UNITS, type Analysis, type Calibration, type LengthUnit, type Point, type RealUnit } from "./physics";

export interface FormState {
  fps: string;
  sigma: string;
  gravity: "auto" | "fixed" | "fit";
  mass: string;
  diameter: string;
  cd: string;
  unit: LengthUnit;
  calLen: string;
  calUnit: RealUnit;
  advance: string;
}

export interface Doc {
  points: Record<number, [number, number]>;
  origin: Point | null;
  calibration: Calibration | null;
  calLine: [[number, number], [number, number]] | null;
}

export function toSession(videoName: string, doc: Doc, form: FormState, frame: number) {
  const c = doc.calibration;
  return {
    app: "Physics Stats",
    version: 2,
    video: videoName,
    points: Object.entries(doc.points)
      .map(([f, [x, y]]) => [Number(f), x, y])
      .sort((a, b) => a[0] - b[0]),
    origin: doc.origin ? [doc.origin.frame, doc.origin.x, doc.origin.y] : null,
    calibration: c
      ? { p1: c.p1, p2: c.p2, length: c.length, unit: c.unit, source: c.source ?? "line", rel_override: c.relOverride ?? null }
      : null,
    settings: {
      fps: form.fps, sigma_px: form.sigma, gravity: form.gravity, mass_g: form.mass,
      diameter_mm: form.diameter, cd: form.cd, unit: form.unit, cal_len: form.calLen, cal_unit: form.calUnit,
    },
    frame,
  };
}

type SessionJson = ReturnType<typeof toSession>;

export function fromSession(json: unknown): { doc: Doc; form: Partial<FormState>; frame: number; video: string } {
  const d = json as SessionJson;
  if (!d || !Array.isArray(d.points)) throw new Error("This is not a Physics Stats / Rocket Tracker session file.");
  const points: Doc["points"] = {};
  for (const [f, x, y] of d.points) points[Number(f)] = [Number(x), Number(y)];
  const c = d.calibration;
  const s = (d.settings ?? {}) as Partial<SessionJson["settings"]>;
  const unit = s.unit && (s.unit === "px" || s.unit in UNITS) ? (s.unit as LengthUnit) : undefined;
  return {
    doc: {
      points,
      origin: d.origin ? { frame: d.origin[0], x: d.origin[1], y: d.origin[2] } : null,
      calibration: c
        ? {
            p1: [c.p1[0], c.p1[1]], p2: [c.p2[0], c.p2[1]], length: Number(c.length), unit: c.unit as RealUnit,
            source: c.source === "gravity" ? "gravity" : "line", relOverride: c.rel_override ?? undefined,
          }
        : null,
      calLine: null,
    },
    form: {
      ...(s.fps ? { fps: String(s.fps) } : {}),
      ...(s.sigma_px ? { sigma: String(s.sigma_px) } : {}),
      ...(s.gravity ? { gravity: s.gravity as FormState["gravity"] } : {}),
      ...(s.mass_g !== undefined ? { mass: String(s.mass_g) } : {}),
      ...(s.diameter_mm !== undefined ? { diameter: String(s.diameter_mm) } : {}),
      ...(s.cd ? { cd: String(s.cd) } : {}),
      ...(s.cal_len !== undefined ? { calLen: String(s.cal_len) } : {}),
      ...(s.cal_unit ? { calUnit: s.cal_unit as RealUnit } : {}),
      ...(unit ? { unit } : {}),
    },
    frame: Number(d.frame ?? 0),
    video: String(d.video ?? ""),
  };
}

export function toCsv(a: Analysis, doc: Doc, unit: LengthUnit, header: string[]) {
  const f = a.unit === "m" && unit !== "px" ? 1 / UNITS[unit] : 1;
  const u = a.unit === "m" && unit !== "px" ? unit : "px";
  const pts = Object.entries(doc.points)
    .map(([fr, [x, y]]) => ({ frame: Number(fr), x, y }))
    .sort((p, q) => p.frame - q.frame);
  const p = a.params;
  const lines = header.map((h) => `# ${h}`);
  lines.push(["frame", "t_s", "x_img_px", "y_img_px", `x_${u}`, `y_${u}`, `fit_x_${u}`, `fit_y_${u}`].join(","));
  pts.forEach((pt, i) => {
    const tau = a.t[i] - a.t0;
    const fx = p.x0 + p.vx * tau, fy = p.y0 + p.vy * tau - 0.5 * p.g * tau * tau;
    lines.push([pt.frame, a.t[i].toFixed(5), pt.x.toFixed(2), pt.y.toFixed(2),
      (a.x[i] * f).toPrecision(6), (a.y[i] * f).toPrecision(6), (fx * f).toPrecision(6), (fy * f).toPrecision(6)].join(","));
  });
  return lines.join("\n") + "\n";
}

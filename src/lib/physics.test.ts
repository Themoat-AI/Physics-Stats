import { describe, expect, it } from "vitest";
import {
  analyze, simulateDrag, roundSig, defaultSettings, calMPerPx, G0,
  type Calibration, type Point,
} from "./physics";

const FPS = 60, M_PER_PX = 0.002, V0 = 15, ANGLE = 70;
const ORIGIN: Point = { frame: 0, x: 500, y: 900 };
const rad = (d: number) => (d * Math.PI) / 180;

function gauss(seed: number) {
  let s = seed >>> 0;
  const u = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) + 0.5) / 4294967296;
  return () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u());
}

function makePoints(n = 12, noise = 0, seed = 0, start = 3, step = 2): Point[] {
  const r = gauss(seed + 1);
  const vx = V0 * Math.cos(rad(ANGLE)), vy = V0 * Math.sin(rad(ANGLE));
  return Array.from({ length: n }, (_, i) => {
    const f = start + i * step, t = f / FPS;
    return {
      frame: f,
      x: ORIGIN.x + (vx * t) / M_PER_PX + noise * r(),
      y: ORIGIN.y - (vy * t - 0.5 * G0 * t * t) / M_PER_PX + noise * r(),
    };
  });
}
const calib = (): Calibration => ({ p1: [100, 100], p2: [100, 350], length: 50, unit: "cm" });
const longCal = (): Calibration => ({ p1: [0, 0], p2: [0, 50000], length: 100, unit: "m" });
const get = (a: ReturnType<typeof analyze>, id: string) => a.results.find((q) => q.id === id)!;

describe("physics", () => {
  it("calibration scale", () => {
    expect(calMPerPx(calib())).toBeCloseTo(M_PER_PX, 12);
  });

  it("recovers an exact projectile (g fixed)", () => {
    const a = analyze(makePoints(), ORIGIN, calib(), { ...defaultSettings(FPS), gravityMode: "fixed" });
    expect(a.ok && a.mode).toBe("fixed");
    const vy0 = V0 * Math.sin(rad(ANGLE)), vx = V0 * Math.cos(rad(ANGLE));
    expect(a.params.vx).toBeCloseTo(vx, 8);
    expect(a.params.vy).toBeCloseTo(vy0 - G0 * a.t0, 8);
    expect(get(a, "apogee").value).toBeCloseTo(vy0 ** 2 / (2 * G0), 8);
    expect(get(a, "tLand").value).toBeCloseTo((2 * vy0) / G0, 8);
    expect(get(a, "range").value).toBeCloseTo((vx * 2 * vy0) / G0, 7);
  });

  it("extrapolates the launch speed and angle back to the origin frame", () => {
    const a = analyze(makePoints(), ORIGIN, calib(), { ...defaultSettings(FPS), gravityMode: "fixed" });
    expect(get(a, "launchSpeed").value).toBeCloseTo(V0, 8);
    expect(get(a, "launchAngle").value).toBeCloseTo(ANGLE, 8);
  });

  it("measures gravity when fitted", () => {
    const a = analyze(makePoints(15, 1), ORIGIN, calib(), { ...defaultSettings(FPS), gravityMode: "fit", sigmaPx: 1 });
    const g = get(a, "g");
    expect(Math.abs(g.value - G0)).toBeLessThan(3 * g.sigma!);
  });

  it("uncertainties are honest (~68 % coverage)", () => {
    let hits = 0;
    const trials = 120;
    for (let s = 0; s < trials; s++) {
      const a = analyze(makePoints(10, 2, s), ORIGIN, longCal(),
        { ...defaultSettings(FPS), gravityMode: "fixed", sigmaPx: 2, mcSamples: 600, seed: s + 99 });
      const q = get(a, "vy");
      const truth = V0 * Math.sin(rad(ANGLE)) - G0 * a.t0;
      if (Math.abs(q.value - truth) < q.sigma!) hits++;
    }
    expect(hits / trials).toBeGreaterThan(0.55);
    expect(hits / trials).toBeLessThan(0.82);
  });

  it("stays honest when the click precision is too optimistic (Birge ratio)", () => {
    let hits = 0;
    const trials = 120;
    for (let s = 0; s < trials; s++) {
      const a = analyze(makePoints(12, 5, s), ORIGIN, longCal(),
        { ...defaultSettings(FPS), gravityMode: "fixed", sigmaPx: 1, mcSamples: 600, seed: s + 7 });
      const q = get(a, "vy");
      const truth = V0 * Math.sin(rad(ANGLE)) - G0 * a.t0;
      if (Math.abs(q.value - truth) < q.sigma!) hits++;
    }
    expect(hits / trials).toBeGreaterThan(0.5);
    expect(hits / trials).toBeLessThan(0.85);
  });

  it("works in pixels without calibration", () => {
    const a = analyze(makePoints(8), ORIGIN, null, defaultSettings(FPS));
    expect(a.unit).toBe("px");
    expect(get(a, "g").value).toBeCloseTo(G0 / M_PER_PX, 4);
  });

  it("drag model matches vacuum when drag is tiny, and lowers apogee otherwise", () => {
    const s = simulateDrag(0, 1e-4, 5, 10, G0, 1e-12);
    expect(s.apogee).toBeCloseTo(100 / (2 * G0), 3);
    expect(s.range).toBeCloseTo((5 * 2 * 10) / G0, 2);
    const a = analyze(makePoints(), ORIGIN, calib(), defaultSettings(FPS), { massKg: 0.05, diameterM: 0.03, cd: 0.75 });
    expect(get(a, "apogeeDrag").value).toBeLessThan(get(a, "apogee").value);
  });

  it("matches the Python implementation on the example video", () => {
    // same clicks as python/example_output (25 cm rocket, IMG_8175.MOV)
    const a = analyze(
      [{ frame: 20, x: 1030, y: 865 }, { frame: 21, x: 920, y: 478 }, { frame: 22, x: 835, y: 88 }],
      { frame: 19, x: 1062, y: 960 },
      { p1: [1038, 845], p2: [1085, 1078], length: 25, unit: "cm" },
      defaultSettings(30), { massKg: 0.03, diameterM: 0.03, cd: 0.75 },
    );
    expect(get(a, "speed").value).toBeCloseTo(12.96, 2);
    expect(get(a, "apogee").value).toBeCloseTo(8.173, 2);
    expect(get(a, "apogeeDrag").value).toBeCloseTo(7.509, 2);
    expect(a.chi2Red!).toBeCloseTo(16.74, 1);
  });

  it("rounds like a paper", () => {
    expect(roundSig(12.3456, 0.0234)).toEqual(["12.346", "0.023"]);
    expect(roundSig(9.81, null)).toEqual(["9.81", ""]);
  });
});

import { snapFps } from "./video";
describe("frame-rate snapping", () => {
  it("picks the nearest standard rate", () => {
    expect(snapFps(60.0)).toBe(60);
    expect(snapFps(59.95)).toBe(59.94);
    expect(snapFps(29.9)).toBe(29.97);
    expect(snapFps(240.4)).toBe(240);
    expect(snapFps(37.3)).toBe(37.3);
  });
});

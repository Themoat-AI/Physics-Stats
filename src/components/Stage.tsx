import { useCallback, useEffect, useRef, useState } from "react";
import { curve, curveEnd, convertQ, velocity, type Analysis, type LengthUnit } from "../lib/physics";
import type { Doc } from "../lib/session";

export type Mode = "track" | "calibrate" | "origin";

export const COLORS = {
  point: "#ffd84d", current: "#ff4d6d", fit: "#3ee0ff", drag: "#ffa94d", cal: "#ff5cf0", origin: "#7dff7a",
};

export interface OverlayInput {
  frame: number;
  fps: number;
  doc: Doc;
  calTmp: [number, number][];
  analysis: Analysis | null;
  unit: LengthUnit;
  showFit: boolean;
}

/** Image pixel of an analysis coordinate (base units, y up). */
export function analysisToImage(a: Analysis, doc: Doc, xb: number, yb: number) {
  const pts = Object.entries(doc.points).map(([f, [x, y]]) => ({ frame: Number(f), x, y }));
  const org = doc.origin ?? pts.sort((p, q) => p.frame - q.frame)[0];
  return [org.x + xb * a.pxPerUnit, org.y - yb * a.pxPerUnit] as const;
}

/**
 * Draw tracking overlay. `T` maps image pixels to canvas pixels, `k` is a
 * size multiplier for line widths and labels.
 */
export function drawOverlay(
  ctx: CanvasRenderingContext2D, T: (x: number, y: number) => [number, number], o: OverlayInput, k = 1,
) {
  const { doc, analysis: a } = o;
  const entries = Object.entries(doc.points)
    .map(([f, [x, y]]) => ({ frame: Number(f), x, y }))
    .sort((p, q) => p.frame - q.frame);
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const font = (px: number) => `600 ${px * k}px Inter, system-ui, sans-serif`;

  // predicted paths
  if (a?.ok && o.showFit && entries.length) {
    const tEnd = curveEnd(a);
    ctx.setLineDash([7 * k, 5 * k]);
    ctx.strokeStyle = COLORS.fit;
    ctx.lineWidth = 2 * k;
    ctx.beginPath();
    for (let i = 0; i <= 200; i++) {
      const t = a.t0 + ((tEnd - a.t0) * i) / 200;
      const p = curve(a, t);
      const [cx, cy] = T(...analysisToImage(a, doc, p.x, p.y));
      if (i === 0) ctx.moveTo(cx, cy); else ctx.lineTo(cx, cy);
    }
    ctx.stroke();
    if (a.drag) {
      ctx.setLineDash([2 * k, 5 * k]);
      ctx.strokeStyle = COLORS.drag;
      ctx.beginPath();
      a.drag.x.forEach((x, i) => {
        if (i % 4) return;
        const [cx, cy] = T(...analysisToImage(a, doc, x, a.drag!.y[i]));
        if (i === 0) ctx.moveTo(cx, cy); else ctx.lineTo(cx, cy);
      });
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  // calibration line
  const calLine = (p1: [number, number], p2: [number, number], label: string) => {
    const [ax, ay] = T(...p1), [bx, by] = T(...p2);
    ctx.strokeStyle = COLORS.cal;
    ctx.lineWidth = 2.5 * k;
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    const ang = Math.atan2(by - ay, bx - ax) + Math.PI / 2;
    for (const [px, py] of [[ax, ay], [bx, by]]) {
      ctx.beginPath();
      ctx.moveTo(px - 9 * k * Math.cos(ang), py - 9 * k * Math.sin(ang));
      ctx.lineTo(px + 9 * k * Math.cos(ang), py + 9 * k * Math.sin(ang));
      ctx.stroke();
    }
    ctx.font = font(13);
    ctx.fillStyle = COLORS.cal;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.fillText(label, (ax + bx) / 2 - 14 * k, (ay + by) / 2);
  };
  const cal = doc.calibration;
  if (cal && cal.source !== "gravity") calLine(cal.p1, cal.p2, `${cal.length} ${cal.unit}`);
  else if (doc.calLine) calLine(doc.calLine[0], doc.calLine[1], "type the length →");
  for (const p of o.calTmp) {
    const [cx, cy] = T(...p);
    ctx.strokeStyle = COLORS.cal; ctx.lineWidth = 2 * k;
    ctx.beginPath(); ctx.arc(cx, cy, 5 * k, 0, 2 * Math.PI); ctx.stroke();
  }

  // origin axes
  if (doc.origin) {
    const [cx, cy] = T(doc.origin.x, doc.origin.y);
    ctx.strokeStyle = ctx.fillStyle = COLORS.origin;
    ctx.lineWidth = 2 * k;
    const arrow = (dx: number, dy: number) => {
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + dx, cy + dy); ctx.stroke();
      const a2 = Math.atan2(dy, dx);
      ctx.beginPath();
      ctx.moveTo(cx + dx, cy + dy);
      ctx.lineTo(cx + dx - 8 * k * Math.cos(a2 - 0.45), cy + dy - 8 * k * Math.sin(a2 - 0.45));
      ctx.lineTo(cx + dx - 8 * k * Math.cos(a2 + 0.45), cy + dy - 8 * k * Math.sin(a2 + 0.45));
      ctx.fill();
    };
    arrow(42 * k, 0);
    arrow(0, -42 * k);
    ctx.font = font(12);
    ctx.textAlign = "left"; ctx.textBaseline = "middle";
    ctx.fillText("x", cx + 48 * k, cy);
    ctx.textAlign = "center"; ctx.textBaseline = "bottom";
    ctx.fillText("y", cx, cy - 48 * k);
    ctx.beginPath(); ctx.arc(cx, cy, 4 * k, 0, 2 * Math.PI); ctx.fill();
  }

  // trail of points
  if (entries.length > 1) {
    ctx.strokeStyle = COLORS.point;
    ctx.globalAlpha = 0.7;
    ctx.lineWidth = 1.2 * k;
    ctx.beginPath();
    entries.forEach((p, i) => {
      const [cx, cy] = T(p.x, p.y);
      if (i === 0) ctx.moveTo(cx, cy); else ctx.lineTo(cx, cy);
    });
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  for (const p of entries) {
    const [cx, cy] = T(p.x, p.y);
    if (p.frame === o.frame) {
      ctx.strokeStyle = COLORS.current; ctx.lineWidth = 2 * k;
      ctx.beginPath(); ctx.arc(cx, cy, 10 * k, 0, 2 * Math.PI); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - 16 * k, cy); ctx.lineTo(cx - 4 * k, cy);
      ctx.moveTo(cx + 4 * k, cy); ctx.lineTo(cx + 16 * k, cy);
      ctx.moveTo(cx, cy - 16 * k); ctx.lineTo(cx, cy - 4 * k);
      ctx.moveTo(cx, cy + 4 * k); ctx.lineTo(cx, cy + 16 * k);
      ctx.stroke();
    } else {
      ctx.fillStyle = COLORS.point; ctx.strokeStyle = "#000"; ctx.lineWidth = 1 * k;
      ctx.beginPath(); ctx.arc(cx, cy, 4 * k, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
    }
  }

  // velocity arrow from the fit at the current frame
  if (a?.ok && entries.length) {
    const org = doc.origin ?? entries[0];
    const t = (o.frame - org.frame) / o.fps;
    if (t >= a.t[0] - 1e-9 && t <= a.t[a.t.length - 1] + 1e-9) {
      const p = curve(a, t), v = velocity(a, t);
      const sp = Math.hypot(v.vx, v.vy);
      if (sp > 0) {
        const [x0, y0] = T(...analysisToImage(a, doc, p.x, p.y));
        const L = 72 * k;
        const x1 = x0 + (L * v.vx) / sp, y1 = y0 - (L * v.vy) / sp;
        ctx.strokeStyle = ctx.fillStyle = COLORS.fit;
        ctx.lineWidth = 3 * k;
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
        const ang = Math.atan2(y1 - y0, x1 - x0);
        ctx.beginPath();
        ctx.moveTo(x1 + 4 * k * Math.cos(ang), y1 + 4 * k * Math.sin(ang));
        ctx.lineTo(x1 - 12 * k * Math.cos(ang - 0.5), y1 - 12 * k * Math.sin(ang - 0.5));
        ctx.lineTo(x1 - 12 * k * Math.cos(ang + 0.5), y1 - 12 * k * Math.sin(ang + 0.5));
        ctx.fill();
        const q = convertQ({ value: sp, sigma: null, kind: "speed" }, a.unit === "m" ? o.unit : "px");
        ctx.font = font(14);
        ctx.textAlign = "left"; ctx.textBaseline = "middle";
        ctx.lineWidth = 4 * k; ctx.strokeStyle = "rgba(0,0,0,.65)";
        const label = `${q.value.toPrecision(3)} ${q.unit}`;
        ctx.strokeText(label, x1 + 10 * k, y1);
        ctx.fillText(label, x1 + 10 * k, y1);
      }
    }
  }
  ctx.restore();
}

interface Props extends OverlayInput {
  video: HTMLVideoElement | null;
  vw: number;
  vh: number;
  tick: number;
  mode: Mode;
  showLoupe: boolean;
  onPick: (x: number, y: number) => void;
  onRemove: () => void;
  onStep: (d: number) => void;
}

export function Stage(props: Props) {
  const { video, vw, vh, tick, mode, showLoupe, onPick, onRemove, onStep } = props;
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 800, h: 450 });
  const [mouse, setMouse] = useState<[number, number] | null>(null);

  useEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const view = useCallback(() => {
    const s = Math.min(size.w / vw, size.h / vh);
    return { s, ox: (size.w - vw * s) / 2, oy: (size.h - vh * s) / 2 };
  }, [size, vw, vh]);

  // draw
  useEffect(() => {
    const cv = canvas.current;
    if (!cv || !video) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(size.w * dpr);
    cv.height = Math.round(size.h * dpr);
    const ctx = cv.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#07090c";
    ctx.fillRect(0, 0, size.w, size.h);
    const { s, ox, oy } = view();
    try {
      ctx.drawImage(video, ox, oy, vw * s, vh * s);
    } catch {
      /* frame not ready yet */
    }
    drawOverlay(ctx, (x, y) => [ox + x * s, oy + y * s], props);

    // magnifier
    if (showLoupe && mouse) {
      const ix = (mouse[0] - ox) / s, iy = (mouse[1] - oy) / s;
      if (ix >= 0 && iy >= 0 && ix < vw && iy < vh) {
        const r = 22, box = 176;
        const lx = mouse[0] > size.w - box - 40 ? 12 : size.w - box - 12;
        const ly = mouse[1] < box + 40 ? size.h - box - 12 : 12;
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.fillStyle = "#000";
        ctx.fillRect(lx, ly, box, box);
        try {
          ctx.drawImage(video, ix - r, iy - r, 2 * r, 2 * r, lx, ly, box, box);
        } catch { /* ignore */ }
        // overlay in the loupe too
        const z = box / (2 * r);
        ctx.beginPath(); ctx.rect(lx, ly, box, box); ctx.clip();
        drawOverlay(ctx, (x, y) => [lx + (x - ix + r) * z, ly + (y - iy + r) * z], props, 1);
        ctx.restore();
        const cx = lx + box / 2, cy = ly + box / 2;
        ctx.strokeStyle = COLORS.current;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(cx - 18, cy); ctx.lineTo(cx - 5, cy); ctx.moveTo(cx + 5, cy); ctx.lineTo(cx + 18, cy);
        ctx.moveTo(cx, cy - 18); ctx.lineTo(cx, cy - 5); ctx.moveTo(cx, cy + 5); ctx.lineTo(cx, cy + 18);
        ctx.stroke();
        ctx.strokeStyle = "rgba(255,255,255,.85)";
        ctx.lineWidth = 2;
        ctx.strokeRect(lx, ly, box, box);
        ctx.font = "600 11px Inter, system-ui, sans-serif";
        ctx.fillStyle = "rgba(0,0,0,.6)";
        ctx.fillRect(lx, ly + box - 20, box, 20);
        ctx.fillStyle = "#fff";
        ctx.textBaseline = "middle";
        ctx.fillText(`${ix.toFixed(0)}, ${iy.toFixed(0)} px  ·  ×${z.toFixed(0)}`, lx + 8, ly + box - 10);
      }
    }
  }, [video, tick, size, vw, vh, mouse, showLoupe, props.frame, props.doc, props.calTmp,
    props.analysis, props.unit, props.showFit, view]);

  const toImage = (e: React.PointerEvent | React.MouseEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    const { s, ox, oy } = view();
    return [(e.clientX - r.left - ox) / s, (e.clientY - r.top - oy) / s] as const;
  };

  const cursor = mode === "track" ? "cursor-crosshair" : mode === "calibrate" ? "cursor-cell" : "cursor-copy";
  return (
    <div ref={wrap} className="relative h-full w-full overflow-hidden">
      <canvas
        ref={canvas}
        data-testid="stage"
        className={`absolute inset-0 h-full w-full touch-none ${cursor}`}
        onPointerMove={(e) => {
          const r = canvas.current!.getBoundingClientRect();
          setMouse([e.clientX - r.left, e.clientY - r.top]);
        }}
        onPointerLeave={() => setMouse(null)}
        onPointerDown={(e) => {
          if (e.button === 2) return;
          if (e.button !== 0) return;
          const [x, y] = toImage(e);
          if (x >= 0 && y >= 0 && x < vw && y < vh) onPick(x, y);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          onRemove();
        }}
        onWheel={(e) => onStep(e.deltaY > 0 ? 1 : -1)}
      />
    </div>
  );
}

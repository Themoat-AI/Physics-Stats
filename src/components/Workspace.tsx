import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Crosshair,
  FileText, Pause, Play, Ruler, Target, Undo2, X, MapPin, Wand2,
} from "lucide-react";
import { Stage, drawOverlay, type Mode } from "./Stage";
import { Sidebar } from "./Sidebar";
import { ReportModal } from "./ReportModal";
import { Logo } from "./Logo";
import {
  analyze, defaultSettings, G0, UNITS, type Analysis, type Calibration, type LengthUnit,
} from "../lib/physics";
import { detectFps, frameCount, seekFrame } from "../lib/video";
import { matchTemplate, patch, toGray } from "../lib/track";
import { downloadBlob, downloadText } from "../lib/download";
import { fromSession, toCsv, toSession, type Doc, type FormState } from "../lib/session";

export interface VideoSourceInfo {
  url: string;
  name: string;
}

const EMPTY_DOC: Doc = { points: {}, origin: null, calibration: null, calLine: null };

const num = (s: string) => {
  const v = parseFloat(String(s).replace(",", "."));
  return Number.isFinite(v) ? v : null;
};

const MODE_HINT: Record<Mode, string> = {
  track: "Click the centre of the rocket · right-click removes · ← → step frames",
  calibrate: "Click BOTH ends of an object of known length (e.g. the rocket or a metre stick)",
  origin: "Click the launch point – where the rocket starts",
};

export interface WorkspaceApi {
  form: FormState;
  setField: <K extends keyof FormState>(k: K, v: FormState[K]) => void;
  doc: Doc;
  analysis: Analysis | null;
  lu: LengthUnit;
  fpsDetected: boolean;
  setMode: (m: Mode) => void;
  applyCalibration: () => void;
  clearCalibration: () => void;
  calibrateFromGravity: () => void;
  clearOrigin: () => void;
  deletePoint: (f: number) => void;
  clearPoints: () => void;
  seek: (f: number) => void;
  calInputRef: React.RefObject<HTMLInputElement>;
  frame: number;
}

export function Workspace({
  source, onClose, onOpenFile,
}: { source: VideoSourceInfo; onClose: () => void; onOpenFile: (f: File) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [meta, setMeta] = useState({ w: 16, h: 9, duration: 1, ready: false });
  const [fpsDetected, setFpsDetected] = useState(false);
  const [form, setForm] = useState<FormState>({
    fps: "30", sigma: "2", gravity: "auto", mass: "", diameter: "", cd: "0.75",
    unit: "px", calLen: "", calUnit: "cm", advance: "1",
  });
  // the tracked data and its undo history live together so they always agree
  const [store, setStore] = useState<{ doc: Doc; past: Doc[] }>({ doc: EMPTY_DOC, past: [] });
  const doc = store.doc;
  const setDoc = useCallback((fn: (d: Doc) => Doc) => setStore((s) => ({ ...s, doc: fn(s.doc) })), []);
  const [frame, setFrame] = useState(0);
  const [tick, setTick] = useState(0);
  const [mode, setModeState] = useState<Mode>("track");
  const [calTmp, setCalTmp] = useState<[number, number][]>([]);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(0.25);
  const [tracking, setTracking] = useState(false);
  const [status, setStatus] = useState("Loading video…");
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [showFit, setShowFit] = useState(true);
  const [showLoupe, setShowLoupe] = useState(true);
  const [reportOpen, setReportOpen] = useState(false);
  const calInputRef = useRef<HTMLInputElement>(null);
  const sessionInput = useRef<HTMLInputElement>(null);
  const trackingRef = useRef(false);

  const fps = num(form.fps) && num(form.fps)! > 0 ? num(form.fps)! : 30;
  const nFrames = frameCount(meta.duration, fps);
  const lu: LengthUnit = doc.calibration && form.unit !== "px" ? form.unit : "px";
  const setField = useCallback(<K extends keyof FormState>(k: K, v: FormState[K]) =>
    setForm((f) => ({ ...f, [k]: v })), []);

  // ------------------------------------------------------------ seeking
  const seekState = useRef({ busy: false, target: 0 });
  const seekAsync = useCallback(async (f: number) => {
    const v = videoRef.current;
    if (!v) return;
    const target = Math.max(0, Math.min(Math.round(f), nFrames - 1));
    setFrame(target);
    seekState.current.target = target;
    if (seekState.current.busy) return;
    seekState.current.busy = true;
    for (;;) {
      const t = seekState.current.target;
      await seekFrame(v, t, fps);
      if (seekState.current.target === t) break;
    }
    seekState.current.busy = false;
    setTick((x) => x + 1);
  }, [fps, nFrames]);
  const seek = useCallback((f: number) => { void seekAsync(f); }, [seekAsync]);

  const pause = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    v.pause();
    setPlaying(false);
    seek(Math.floor(v.currentTime * fps));
  }, [fps, seek]);

  const step = useCallback((d: number) => {
    if (playing) pause();
    seek(frame + d);
  }, [frame, playing, pause, seek]);

  // ------------------------------------------------------------ video load
  const onLoaded = async () => {
    const v = videoRef.current!;
    setMeta({ w: v.videoWidth, h: v.videoHeight, duration: v.duration, ready: true });
    const f = await detectFps(v);
    if (f) {
      setField("fps", String(f));
      setFpsDetected(true);
    }
    v.pause();
    v.currentTime = 0.5 / (f ?? 30);
    setTick((x) => x + 1);
    setStatus(`Loaded ${source.name} · ${v.videoWidth}×${v.videoHeight}${f ? ` · ${f} fps detected` : ""}. ` +
      "Start with ② Calibrate, or just click the rocket.");
  };

  // playback loop
  useEffect(() => {
    if (!playing) return;
    const v = videoRef.current!;
    let raf = 0;
    const loop = () => {
      setFrame(Math.min(nFrames - 1, Math.floor(v.currentTime * fps)));
      setTick((x) => x + 1);
      if (v.ended || v.paused) {
        setPlaying(false);
        return;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, fps, nFrames]);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (playing) return pause();
    if (frame >= nFrames - 1) v.currentTime = 0;
    v.playbackRate = speed;
    v.play().then(() => setPlaying(true)).catch(() => setStatus("The browser refused to play this video."));
  }, [playing, pause, frame, nFrames, speed]);

  // ------------------------------------------------------------ analysis
  useEffect(() => {
    const id = setTimeout(() => {
      const pts = Object.entries(doc.points).map(([f, [x, y]]) => ({ frame: Number(f), x, y }));
      const m = num(form.mass), d = num(form.diameter);
      try {
        setAnalysis(analyze(
          pts, doc.origin, doc.calibration,
          { ...defaultSettings(fps), sigmaPx: num(form.sigma) || 2, gravityMode: form.gravity },
          { massKg: m ? m / 1000 : null, diameterM: d ? d / 1000 : null, cd: num(form.cd) || 0.75 },
          lu === "px" ? "px" : "m",
        ));
      } catch (e) {
        setAnalysis(null);
        setStatus(`Analysis error: ${(e as Error).message}`);
      }
    }, 90);
    return () => clearTimeout(id);
  }, [doc, form.mass, form.diameter, form.cd, form.sigma, form.gravity, fps, lu]);

  // ------------------------------------------------------------ editing
  const commit = useCallback((next: Doc | ((d: Doc) => Doc)) => {
    setStore((s) => ({
      doc: typeof next === "function" ? next(s.doc) : next,
      past: [...s.past.slice(-199), s.doc],
    }));
  }, []);

  const undo = useCallback(() => {
    setStatus(store.past.length ? "Undone." : "Nothing to undo.");
    setStore((s) => (s.past.length ? { doc: s.past[s.past.length - 1], past: s.past.slice(0, -1) } : s));
  }, [store.past.length]);

  const setMode = useCallback((m: Mode) => {
    setModeState(m);
    setCalTmp([]);
  }, []);

  const makeCalibration = (line: Doc["calLine"], lenStr: string, unit: FormState["calUnit"]): Calibration | null => {
    const L = num(lenStr);
    if (!line || !L || L <= 0) return null;
    return { p1: line[0], p2: line[1], length: L, unit, source: "line" };
  };

  const afterCalibrated = (unit: FormState["calUnit"]) => {
    setField("unit", unit === "in" || unit === "ft" ? "ft" : "m");
    setStatus("Calibrated – results are now in real units. Switch units any time at the top right.");
  };

  const applyCalibration = useCallback(() => {
    if (!doc.calLine) {
      setStatus("First draw the calibration line: press 2 and click both ends of the reference.");
      setMode("calibrate");
      return;
    }
    const cal = makeCalibration(doc.calLine, form.calLen, form.calUnit);
    if (!cal) {
      setStatus("Type the real length of the line (a positive number).");
      calInputRef.current?.focus();
      return;
    }
    commit((d) => ({ ...d, calibration: cal, calLine: null }));
    afterCalibrated(form.calUnit);
  }, [doc.calLine, form.calLen, form.calUnit, commit, setMode]);

  const onPick = useCallback((x: number, y: number) => {
    if (tracking) return;
    if (playing) pause();
    if (mode === "calibrate") {
      const tmp = [...calTmp, [x, y] as [number, number]];
      if (tmp.length < 2) {
        setCalTmp(tmp);
        setStatus("Now click the other end.");
        return;
      }
      const line = [tmp[0], tmp[1]] as [[number, number], [number, number]];
      setCalTmp([]);
      setModeState("track");
      const cal = makeCalibration(line, form.calLen, form.calUnit);
      if (cal) {
        commit((d) => ({ ...d, calibration: cal, calLine: null }));
        afterCalibrated(form.calUnit);
      } else {
        commit((d) => ({ ...d, calibration: null, calLine: line }));
        const L = Math.hypot(line[1][0] - line[0][0], line[1][1] - line[0][1]);
        setStatus(`Line is ${L.toFixed(1)} px long – type its real length in Setup and press Enter.`);
        setTimeout(() => calInputRef.current?.focus(), 50);
      }
      return;
    }
    if (mode === "origin") {
      commit((d) => ({ ...d, origin: { frame, x, y } }));
      setModeState("track");
      setStatus(`Origin set at frame ${frame}. Now click the rocket in the frames after launch.`);
      return;
    }
    commit((d) => ({ ...d, points: { ...d.points, [frame]: [x, y] } }));
    setStatus(`Point saved at frame ${frame} (${Object.keys(doc.points).length + (doc.points[frame] ? 0 : 1)} points).`);
    const adv = Math.round(num(form.advance) ?? 0);
    if (adv > 0 && frame + adv < nFrames) seek(frame + adv);
  }, [mode, calTmp, frame, form.calLen, form.calUnit, form.advance, doc.points, nFrames, seek, commit, tracking, playing, pause]);

  const deletePoint = useCallback((f: number) => {
    if (!(f in doc.points)) return;
    commit((d) => {
      const p = { ...d.points };
      delete p[f];
      return { ...d, points: p };
    });
    setStatus(`Removed the point on frame ${f}.`);
  }, [doc.points, commit]);

  const clearPoints = useCallback(() => {
    if (Object.keys(doc.points).length && confirm("Delete all tracked points?")) {
      commit((d) => ({ ...d, points: {} }));
    }
  }, [doc.points, commit]);

  const clearCalibration = useCallback(() => {
    commit((d) => ({ ...d, calibration: null, calLine: null }));
    setField("unit", "px");
  }, [commit, setField]);

  const clearOrigin = useCallback(() => commit((d) => ({ ...d, origin: null })), [commit]);

  const calibrateFromGravity = useCallback(() => {
    const pts = Object.entries(doc.points).map(([f, [x, y]]) => ({ frame: Number(f), x, y }));
    if (pts.length < 5) {
      alert("Track at least 5 points of free flight first.\n\nThis method uses gravity as the ruler, so it needs a long, well-curved part of the flight.");
      return;
    }
    const a = analyze(pts, doc.origin, null,
      { ...defaultSettings(fps), sigmaPx: num(form.sigma) || 2, gravityMode: "fit" }, {}, "px");
    const g = a.results.find((q) => q.id === "g");
    if (!g || g.value <= 0 || !g.sigma || g.sigma / g.value > 0.25) {
      alert("The path is not curved enough to measure gravity reliably. Use a calibration line instead.");
      return;
    }
    const mPerPx = G0 / g.value;
    commit((d) => ({
      ...d,
      calLine: null,
      calibration: { p1: [0, 0], p2: [0, 1000], length: 1000 * mPerPx, unit: "m", source: "gravity", relOverride: g.sigma! / g.value },
    }));
    setField("gravity", "fixed");
    setField("unit", "m");
    setStatus("Scale set from gravity (g = 9.81 m/s² is the ruler).");
  }, [doc.points, doc.origin, fps, form.sigma, commit, setField]);

  // ------------------------------------------------------------ auto-track
  const autoTrack = useCallback(async () => {
    if (trackingRef.current) {
      trackingRef.current = false;
      return;
    }
    const v = videoRef.current;
    const start = doc.points[frame];
    if (!v || !start) {
      setStatus("Click the rocket on this frame first, then press T to auto-track.");
      return;
    }
    if (playing) pause();
    const ds = Math.max(1, meta.w / 640);
    const W = Math.round(meta.w / ds), H = Math.round(meta.h / ds);
    const off = document.createElement("canvas");
    off.width = W;
    off.height = H;
    const ctx = off.getContext("2d", { willReadFrequently: true })!;
    const grab = () => {
      ctx.drawImage(v, 0, 0, W, H);
      return toGray(ctx.getImageData(0, 0, W, H));
    };
    await seekAsync(frame);
    let g = grab();
    const R = Math.max(6, Math.round(Math.min(W, H) * 0.025));
    let x = start[0] / ds, y = start[1] / ds;
    let tpl = patch(g, x, y, R);
    if (!tpl) {
      setStatus("Too close to the edge to auto-track.");
      return;
    }
    const prev = Object.keys(doc.points).map(Number).filter((f) => f < frame);
    let vx = 0, vy = 0;
    if (prev.length) {
      const pf = Math.max(...prev), [px, py] = doc.points[pf];
      vx = (start[0] - px) / ds / (frame - pf);
      vy = (start[1] - py) / ds / (frame - pf);
    }
    setStore((st) => ({ ...st, past: [...st.past.slice(-199), st.doc] }));
    trackingRef.current = true;
    setTracking(true);
    setStatus("Auto-tracking… press T or Esc to stop.");
    let added = 0;
    let msg = "Reached the end of the video.";
    for (let f = frame + 1; f < nFrames; f++) {
      if (!trackingRef.current) { msg = "Stopped."; break; }
      await seekAsync(f);
      g = grab();
      const S = 3 * R + Math.hypot(vx, vy) * 0.5;
      const m = matchTemplate(g, tpl, x + vx, y + vy, S);
      if (!(m.score >= 0.5)) {
        msg = `Lost the rocket at frame ${f} (match ${Math.max(0, m.score).toFixed(2)}) – click it by hand.`;
        break;
      }
      vx = m.x - x; vy = m.y - y; x = m.x; y = m.y;
      const fx = x * ds, fy = y * ds, ff = f;
      setDoc((d) => ({ ...d, points: { ...d.points, [ff]: [fx, fy] } }));
      added++;
      const nt = patch(g, x, y, R);
      if (!nt) { msg = `The rocket reached the edge at frame ${f}.`; break; }
      tpl = nt;
    }
    trackingRef.current = false;
    setTracking(false);
    setStatus(`Auto-track added ${added} point${added === 1 ? "" : "s"}. ${msg}`);
  }, [doc, frame, meta, nFrames, playing, pause, seekAsync]);

  // ------------------------------------------------------------ export
  const stem = source.name.replace(/\.[^.]+$/, "");
  const exportCsv = () => {
    if (!analysis?.ok) return;
    downloadText(toCsv(analysis, doc, lu, [
      `Physics Stats data for ${source.name}`,
      `fps=${fps} click_sigma_px=${form.sigma} fit=${analysis.mode}`,
    ]), `${stem}_data.csv`, "text/csv");
  };
  const exportSession = () =>
    downloadText(JSON.stringify(toSession(source.name, doc, form, frame), null, 2), `${stem}_session.json`, "application/json");

  const loadSession = async (file: File) => {
    try {
      const s = fromSession(JSON.parse(await file.text()));
      commit(s.doc);
      setForm((f) => ({ ...f, ...s.form }));
      seek(s.frame);
      setStatus(`Session loaded: ${Object.keys(s.doc.points).length} points` +
        (s.video && s.video.split(/[\\/]/).pop() !== source.name ? ` (it was made for ${s.video.split(/[\\/]/).pop()})` : "") + ".");
    } catch (e) {
      setStatus(`Could not load session: ${(e as Error).message}`);
    }
  };

  const snapshot = () => {
    const v = videoRef.current;
    if (!v) return;
    const c = document.createElement("canvas");
    c.width = meta.w;
    c.height = meta.h;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(v, 0, 0);
    drawOverlay(ctx, (x, y) => [x, y], { frame, fps, doc, calTmp: [], analysis, unit: lu, showFit }, meta.w / 1100);
    c.toBlob((b) => b && downloadBlob(b, `${stem}_frame${frame}.png`), "image/png");
  };

  // ------------------------------------------------------------ keyboard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA")) {
        if (e.key === "Escape") t.blur();
        return;
      }
      if (reportOpen) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); return; }
      if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); exportSession(); return; }
      if (mod && e.key.toLowerCase() === "e") { e.preventDefault(); if (analysis?.ok) setReportOpen(true); return; }
      if (mod) return;
      switch (e.key) {
        case " ": e.preventDefault(); togglePlay(); break;
        case "ArrowLeft": e.preventDefault(); step(e.shiftKey ? -10 : -1); break;
        case "ArrowRight": e.preventDefault(); step(e.shiftKey ? 10 : 1); break;
        case "Home": seek(0); break;
        case "End": seek(nFrames - 1); break;
        case "1": setMode("track"); break;
        case "2": setMode("calibrate"); break;
        case "3": setMode("origin"); break;
        case "t": case "T": void autoTrack(); break;
        case "Delete": case "Backspace": deletePoint(frame); break;
        case "Escape": trackingRef.current = false; setMode("track"); break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // drop a new video or a session onto the workspace
  useEffect(() => {
    const over = (e: DragEvent) => e.preventDefault();
    const drop = (e: DragEvent) => {
      e.preventDefault();
      const f = e.dataTransfer?.files?.[0];
      if (!f) return;
      if (f.name.toLowerCase().endsWith(".json")) void loadSession(f);
      else onOpenFile(f);
    };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  });

  const api: WorkspaceApi = useMemo(() => ({
    form, setField, doc, analysis, lu, fpsDetected, setMode, applyCalibration, clearCalibration,
    calibrateFromGravity, clearOrigin, deletePoint, clearPoints, seek, calInputRef, frame,
  }), [form, setField, doc, analysis, lu, fpsDetected, setMode, applyCalibration, clearCalibration,
    calibrateFromGravity, clearOrigin, deletePoint, clearPoints, seek, frame]);

  const tRel = (frame - (doc.origin?.frame ?? 0)) / fps;
  const modeBtn = (m: Mode, label: string, Icon: typeof Crosshair, key: string) => (
    <button
      onClick={() => setMode(m)}
      title={`${label} (key ${key})`}
      className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
        mode === m ? "bg-brand-500 text-ink-950 shadow-glow" : "text-ink-300 hover:bg-ink-700 hover:text-ink-100"
      }`}
    >
      <Icon size={15} />
      <span className="hidden sm:inline">{label}</span>
      <kbd className={`ml-0.5 hidden rounded px-1 text-[10px] lg:inline ${mode === m ? "bg-ink-950/20" : "bg-ink-700"}`}>{key}</kbd>
    </button>
  );
  const iconBtn = "grid h-8 w-8 place-items-center rounded-lg text-ink-300 hover:bg-ink-700 hover:text-ink-100 transition";

  return (
    <div className="flex h-screen flex-col bg-ink-950 text-ink-100">
      {/* top bar */}
      <header className="flex flex-wrap items-center gap-2 border-b border-ink-800 bg-ink-900/80 px-3 py-2 backdrop-blur">
        <button onClick={onClose} className="mr-1 flex items-center gap-2" title="Back to start">
          <Logo className="h-7 w-7" />
          <span className="hidden font-semibold md:inline">Physics Stats</span>
        </button>
        <span className="hidden max-w-[16ch] truncate rounded-md bg-ink-800 px-2 py-1 font-mono text-xs text-ink-400 lg:inline" title={source.name}>
          {source.name}
        </span>
        <div className="mx-1 flex rounded-xl bg-ink-850 p-1 ring-1 ring-ink-700">
          {modeBtn("track", "Track", Crosshair, "1")}
          {modeBtn("calibrate", "Calibrate", Ruler, "2")}
          {modeBtn("origin", "Origin", MapPin, "3")}
        </div>
        <button
          onClick={() => void autoTrack()}
          className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium ring-1 transition ${
            tracking ? "bg-amber-400 text-ink-950 ring-amber-300" : "text-ink-300 ring-ink-700 hover:bg-ink-700"
          }`}
          title="Auto-track from the point on this frame (T)"
        >
          <Wand2 size={15} /> <span className="hidden sm:inline">{tracking ? "Stop" : "Auto-track"}</span>
        </button>
        <button onClick={undo} className={iconBtn} title="Undo (Ctrl+Z)"><Undo2 size={16} /></button>
        <div className="ml-auto flex items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-ink-400">
            Units
            <select
              value={lu}
              onChange={(e) => setField("unit", e.target.value as LengthUnit)}
              disabled={!doc.calibration}
              title={doc.calibration ? "Show results in…" : "Calibrate first to use real units"}
              className="rounded-md bg-ink-800 px-2 py-1 text-sm text-ink-100 ring-1 ring-ink-700 disabled:opacity-60"
            >
              <option value="px">px</option>
              {doc.calibration && (Object.keys(UNITS) as (keyof typeof UNITS)[]).map((u) => <option key={u} value={u}>{u}</option>)}
            </select>
          </label>
          <button
            onClick={() => setReportOpen(true)}
            disabled={!analysis?.ok}
            className="flex items-center gap-1.5 rounded-lg bg-brand-500 px-3 py-1.5 text-sm font-semibold text-ink-950 transition hover:bg-brand-400 disabled:cursor-not-allowed disabled:opacity-40"
            title="Lab report (Ctrl+E)"
          >
            <FileText size={15} /> Report
          </button>
          <button onClick={onClose} className={iconBtn} title="Close video"><X size={16} /></button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* video */}
        <main className="flex min-h-[55vh] min-w-0 flex-1 flex-col lg:min-h-0">
          <div className="relative min-h-0 flex-1 bg-[#07090c]">
            <Stage
              video={meta.ready ? videoRef.current : null}
              vw={meta.w} vh={meta.h} tick={tick} frame={frame} fps={fps} mode={mode}
              doc={doc} calTmp={calTmp} analysis={analysis} unit={lu} showFit={showFit} showLoupe={showLoupe}
              onPick={onPick} onRemove={() => deletePoint(frame)} onStep={step}
            />
            <div className="pointer-events-none absolute left-3 top-3 rounded-lg bg-black/55 px-2.5 py-1.5 font-mono text-xs text-ink-100 backdrop-blur">
              frame {frame} · t = {tRel >= 0 ? "+" : ""}{tRel.toFixed(3)} s
            </div>
            {!meta.ready && (
              <div className="absolute inset-0 grid place-items-center text-ink-400">Loading video…</div>
            )}
          </div>
          {/* transport */}
          <div className="flex flex-wrap items-center gap-1 border-t border-ink-800 bg-ink-900 px-3 py-2">
            <button className={iconBtn} onClick={() => seek(0)} title="First frame (Home)"><ChevronFirst size={17} /></button>
            <button className={iconBtn} onClick={() => step(-10)} title="Back 10 (Shift+←)"><ChevronsLeft size={17} /></button>
            <button className={iconBtn} onClick={() => step(-1)} title="Back 1 (←)"><ChevronLeft size={17} /></button>
            <button
              onClick={togglePlay}
              className="grid h-9 w-9 place-items-center rounded-full bg-ink-100 text-ink-950 transition hover:bg-white"
              title="Play / pause (Space)"
            >
              {playing ? <Pause size={17} /> : <Play size={17} className="ml-0.5" />}
            </button>
            <button className={iconBtn} onClick={() => step(1)} title="Forward 1 (→)"><ChevronRight size={17} /></button>
            <button className={iconBtn} onClick={() => step(10)} title="Forward 10 (Shift+→)"><ChevronsRight size={17} /></button>
            <button className={iconBtn} onClick={() => seek(nFrames - 1)} title="Last frame (End)"><ChevronLast size={17} /></button>
            <input
              type="range" min={0} max={Math.max(0, nFrames - 1)} value={frame}
              onChange={(e) => { if (playing) pause(); seek(Number(e.target.value)); }}
              className="mx-2 min-w-[120px] flex-1 accent-brand-500"
              aria-label="Frame"
            />
            <span className="w-24 text-right font-mono text-xs text-ink-400">{frame} / {nFrames - 1}</span>
            <select
              value={speed}
              onChange={(e) => setSpeed(Number(e.target.value))}
              className="ml-2 rounded-md bg-ink-800 px-1.5 py-1 text-xs ring-1 ring-ink-700"
              title="Playback speed"
            >
              {[0.1, 0.25, 0.5, 1].map((s) => <option key={s} value={s}>{s}×</option>)}
            </select>
            <label className="ml-2 flex items-center gap-1 text-xs text-ink-400"><input type="checkbox" checked={showLoupe} onChange={(e) => setShowLoupe(e.target.checked)} className="accent-brand-500" />Magnifier</label>
            <label className="ml-2 flex items-center gap-1 text-xs text-ink-400"><input type="checkbox" checked={showFit} onChange={(e) => setShowFit(e.target.checked)} className="accent-brand-500" />Fit path</label>
          </div>
          <div className="flex items-center gap-2 border-t border-ink-800 bg-ink-950 px-3 py-1.5 text-xs">
            <Target size={13} className="shrink-0 text-brand-400" />
            <span className="truncate text-ink-300" role="status">{status}</span>
            <span className="ml-auto hidden shrink-0 text-ink-400 xl:inline">{MODE_HINT[mode]}</span>
          </div>
        </main>

        <Sidebar
          api={api}
          onExportCsv={exportCsv}
          onExportSession={exportSession}
          onLoadSession={() => sessionInput.current?.click()}
          onSnapshot={snapshot}
        />
      </div>

      <video
        ref={videoRef}
        src={source.url}
        className="hidden"
        muted
        playsInline
        preload="auto"
        crossOrigin="anonymous"
        onLoadedData={() => { if (!meta.ready) void onLoaded(); }}
        onError={() => setStatus("This browser can't play this video. Try Chrome or Safari, or convert it to MP4 (H.264).")}
      />
      <input
        ref={sessionInput} type="file" accept=".json,application/json" className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void loadSession(f); e.target.value = ""; }}
      />
      {reportOpen && analysis?.ok && (
        <ReportModal
          analysis={analysis} doc={doc} form={form} lu={lu} fps={fps}
          video={{ name: source.name, w: meta.w, h: meta.h, frames: nFrames }}
          onClose={() => setReportOpen(false)} onCsv={exportCsv} onSession={exportSession}
        />
      )}
    </div>
  );
}

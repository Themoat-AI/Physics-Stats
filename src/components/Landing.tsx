import { useRef, useState } from "react";
import {
  Upload, PlayCircle, Ruler, Crosshair, Sigma, Wind, FileText, ShieldCheck, Github, Sparkles, Zap, MousePointerClick,
} from "lucide-react";
import { Logo } from "./Logo";

export const REPO_URL = "https://github.com/Themoat-AI/physics-stats";

const FEATURES = [
  { icon: Ruler, title: "Pixels → metres", text: "Click both ends of anything you know the length of. Switch between px, mm, cm, m, inches and feet any time – or use gravity itself as the ruler." },
  { icon: Crosshair, title: "Precise tracking", text: "Frame-by-frame stepping, an 8× magnifier under the cursor and one-key auto-tracking by template matching." },
  { icon: Sigma, title: "Real physics fit", text: "Least-squares projectile fit gives launch speed, angle, max height, range and flight time – and can measure g from your video." },
  { icon: Sparkles, title: "Honest uncertainties", text: "Every number comes with ±1σ from 2000 Monte-Carlo re-fits, automatically widened when your clicks scatter (Birge ratio)." },
  { icon: Wind, title: "Air drag model", text: "Add mass and diameter for a Runge–Kutta drag simulation, terminal velocity, energy, momentum and launch force." },
  { icon: FileText, title: "Publication-ready report", text: "A four-panel figure with error bars, residuals and confidence bands, plus method, tables and limitations – print to PDF or export." },
];

const STEPS = [
  { n: "1", title: "Drop a video", text: "Any phone clip of a launch. Side-on, camera still, as many frames per second as you can." },
  { n: "2", title: "Calibrate", text: "Click both ends of the rocket (or a metre stick) and type its real length." },
  { n: "3", title: "Click the rocket", text: "Mark its centre in each frame. The view jumps forward after every click." },
  { n: "4", title: "Read the physics", text: "Results, graphs and predictions update live. Export a full lab report." },
];

export function Landing({ onFile, onSample }: { onFile: (f: File) => void; onSample: () => void }) {
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  return (
    <div
      className="min-h-screen bg-ink-950 text-ink-100"
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDrag(false); }}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        const f = e.dataTransfer.files?.[0];
        if (f) onFile(f);
      }}
    >
      {/* background */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-40 left-1/2 h-[620px] w-[1100px] -translate-x-1/2 rounded-full bg-brand-600/20 blur-[120px]" />
        <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,.035)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,.035)_1px,transparent_1px)] bg-[size:48px_48px] [mask-image:radial-gradient(ellipse_at_top,black_30%,transparent_75%)]" />
      </div>

      <nav className="relative mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
        <div className="flex items-center gap-2.5">
          <Logo className="h-8 w-8" />
          <span className="text-lg font-semibold tracking-tight">Physics Stats</span>
        </div>
        <div className="flex items-center gap-5 text-sm text-ink-300">
          <a href="#how" className="hidden hover:text-ink-100 sm:inline">How it works</a>
          <a href="#science" className="hidden hover:text-ink-100 sm:inline">The science</a>
          <a href={REPO_URL} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 hover:text-ink-100"><Github size={16} />GitHub</a>
        </div>
      </nav>

      <header className="relative mx-auto max-w-6xl px-6 pb-16 pt-10 text-center sm:pt-16">
        <div className="mx-auto mb-6 inline-flex items-center gap-2 rounded-full bg-ink-850/80 px-3 py-1 text-xs text-ink-300 ring-1 ring-ink-700">
          <Zap size={13} className="text-amber-300" /> Free · runs in your browser · nothing to install
        </div>
        <h1 className="mx-auto max-w-4xl text-balance text-4xl font-bold tracking-tight sm:text-6xl">
          Turn a rocket video into{" "}
          <span className="bg-gradient-to-r from-brand-400 via-cyan-300 to-emerald-300 bg-clip-text text-transparent">real physics</span>
        </h1>
        <p className="mx-auto mt-5 max-w-2xl text-pretty text-lg text-ink-300">
          Pause any frame, click the rocket, and get its launch speed, angle, maximum height, drag and energy –
          each with an honest error bar, ready for a science fair or a lab report.
        </p>

        {/* drop zone */}
        <div
          role="button"
          tabIndex={0}
          onClick={() => input.current?.click()}
          onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
          data-testid="dropzone"
          className={`group mx-auto mt-10 max-w-2xl cursor-pointer rounded-2xl border-2 border-dashed p-10 transition ${
            drag ? "border-brand-400 bg-brand-500/10 shadow-glow" : "border-ink-600 bg-ink-900/70 hover:border-brand-500/70 hover:bg-ink-900"
          }`}
        >
          <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-brand-500/15 text-brand-400 ring-1 ring-brand-500/30 transition group-hover:scale-105">
            <Upload size={26} />
          </div>
          <div className="mt-4 text-xl font-semibold">Drop your rocket video here</div>
          <div className="mt-1 text-sm text-ink-400">or click to browse · MP4, MOV, WebM · it never leaves your device</div>
          <input
            ref={input} type="file" accept="video/*,.mov,.mp4,.m4v,.webm,.mkv,.avi" className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }}
            data-testid="file-input"
          />
        </div>
        <button
          onClick={onSample}
          className="mt-5 inline-flex items-center gap-2 rounded-xl bg-ink-100 px-5 py-2.5 font-semibold text-ink-950 transition hover:bg-white"
          data-testid="try-sample"
        >
          <PlayCircle size={18} /> Try the sample launch
        </button>
        <p className="mt-2 text-xs text-ink-400">A simulated launch with known answers (7.00 m/s at 80°) so you can check the tool.</p>
      </header>

      <section className="relative mx-auto max-w-6xl px-6 py-14">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map(({ icon: Icon, title, text }) => (
            <div key={title} className="rounded-2xl bg-ink-900/80 p-6 ring-1 ring-ink-800 transition hover:ring-ink-600">
              <div className="mb-4 grid h-10 w-10 place-items-center rounded-xl bg-brand-500/15 text-brand-400"><Icon size={20} /></div>
              <h3 className="font-semibold">{title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-400">{text}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="how" className="relative mx-auto max-w-6xl px-6 py-14">
        <h2 className="text-center text-3xl font-bold tracking-tight">How it works</h2>
        <div className="mt-10 grid gap-4 md:grid-cols-4">
          {STEPS.map((s) => (
            <div key={s.n} className="relative rounded-2xl bg-ink-900/80 p-6 ring-1 ring-ink-800">
              <div className="mb-3 grid h-8 w-8 place-items-center rounded-full bg-brand-500 font-bold text-ink-950">{s.n}</div>
              <h3 className="font-semibold">{s.title}</h3>
              <p className="mt-2 text-sm text-ink-400">{s.text}</p>
            </div>
          ))}
        </div>
        <div className="mt-6 flex flex-wrap justify-center gap-x-6 gap-y-2 text-xs text-ink-400">
          <span className="flex items-center gap-1.5"><MousePointerClick size={14} /> Space play · ← → step · 1 2 3 modes · T auto-track · Ctrl+Z undo</span>
        </div>
      </section>

      <section id="science" className="relative mx-auto max-w-6xl px-6 py-14">
        <div className="grid gap-8 rounded-3xl bg-ink-900/80 p-8 ring-1 ring-ink-800 md:grid-cols-2 md:p-12">
          <div>
            <h2 className="text-3xl font-bold tracking-tight">The science, done properly</h2>
            <p className="mt-4 text-ink-300">
              Once it leaves the launcher a rocket without an engine is a projectile. Physics Stats fits every point you click at once,
              instead of dividing noisy differences between frames:
            </p>
            <div className="mt-5 rounded-xl bg-ink-950 p-4 font-mono text-sm text-cyan-200 ring-1 ring-ink-800">
              x(t) = x₀ + vₓ t<br />y(t) = y₀ + v_y t − ½ g t²
            </div>
            <p className="mt-5 text-ink-300">
              From the fit come the launch velocity and the predictions h<sub>max</sub> = v_y²/2g, flight time and range. Give it the
              rocket&apos;s mass and diameter and it also integrates the drag equation m dv/dt = −½ρC<sub>d</sub>A|v|v − mg.
            </p>
          </div>
          <div className="space-y-4">
            {[
              ["Monte-Carlo error propagation", "Your clicks and the calibration are jittered 2000 times and everything is re-fitted. The spread is the ± you see – even for non-linear results like apogee."],
              ["Self-checking", "If points scatter more than your stated click precision (χ² > 1), error bars widen automatically. With 6+ points it measures g and you can compare it with 9.81 m/s²."],
              ["Verified", "Automated tests check the answers against flights with known solutions and confirm the error bars contain the truth ~68 % of the time."],
            ].map(([t, d]) => (
              <div key={t} className="rounded-xl bg-ink-950/60 p-5 ring-1 ring-ink-800">
                <h3 className="font-semibold">{t}</h3>
                <p className="mt-1.5 text-sm text-ink-400">{d}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="relative mx-auto max-w-6xl px-6 py-10">
        <div className="flex flex-col items-center gap-3 rounded-2xl bg-emerald-400/5 p-6 text-center ring-1 ring-emerald-400/20 sm:flex-row sm:text-left">
          <ShieldCheck className="shrink-0 text-emerald-300" size={28} />
          <p className="text-sm text-ink-300">
            <b className="text-ink-100">Private by design.</b> Your video is opened directly by your browser and is never uploaded.
            All the maths runs on your device, so it works offline once the page has loaded.
          </p>
        </div>
      </section>

      <footer className="relative mx-auto max-w-6xl px-6 py-10 text-sm text-ink-400">
        <div className="flex flex-col items-center justify-between gap-3 border-t border-ink-800 pt-6 sm:flex-row">
          <div className="flex items-center gap-2"><Logo className="h-5 w-5" /> Physics Stats</div>
          <div className="flex gap-5">
            <a href={REPO_URL} target="_blank" rel="noreferrer" className="hover:text-ink-100">Source code</a>
            <a href={`${REPO_URL}/tree/main/python`} target="_blank" rel="noreferrer" className="hover:text-ink-100">Desktop app (Python)</a>
          </div>
        </div>
      </footer>
    </div>
  );
}

import { useState } from "react";
import { Camera, Download, FolderOpen, Ruler, MapPin, Save, Trash2, Rocket, Gauge, CheckCircle2, Info } from "lucide-react";
import { FigurePanels } from "./FigurePanels";
import type { WorkspaceApi } from "./Workspace";
import { buildSections, headline } from "../lib/results";
import { calLengthPx, calMPerPx, calRelUncertainty, roundSig, UNITS, type RealUnit } from "../lib/physics";

type Tab = "setup" | "results" | "points" | "graphs";

const input =
  "w-full rounded-lg bg-ink-800 px-2.5 py-1.5 text-sm text-ink-100 ring-1 ring-ink-700 placeholder:text-ink-400 focus:outline-none focus:ring-2 focus:ring-brand-500";
const btn =
  "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium ring-1 ring-ink-700 text-ink-100 hover:bg-ink-700 transition";
const btnPrimary =
  "inline-flex items-center gap-1.5 rounded-lg bg-brand-500 px-3 py-1.5 text-sm font-semibold text-ink-950 hover:bg-brand-400 transition";

function Card({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-xl bg-ink-850 p-4 ring-1 ring-ink-800">
      <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-brand-400">{icon}{title}</h3>
      {children}
    </section>
  );
}

function Field({ label, unit, children, hint }: { label: string; unit?: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="grid grid-cols-[1fr_7rem_3.2rem] items-center gap-2 py-1 text-sm" title={hint}>
      <span className="text-ink-300">{label}</span>
      {children}
      <span className="text-xs text-ink-400">{unit}</span>
    </label>
  );
}

export function Sidebar({
  api, onExportCsv, onExportSession, onLoadSession, onSnapshot,
}: {
  api: WorkspaceApi;
  onExportCsv: () => void;
  onExportSession: () => void;
  onLoadSession: () => void;
  onSnapshot: () => void;
}) {
  const [tab, setTab] = useState<Tab>("setup");
  const { form, setField, doc, analysis: a, lu } = api;
  const cal = doc.calibration;
  const sigma = parseFloat(form.sigma) || 2;
  const speed = a?.ok ? headline(a, lu, "launchSpeed") ?? headline(a, lu, "speed") : null;
  const apo = a?.ok ? headline(a, lu, "apogee") : null;
  const ang = a?.ok ? a.results.find((q) => q.id === "launchAngle") ?? a.results.find((q) => q.id === "angle") : null;
  const pts = Object.entries(doc.points).map(([f, [x, y]]) => ({ frame: Number(f), x, y })).sort((p, q) => p.frame - q.frame);
  const lf = lu === "px" ? 1 : 1 / UNITS[lu];

  const tabBtn = (t: Tab, label: string) => (
    <button
      key={t}
      onClick={() => setTab(t)}
      className={`flex-1 rounded-lg px-2 py-1.5 text-sm font-medium transition ${
        tab === t ? "bg-ink-700 text-ink-100" : "text-ink-400 hover:text-ink-100"
      }`}
    >
      {label}
    </button>
  );

  return (
    <aside className="flex w-full shrink-0 flex-col border-l border-ink-800 bg-ink-900 lg:h-auto lg:w-[460px]">
      {/* summary */}
      <div className="border-b border-ink-800 p-4">
        <div className="rounded-xl bg-gradient-to-br from-brand-600/25 via-ink-850 to-ink-850 p-4 ring-1 ring-brand-500/25">
          <div className="text-xs uppercase tracking-wider text-ink-400">{a?.ok && !a.results.some((q) => q.id === "launchSpeed") ? "Speed at first point" : "Launch speed"}</div>
          <div className="mt-1 font-mono text-3xl font-semibold tabular-nums" data-testid="headline">
            {speed ? <>{speed.text} <span className="text-lg text-ink-300">{speed.unit}</span></> : "—"}
          </div>
          <div className="mt-1 text-sm text-ink-400">
            {a?.ok ? (
              <>
                {apo && <>Max height <b className="text-ink-100">{apo.text} {apo.unit}</b> · </>}
                {ang && <>angle {ang.value.toFixed(1)}° · </>}
                {a.nPoints} points · {cal ? "calibrated" : "pixels only"}
              </>
            ) : (a?.message || "Click the rocket in two or more frames.")}
          </div>
        </div>
        <nav className="mt-3 flex gap-1 rounded-xl bg-ink-850 p-1 ring-1 ring-ink-800">
          {tabBtn("setup", "Setup")}
          {tabBtn("results", "Results")}
          {tabBtn("points", `Points${pts.length ? ` (${pts.length})` : ""}`)}
          {tabBtn("graphs", "Graphs")}
        </nav>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {tab === "setup" && (
          <div className="space-y-4">
            <Card title="Scale · pixels → real units" icon={<Ruler size={15} />}>
              {cal ? (
                <p className="mb-3 flex items-start gap-2 text-sm text-emerald-300">
                  <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
                  <span>
                    1 px = {(() => { const mm = calMPerPx(cal) * 1000; const [v, s] = roundSig(mm, mm * calRelUncertainty(cal, sigma)); return `${v} ± ${s}`; })()} mm
                    {cal.source === "gravity" ? " (from gravity)" : ` (${cal.length} ${cal.unit} = ${calLengthPx(cal).toFixed(1)} px)`}
                  </span>
                </p>
              ) : (
                <p className="mb-3 text-sm text-ink-400">
                  {doc.calLine ? "Line drawn – type its real length:" : "Optional. Click both ends of something you know the length of (the rocket is ideal). Without it, results stay in pixels."}
                </p>
              )}
              <div className="flex gap-2">
                <button className={btn} onClick={() => api.setMode("calibrate")}><Ruler size={14} />Draw line</button>
                <input
                  ref={api.calInputRef}
                  className={input}
                  inputMode="decimal"
                  placeholder="length"
                  value={form.calLen}
                  onChange={(e) => setField("calLen", e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && api.applyCalibration()}
                  aria-label="Real length of the calibration line"
                />
                <select className={`${input} w-20`} value={form.calUnit} onChange={(e) => setField("calUnit", e.target.value as RealUnit)} aria-label="Calibration unit">
                  {Object.keys(UNITS).map((u) => <option key={u}>{u}</option>)}
                </select>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button className={btnPrimary} onClick={api.applyCalibration}>Apply</button>
                <button className={btn} onClick={api.calibrateFromGravity} title="Use g = 9.81 m/s² as the ruler (needs ≥ 5 points of a curved path)">Use gravity</button>
                {(cal || doc.calLine) && <button className={btn} onClick={api.clearCalibration}>Clear</button>}
              </div>
            </Card>

            <Card title="Origin · launch point" icon={<MapPin size={15} />}>
              <p className="mb-3 text-sm text-ink-400">
                {doc.origin ? (
                  <span className="text-emerald-300">Frame {doc.origin.frame} at ({doc.origin.x.toFixed(0)}, {doc.origin.y.toFixed(0)}) px – t = 0 here.</span>
                ) : "Optional. Click where the rocket starts; otherwise the first tracked point is used."}
              </p>
              <div className="flex gap-2">
                <button className={btn} onClick={() => api.setMode("origin")}><MapPin size={14} />Set origin</button>
                {doc.origin && <button className={btn} onClick={api.clearOrigin}>Clear</button>}
              </div>
            </Card>

            <Card title="Rocket · optional" icon={<Rocket size={15} />}>
              <Field label="Mass" unit="g"><input className={input} inputMode="decimal" value={form.mass} onChange={(e) => setField("mass", e.target.value)} placeholder="e.g. 30" /></Field>
              <Field label="Body diameter" unit="mm"><input className={input} inputMode="decimal" value={form.diameter} onChange={(e) => setField("diameter", e.target.value)} placeholder="e.g. 30" /></Field>
              <Field label="Drag coefficient" unit="Cd"><input className={input} inputMode="decimal" value={form.cd} onChange={(e) => setField("cd", e.target.value)} /></Field>
              <p className="mt-2 text-xs text-ink-400">Mass adds energy, momentum and force. Mass + diameter add an air-drag prediction.</p>
            </Card>

            <Card title="Measurement" icon={<Gauge size={15} />}>
              <Field label="Frame rate" unit="fps" hint="Taken from the video; change it for slow-motion clips">
                <input className={input} inputMode="decimal" value={form.fps} onChange={(e) => setField("fps", e.target.value)} />
              </Field>
              {!api.fpsDetected && <p className="-mt-1 mb-1 text-xs text-amber-300">Couldn't detect the frame rate – check this matches your camera.</p>}
              <Field label="Click precision" unit="± px" hint="How precisely you can click the rocket (1σ)">
                <input className={input} type="number" min={0.5} step={0.5} value={form.sigma} onChange={(e) => setField("sigma", e.target.value)} />
              </Field>
              <Field label="Gravity" hint="fixed = 9.81 m/s²; fit = measure g from the video">
                <select className={input} value={form.gravity} onChange={(e) => setField("gravity", e.target.value as typeof form.gravity)}>
                  <option value="auto">auto</option>
                  <option value="fixed">fixed 9.81</option>
                  <option value="fit">measure it</option>
                </select>
              </Field>
              <Field label="After a click, jump" unit="frames">
                <input className={input} type="number" min={0} max={30} value={form.advance} onChange={(e) => setField("advance", e.target.value)} />
              </Field>
            </Card>

            <Card title="Files" icon={<Save size={15} />}>
              <div className="flex flex-wrap gap-2">
                <button className={btn} onClick={onExportSession}><Save size={14} />Save session</button>
                <button className={btn} onClick={onLoadSession}><FolderOpen size={14} />Load session</button>
                <button className={btn} onClick={onSnapshot}><Camera size={14} />Snapshot</button>
                <button className={btn} onClick={onExportCsv} disabled={!a?.ok}><Download size={14} />CSV</button>
              </div>
              <p className="mt-2 text-xs text-ink-400">Sessions also open in the Python desktop app.</p>
            </Card>
          </div>
        )}

        {tab === "results" && (
          a?.ok ? (
            <div className="space-y-4" data-testid="results">
              {buildSections(a, lu, cal).map((sec) => (
                <div key={sec.title}>
                  <h4 className="mb-1 text-xs font-semibold uppercase tracking-wider text-brand-400">{sec.title}</h4>
                  <table className="w-full text-sm">
                    <tbody>
                      {sec.rows.map((r, i) => (
                        <tr key={i} className="border-b border-ink-800/70" title={r.note}>
                          <td className={`py-1.5 pr-2 ${r.sub ? "" : "text-ink-300"}`}>{r.label}</td>
                          <td className={`whitespace-nowrap py-1.5 text-right font-mono tabular-nums ${r.sub ? "text-ink-400" : "text-ink-100"}`}>{r.v}</td>
                          <td className="w-20 whitespace-nowrap py-1.5 pl-1 text-right font-mono text-xs tabular-nums text-ink-400">{r.s && `± ${r.s}`}</td>
                          <td className="w-14 py-1.5 pl-2 text-xs text-ink-400">{r.unit}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
              <p className="flex gap-2 text-xs text-ink-400"><Info size={14} className="shrink-0" />{a.message} Uncertainties are ±1σ from {2000} Monte-Carlo re-fits.</p>
            </div>
          ) : <Empty text={a?.message} />
        )}

        {tab === "points" && (
          pts.length ? (
            <div>
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-ink-400">
                    <th className="py-1">frame</th><th className="py-1 text-right">t (s)</th>
                    <th className="py-1 text-right">x ({a?.ok ? (a.unit === "m" ? lu : "px") : "px"})</th>
                    <th className="py-1 text-right">y</th><th />
                  </tr>
                </thead>
                <tbody>
                  {pts.map((p, i) => (
                    <tr key={p.frame}
                      className={`cursor-pointer border-b border-ink-800/70 hover:bg-ink-800 ${p.frame === api.frame ? "bg-brand-500/10" : ""}`}
                      onClick={() => api.seek(p.frame)}>
                      <td className="py-1.5 font-mono">{p.frame}</td>
                      <td className="py-1.5 text-right font-mono tabular-nums">{a?.ok ? a.t[i]?.toFixed(4) : ""}</td>
                      <td className="py-1.5 text-right font-mono tabular-nums">{a?.ok ? (a.x[i] * (a.unit === "m" ? lf : 1)).toPrecision(4) : p.x.toFixed(1)}</td>
                      <td className="py-1.5 text-right font-mono tabular-nums">{a?.ok ? (a.y[i] * (a.unit === "m" ? lf : 1)).toPrecision(4) : p.y.toFixed(1)}</td>
                      <td className="py-1.5 text-right">
                        <button className="text-ink-400 hover:text-rose-400" title="Delete" onClick={(e) => { e.stopPropagation(); api.deletePoint(p.frame); }}><Trash2 size={14} /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <button className={`${btn} mt-3`} onClick={api.clearPoints}><Trash2 size={14} />Clear all</button>
            </div>
          ) : <Empty text="No points yet. Click the rocket on the video." />
        )}

        {tab === "graphs" && (a?.ok ? <FigurePanels a={a} unit={lu} theme="dark" columns={1} /> : <Empty text={a?.message} />)}
      </div>
    </aside>
  );
}

function Empty({ text }: { text?: string }) {
  return <div className="grid h-40 place-items-center text-center text-sm text-ink-400">{text || "Nothing yet."}</div>;
}

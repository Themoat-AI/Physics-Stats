import { useEffect, useRef, useState } from "react";
import { Download, FileJson, Image as ImageIcon, Printer, Sheet, X } from "lucide-react";
import { FigurePanels, type FigureHandle } from "./FigurePanels";
import { buildSections, headline } from "../lib/results";
import { calLengthPx, calMPerPx, calRelUncertainty, UNITS, type Analysis, type LengthUnit } from "../lib/physics";
import type { Doc, FormState } from "../lib/session";
import { downloadBlob, downloadText, svgsToPng } from "../lib/download";

/** Self-contained styles: used on screen, in print, and in the HTML download. */
export const REPORT_CSS = `
.rp{font-family:Georgia,'Times New Roman',serif;color:#1a1a1a;line-height:1.55;max-width:920px;margin:0 auto;padding:40px 36px;background:#fff}
.rp h1{font-size:30px;margin:0 0 4px;line-height:1.2}
.rp h2{font-size:19px;border-bottom:1px solid #d6d6d6;padding-bottom:4px;margin:34px 0 12px}
.rp .sub{color:#666;font-size:14px;font-family:Inter,Arial,sans-serif}
.rp .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin:18px 0 8px}
.rp .card{border:1px solid #e0e0e0;border-radius:10px;padding:12px 14px;background:#fafafa}
.rp .card .k{font:600 11px Inter,Arial,sans-serif;color:#666;text-transform:uppercase;letter-spacing:.06em}
.rp .card .v{font:600 21px Inter,Arial,sans-serif;margin-top:4px;font-variant-numeric:tabular-nums}
.rp table{border-collapse:collapse;width:100%;font:14px Inter,Arial,sans-serif}
.rp th,.rp td{border-bottom:1px solid #ececec;padding:6px 8px;text-align:left;vertical-align:top}
.rp th{background:#f4f4f4;font-weight:600}
.rp td.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.rp tr.sec td{font-weight:700;color:#1f4e9c;background:#f7f9fc;text-transform:uppercase;font-size:12px;letter-spacing:.05em}
.rp .note{color:#777;font-size:12px}
.rp figure{margin:16px 0}
.rp .fig{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.rp figcaption{font-size:13px;color:#555;margin-top:8px}
.rp code{font-family:'JetBrains Mono',monospace;background:#f3f3f3;padding:1px 5px;border-radius:4px;font-size:13px}
.rp ul{padding-left:22px}
@media (max-width:700px){.rp{padding:24px 16px}.rp .fig{grid-template-columns:1fr}}
@media print{body *{visibility:hidden}.rp,.rp *{visibility:visible}.rp{position:absolute;left:0;top:0;padding:0;max-width:none}.no-print{display:none!important}}
`;

interface Props {
  analysis: Analysis;
  doc: Doc;
  form: FormState;
  lu: LengthUnit;
  fps: number;
  video: { name: string; w: number; h: number; frames: number };
  onClose: () => void;
  onCsv: () => void;
  onSession: () => void;
}

export function ReportModal({ analysis: a, doc, form, lu, fps, video, onClose, onCsv, onSession }: Props) {
  const [title, setTitle] = useState("Rocket Flight Analysis");
  const fig = useRef<FigureHandle>(null);
  const body = useRef<HTMLDivElement>(null);
  const stem = video.name.replace(/\.[^.]+$/, "");
  const cal = doc.calibration;
  const u = a.unit === "m" ? lu : "px";
  const f = a.unit === "m" && lu !== "px" ? 1 / UNITS[lu] : 1;
  const m = parseFloat(form.mass), d = parseFloat(form.diameter), cd = parseFloat(form.cd) || 0.75;

  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);

  const calText = cal
    ? cal.source === "gravity"
      ? `The length scale was set from the known value of gravity (1 px = ${(calMPerPx(cal) * 1000).toPrecision(4)} mm, ±${(calRelUncertainty(cal, a.sigmaPx) * 100).toFixed(1)} %).`
      : `The length scale was calibrated from a reference of ${cal.length} ${cal.unit} spanning ${calLengthPx(cal).toFixed(1)} px, giving 1 px = ${(calMPerPx(cal) * 1000).toPrecision(4)} mm (±${(calRelUncertainty(cal, a.sigmaPx) * 100).toFixed(1)} %).`
    : "No length calibration was used; lengths are in pixels.";
  const modeText = {
    fixed: "x(t) = x₀ + vₓτ and y(t) = y₀ + v_yτ − ½gτ² with g fixed at 9.80665 m/s²",
    fit: "x(t) = x₀ + vₓτ and y(t) = y₀ + v_yτ − ½gτ² with g left free, giving an independent measurement of gravity",
    linear: "constant velocity, x(t) = x₀ + vₓτ and y(t) = y₀ + v_yτ (gravity not included)",
    "": "",
  }[a.mode];
  const cards = [
    ...(a.results.some((q) => q.id === "launchSpeed")
      ? [["Launch speed", "launchSpeed"], ["Launch angle", "launchAngle"]]
      : [["Speed at first tracked point", "speed"], ["Flight angle", "angle"]]),
    ["Predicted max height", "apogee"],
    ["Max height with drag", "apogeeDrag"], ["Measured g", "g"],
  ].map(([k, id]) => ({ k, h: headline(a, lu, id) })).filter((c) => c.h);
  const pts = Object.entries(doc.points).map(([fr, [x, y]]) => ({ frame: Number(fr), x, y })).sort((p, q) => p.frame - q.frame);

  const downloadHtml = () => {
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>body{margin:0;background:#fff}${REPORT_CSS}</style></head><body>${body.current!.outerHTML}</body></html>`;
    downloadText(html, `${stem}_report.html`, "text/html");
  };
  const downloadPng = async () => {
    const blob = await svgsToPng(fig.current!.svgs(), 2, 3);
    downloadBlob(blob, `${stem}_figure.png`);
  };
  const downloadSvg = () => {
    const svgs = fig.current!.svgs();
    svgs.forEach((s, i) => downloadText(new XMLSerializer().serializeToString(s), `${stem}_figure_${"abcd"[i]}.svg`, "image/svg+xml"));
  };

  const tool = "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium text-ink-100 ring-1 ring-ink-600 hover:bg-ink-700 transition";
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-ink-950/95 backdrop-blur" role="dialog" aria-modal="true" aria-label="Lab report">
      <style>{REPORT_CSS}</style>
      <div className="no-print flex flex-wrap items-center gap-2 border-b border-ink-800 bg-ink-900 px-4 py-2.5">
        <input
          value={title} onChange={(e) => setTitle(e.target.value)}
          className="min-w-[220px] flex-1 rounded-lg bg-ink-800 px-3 py-1.5 text-sm font-semibold text-ink-100 ring-1 ring-ink-700 focus:outline-none focus:ring-2 focus:ring-brand-500"
          aria-label="Report title"
        />
        <button className="inline-flex items-center gap-1.5 rounded-lg bg-brand-500 px-3 py-1.5 text-sm font-semibold text-ink-950 hover:bg-brand-400" onClick={() => window.print()}><Printer size={15} />Print / PDF</button>
        <button className={tool} onClick={downloadHtml}><Download size={15} />HTML</button>
        <button className={tool} onClick={() => void downloadPng()}><ImageIcon size={15} />Figure PNG</button>
        <button className={tool} onClick={downloadSvg}><ImageIcon size={15} />SVG</button>
        <button className={tool} onClick={onCsv}><Sheet size={15} />CSV</button>
        <button className={tool} onClick={onSession}><FileJson size={15} />Session</button>
        <button className="grid h-8 w-8 place-items-center rounded-lg text-ink-300 hover:bg-ink-700" onClick={onClose} title="Close (Esc)"><X size={17} /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto bg-ink-800/40 py-6">
        <div className="mx-auto max-w-[960px] overflow-hidden rounded-xl bg-white shadow-2xl">
          <div className="rp" ref={body}>
            <h1>{title}</h1>
            <div className="sub">Video analysis of <code>{video.name}</code> · {new Date().toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" })}</div>

            <h2>Key results</h2>
            <div className="cards">
              {cards.map((c) => (
                <div className="card" key={c.k}><div className="k">{c.k}</div><div className="v">{c.h!.text} {c.h!.unit}</div></div>
              ))}
            </div>
            <p className="note">Uncertainties are one standard deviation (68 % confidence) from Monte-Carlo propagation of click and calibration errors.</p>

            <h2>Figure</h2>
            <figure>
              <FigurePanels ref={fig} a={a} unit={lu} theme="paper" columns={2} className="fig" />
              <figcaption>
                <b>Figure 1.</b> (a) Measured trajectory with fitted path; dashed: extrapolation without air resistance
                {a.drag ? "; dotted: model with quadratic air drag" : ""}. (b) Height against time with 95 % confidence band.
                (c) Velocity components: points from frame-to-frame differences, lines from the fit. (d) Fit residuals
                compared with the click precision.
              </figcaption>
            </figure>

            <h2>Method</h2>
            <p>
              The video ({video.w}×{video.h} px, {fps} frames per second, {video.frames} frames) was stepped through frame by
              frame and the centre of the rocket was marked by hand in {a.nPoints} frames. {calText} The origin of the
              coordinate system was {doc.origin ? `the launch point marked in frame ${doc.origin.frame}` : "the first tracked point"};
              x points right and y points up, and time t is measured from the origin frame.
            </p>
            <p>
              The positions were fitted by least squares with {modeText}, where τ is the time since the first tracked point.
              Each click was given a precision of ±{a.sigmaPx} px. The uncertainty of every result was found by repeating the
              whole fit for 2000 randomly perturbed copies of the data (clicks and calibration). RMS fit residual
              = {a.residualRmsPx.toFixed(2)} px{a.chi2Red !== null ? `; reduced χ² = ${a.chi2Red.toFixed(2)}` : ""}.
              {a.sigmaEffPx > a.sigmaPx * 1.01 &&
                ` Because the points scatter more than the stated click precision, the precision was scaled up by √χ² to ±${a.sigmaEffPx.toFixed(1)} px before propagating uncertainties (Birge ratio), so the quoted errors are conservative.`}
            </p>
            <p>
              Predictions without drag use h<sub>max</sub> = y₀ + v<sub>y</sub>²/2g and the time at which y returns to zero.
              {m > 0 && ` Rocket mass ${m} g.`}
              {m > 0 && d > 0 && ` The drag model integrates m dv/dt = −½ρC_dA|v|v − mg (ρ = 1.225 kg/m³, C_d = ${cd}, d = ${d} mm) with a fourth-order Runge–Kutta method.`}
            </p>

            <h2>Results</h2>
            <table>
              <thead><tr><th>Quantity</th><th style={{ textAlign: "right" }}>Value</th><th style={{ textAlign: "right" }}>± 1σ</th><th>Unit</th><th>Note</th></tr></thead>
              <tbody>
                {buildSections(a, lu, cal).map((s) => [
                  <tr className="sec" key={s.title}><td colSpan={5}>{s.title}</td></tr>,
                  ...s.rows.map((r, i) => (
                    <tr key={s.title + i}>
                      <td>{r.label}</td><td className="n">{r.v}</td><td className="n">{r.s && `± ${r.s}`}</td>
                      <td>{r.unit}</td><td className="note">{r.note}</td>
                    </tr>
                  )),
                ])}
              </tbody>
            </table>

            <h2>Measured data</h2>
            <table>
              <thead><tr><th>Frame</th><th style={{ textAlign: "right" }}>t (s)</th><th style={{ textAlign: "right" }}>x ({u})</th><th style={{ textAlign: "right" }}>y ({u})</th><th style={{ textAlign: "right" }}>x, y in image (px)</th></tr></thead>
              <tbody>
                {pts.map((p, i) => (
                  <tr key={p.frame}>
                    <td>{p.frame}</td><td className="n">{a.t[i].toFixed(4)}</td>
                    <td className="n">{(a.x[i] * f).toPrecision(4)}</td><td className="n">{(a.y[i] * f).toPrecision(4)}</td>
                    <td className="n">{p.x.toFixed(1)}, {p.y.toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <h2>Assumptions and limitations</h2>
            <ul>
              <li>The camera is assumed to be still and to view the flight side-on. Frames where the camera pans or zooms cannot be measured.</li>
              <li>The calibration reference must be at the same distance from the camera as the rocket; otherwise perspective changes the scale.</li>
              <li>Motion blur spreads the rocket over many pixels; the centre of the blur marks its position at mid-exposure.</li>
              <li>Frame times assume a constant frame rate. Phone cameras use a rolling shutter, which can slightly skew fast objects.</li>
              <li>Extrapolations far beyond the tracked section are model predictions, not measurements; walls, ceilings and wind are ignored.</li>
              {a.drag && <li>The drag model assumes a constant drag coefficient, still air and no spin or tumbling.</li>}
            </ul>

            <h2>Reproducibility</h2>
            <p className="note">Physics Stats (browser) · Monte-Carlo samples 2000 · random seed 12345 · analysis runs entirely on the user’s device.</p>
          </div>
        </div>
      </div>
    </div>
  );
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

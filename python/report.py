"""
report.py - figures, CSV data export and the HTML lab report.
"""

from __future__ import annotations

import base64
import csv
import datetime as _dt
import html
import io
import math
import platform

import numpy as np
import matplotlib
from matplotlib.figure import Figure

from physics import UNITS, Analysis, convert, round_sig

# ----------------------------------------------------------------------
# Styles
# ----------------------------------------------------------------------
STYLES = {
    "paper": dict(bg="#ffffff", fg="#1a1a1a", grid="#d9d9d9", data="#1f4e9c",
                  fit="#d1495b", drag="#e09f3e", band="#d1495b", vx="#2a9d8f",
                  vy="#1f4e9c", muted="#6b6b6b"),
    "dark": dict(bg="#1e2228", fg="#e6e6e6", grid="#3a414b", data="#7cc4ff",
                 fit="#ff7b8a", drag="#ffc061", band="#ff7b8a", vx="#5fd3b8",
                 vy="#7cc4ff", muted="#9aa4b1"),
}


def _factor(unit):
    """Multiply base values (m) by this to get `unit`.  px stays px."""
    return 1.0 if unit == "px" else 1.0 / UNITS[unit]


def _style_axes(ax, c):
    ax.set_facecolor(c["bg"])
    for s in ax.spines.values():
        s.set_color(c["muted"])
    ax.tick_params(colors=c["fg"], labelsize=8)
    ax.xaxis.label.set_color(c["fg"])
    ax.yaxis.label.set_color(c["fg"])
    ax.title.set_color(c["fg"])
    ax.grid(True, color=c["grid"], lw=0.6, alpha=0.8)


def _curve_end(a: Analysis):
    """Time to draw fitted curves until (predicted landing, if sensible)."""
    t_last = a.t[-1]
    q = a.results.get("Predicted landing time (no drag)")
    if q is not None and np.isfinite(q.value) and q.value > t_last:
        span = max(t_last - a.t[0], 1e-3)
        return min(q.value, t_last + 60 * span)
    return t_last


def draw_figure(fig: Figure, a: Analysis | None, unit: str, style="paper",
                title=None):
    """Draw the 4-panel analysis figure onto an existing Figure."""
    c = STYLES[style]
    fig.clear()
    fig.set_facecolor(c["bg"])
    if a is None or not a.ok:
        ax = fig.add_subplot(111)
        _style_axes(ax, c)
        ax.set_xticks([]); ax.set_yticks([])
        ax.text(0.5, 0.5, a.message if a else "Open a video to begin",
                ha="center", va="center", color=c["muted"], fontsize=11,
                transform=ax.transAxes, wrap=True)
        return fig

    f = _factor(unit) if a.unit == "m" else 1.0
    u = unit if a.unit == "m" else "px"
    axs = fig.subplots(2, 2)
    for ax in axs.flat:
        _style_axes(ax, c)
    (ax1, ax2), (ax3, ax4) = axs

    t_end = _curve_end(a)
    tt_data = np.linspace(a.t0, a.t[-1], 100)
    tt_full = np.linspace(a.t0, t_end, 400)
    fx, fy = a.curve(tt_full)
    dx, dy = a.curve(tt_data)
    sp = a.sigma_pos * f
    ms = 4

    # (a) trajectory -------------------------------------------------
    ax1.plot(fx * f, fy * f, "--", color=c["fit"], lw=1.2,
             label="fit, extrapolated (no drag)")
    ax1.plot(dx * f, dy * f, "-", color=c["fit"], lw=2, label="fit")
    if a.drag is not None:
        ax1.plot(a.drag["x"] * f, a.drag["y"] * f, ":", color=c["drag"], lw=2,
                 label="model with air drag")
    ax1.errorbar(a.x * f, a.y * f, xerr=sp, yerr=sp, fmt="o", ms=ms,
                 color=c["data"], ecolor=c["data"], elinewidth=1, capsize=2,
                 label="measured", zorder=5)
    ax1.plot(0, 0, marker="^", color=c["fg"], ms=7, ls="none", label="origin")
    apo = a.results.get("Predicted max height (no drag)")
    if apo is not None and np.isfinite(apo.value):
        tap = a.results["Time to max height"].value
        xa, ya = a.curve(np.array([tap]))
        ax1.plot(xa * f, ya * f, "*", color=c["fit"], ms=11)
    ax1.set_xlabel(f"Horizontal position x ({u})")
    ax1.set_ylabel(f"Height y ({u})")
    ax1.set_title("(a) Trajectory", fontsize=10, loc="left", color=c["fg"])
    ax1.set_aspect("equal", adjustable="datalim")
    leg = ax1.legend(fontsize=7, loc="best", framealpha=0.85)
    leg.get_frame().set_facecolor(c["bg"])
    for txt in leg.get_texts():
        txt.set_color(c["fg"])

    # (b) height vs time ---------------------------------------------
    if a.samples and len(a.samples.get("y0", [])) > 10:
        lo, hi = a.band(tt_full, "y")
        ax2.fill_between(tt_full, lo * f, hi * f, color=c["band"], alpha=0.18,
                         lw=0, label="95 % band")
    ax2.plot(tt_full, fy * f, "--", color=c["fit"], lw=1.2)
    ax2.plot(tt_data, dy * f, "-", color=c["fit"], lw=2, label="fit")
    if a.drag is not None:
        ax2.plot(a.drag["t"], a.drag["y"] * f, ":", color=c["drag"], lw=2,
                 label="with drag")
    ax2.errorbar(a.t, a.y * f, yerr=sp, fmt="o", ms=ms, color=c["data"],
                 elinewidth=1, capsize=2, label="measured", zorder=5)
    ax2.set_xlabel("Time t (s)")
    ax2.set_ylabel(f"Height y ({u})")
    ax2.set_title("(b) Height vs time", fontsize=10, loc="left", color=c["fg"])
    leg = ax2.legend(fontsize=7, loc="best", framealpha=0.85)
    leg.get_frame().set_facecolor(c["bg"])
    for txt in leg.get_texts():
        txt.set_color(c["fg"])

    # (c) velocity vs time -------------------------------------------
    pad = max((a.t[-1] - a.t[0]) * 0.1, 1e-3)
    tv = np.linspace(a.t0 - pad, a.t[-1] + pad, 50)
    vxf, vyf = a.velocity(tv)
    ax3.plot(tv, vxf * f, "-", color=c["vx"], lw=1.5, label="vx fit")
    ax3.plot(tv, vyf * f, "-", color=c["vy"], lw=1.5, label="vy fit")
    if len(a.t_mid):
        ax3.errorbar(a.t_mid, a.vx_fd * f, yerr=a.sigma_v_fd * f, fmt="s",
                     ms=ms, color=c["vx"], elinewidth=1, capsize=2,
                     label="vx frame-to-frame")
        ax3.errorbar(a.t_mid, a.vy_fd * f, yerr=a.sigma_v_fd * f, fmt="o",
                     ms=ms, color=c["vy"], elinewidth=1, capsize=2,
                     label="vy frame-to-frame")
    ax3.axhline(0, color=c["muted"], lw=0.8)
    ax3.set_xlabel("Time t (s)")
    ax3.set_ylabel(f"Velocity ({u}/s)")
    ax3.set_title("(c) Velocity components", fontsize=10, loc="left", color=c["fg"])
    leg = ax3.legend(fontsize=7, loc="best", framealpha=0.85)
    leg.get_frame().set_facecolor(c["bg"])
    for txt in leg.get_texts():
        txt.set_color(c["fg"])

    # (d) residuals ------------------------------------------------------
    px_per_base = a.meta.get("px_per_unit", 1.0)
    rx = (a.x - a.curve(a.t)[0]) * px_per_base
    ry = (a.y - a.curve(a.t)[1]) * px_per_base
    s_px = _sigma_px(a)
    s_eff = a.meta.get("sigma_eff_px", s_px)
    ax4.axhspan(-s_px, s_px, color=c["muted"], alpha=0.15, lw=0,
                label=f"±{s_px:g} px stated click precision")
    if s_eff > s_px * 1.01:
        for sgn in (-1, 1):
            ax4.axhline(sgn * s_eff, color=c["muted"], lw=0.8, ls="--",
                        label=f"±{s_eff:.1f} px scatter used" if sgn > 0 else None)
    ax4.axhline(0, color=c["muted"], lw=0.8)
    ax4.plot(a.t, rx, "s", ms=ms, color=c["vx"], label="x residual")
    ax4.plot(a.t, ry, "o", ms=ms, color=c["vy"], label="y residual")
    ax4.set_xlabel("Time t (s)")
    ax4.set_ylabel("Data − fit (px)")
    ax4.set_title("(d) Fit residuals", fontsize=10, loc="left", color=c["fg"])
    lim = max(3 * s_px, 1.5 * s_eff, np.max(np.abs(np.concatenate([rx, ry]))) * 1.3)
    ax4.set_ylim(-lim, lim)
    leg = ax4.legend(fontsize=7, loc="best", framealpha=0.85)
    leg.get_frame().set_facecolor(c["bg"])
    for txt in leg.get_texts():
        txt.set_color(c["fg"])

    if title:
        fig.suptitle(title, color=c["fg"], fontsize=11, fontweight="bold")
    fig.tight_layout(rect=(0, 0, 1, 0.965 if title else 1), h_pad=2.0)
    return fig


def _sigma_px(a: Analysis):
    return a.meta.get("sigma_px", 2.0)


def save_figure(path, a, unit, title=None):
    fig = Figure(figsize=(10, 7.5), dpi=100)
    draw_figure(fig, a, unit, "paper", title)
    fig.savefig(path, dpi=300, facecolor="white")
    return path


def figure_png_bytes(a, unit, title=None, dpi=160):
    fig = Figure(figsize=(10, 7.5), dpi=100)
    draw_figure(fig, a, unit, "paper", title)
    buf = io.BytesIO()
    fig.savefig(buf, format="png", dpi=dpi, facecolor="white")
    return buf.getvalue()


# ----------------------------------------------------------------------
# Results table helpers
# ----------------------------------------------------------------------
def result_rows(a: Analysis, unit, extra=None):
    """[(name, value_str, sigma_str, unit_str, note)] for display/export."""
    rows = []
    for name, q in (extra or []):
        rows.append((name, q[0], q[1], q[2], q[3] if len(q) > 3 else ""))
    if a is None or not a.ok:
        return rows
    lu = unit if a.unit == "m" else "px"
    for name, q in a.results.items():
        v, s, lab = convert(q, lu)
        vs, ss = round_sig(v, s)
        rows.append((name, vs, ss, lab, q.note))
        if name in ("Launch speed", "Speed at first point") and a.unit == "m":
            for k, fac in (("km/h", 3.6), ("mph", 2.236936)):
                vs, ss = round_sig(q.value * fac, q.sigma * fac if q.sigma else None)
                rows.append(("", vs, ss, k, ""))
    return rows


# ----------------------------------------------------------------------
# CSV
# ----------------------------------------------------------------------
def save_csv(path, a: Analysis, points, unit, header_lines=()):
    f = _factor(unit) if a.unit == "m" else 1.0
    u = unit if a.unit == "m" else "px"
    pts = sorted(points)
    fx, fy = a.curve(a.t)
    with open(path, "w", newline="", encoding="utf-8") as fh:
        for line in header_lines:
            fh.write(f"# {line}\n")
        w = csv.writer(fh)
        w.writerow(["frame", "t_s", "x_img_px", "y_img_px",
                    f"x_{u}", f"y_{u}", f"fit_x_{u}", f"fit_y_{u}",
                    f"resid_x_{u}", f"resid_y_{u}"])
        for i, p in enumerate(pts):
            w.writerow([p[0], f"{a.t[i]:.5f}", f"{p[1]:.2f}", f"{p[2]:.2f}",
                        f"{a.x[i] * f:.6g}", f"{a.y[i] * f:.6g}",
                        f"{fx[i] * f:.6g}", f"{fy[i] * f:.6g}",
                        f"{(a.x[i] - fx[i]) * f:.4g}", f"{(a.y[i] - fy[i]) * f:.4g}"])
    return path


# ----------------------------------------------------------------------
# HTML report
# ----------------------------------------------------------------------
CSS = """
body{font-family:Georgia,'Times New Roman',serif;max-width:900px;margin:40px auto;
padding:0 20px;color:#1a1a1a;line-height:1.55}
h1{font-size:28px;margin-bottom:4px} h2{border-bottom:1px solid #ccc;padding-bottom:4px;
margin-top:36px;font-size:20px} .sub{color:#666;font-size:14px}
.cards{display:flex;flex-wrap:wrap;gap:12px;margin:20px 0}
.card{flex:1 1 180px;border:1px solid #ddd;border-radius:8px;padding:12px 14px;background:#fafafa}
.card .k{font-size:12px;color:#666;text-transform:uppercase;letter-spacing:.05em;
font-family:Arial,sans-serif} .card .v{font-size:22px;font-weight:bold;margin-top:4px}
table{border-collapse:collapse;width:100%;font-size:14px;font-family:Arial,sans-serif}
th,td{border-bottom:1px solid #e3e3e3;padding:6px 8px;text-align:left}
th{background:#f3f3f3} td.num{text-align:right;font-variant-numeric:tabular-nums}
figure{margin:20px 0} figure img{width:100%} figcaption{font-size:13px;color:#555}
.note{color:#777;font-size:12px} code{background:#f3f3f3;padding:1px 4px}
"""


def html_report(path, a: Analysis, ctx: dict):
    """ctx: video, fps, size, frames, calibration (str), scale_str, origin,
    sigma_px, mode, mc, unit, rocket(str), points(list), title, extra_rows"""
    unit = ctx["unit"]
    title = ctx.get("title") or "Rocket Flight Analysis"
    png = figure_png_bytes(a, unit, title=None)
    img64 = base64.b64encode(png).decode()
    rows = result_rows(a, unit, ctx.get("extra_rows"))
    E = html.escape

    def card(k, name):
        q = a.results.get(name)
        if q is None:
            return ""
        lu = unit if a.unit == "m" else "px"
        v, s, lab = convert(q, lu)
        vs, ss = round_sig(v, s)
        pm = f" ± {ss}" if ss else ""
        return (f'<div class="card"><div class="k">{E(k)}</div>'
                f'<div class="v">{vs}{pm} {E(lab)}</div></div>')

    first = ([card("Launch speed", "Launch speed"),
              card("Launch angle", "Launch angle (from horizontal)")]
             if "Launch speed" in a.results else
             [card("Speed at first tracked point", "Speed at first point"),
              card("Flight angle", "Flight angle (from horizontal)")])
    cards = "".join(first + [
        card("Predicted max height", "Predicted max height (no drag)"),
        card("Predicted max height (drag)", "Predicted max height (with drag)"),
        card("Measured g", "Measured gravity g"),
    ])

    trs = "".join(
        f"<tr><td>{E(n)}</td><td class='num'>{E(v)}</td>"
        f"<td class='num'>{('± ' + E(s)) if s else ''}</td><td>{E(u)}</td>"
        f"<td class='note'>{E(note)}</td></tr>"
        for n, v, s, u, note in rows)

    f = _factor(unit) if a.unit == "m" else 1.0
    lu = unit if a.unit == "m" else "px"
    data_rows = "".join(
        f"<tr><td class='num'>{p[0]}</td><td class='num'>{a.t[i]:.4f}</td>"
        f"<td class='num'>{a.x[i] * f:.4g}</td><td class='num'>{a.y[i] * f:.4g}</td></tr>"
        for i, p in enumerate(sorted(ctx["points"])))

    mode_txt = {
        "fixed": "x(t) = x₀ + vₓτ and y(t) = y₀ + v_yτ − ½gτ² with g fixed at "
                 "9.80665 m/s²",
        "fit": "x(t) = x₀ + vₓτ and y(t) = y₀ + v_yτ − ½gτ² with g left free "
               "(gives an independent measurement of gravity)",
        "linear": "constant velocity x(t) = x₀ + vₓτ, y(t) = y₀ + v_yτ "
                  "(gravity not included)",
    }[a.mode]
    chi = (f"; reduced χ² = {a.chi2_red:.2f}" if a.chi2_red is not None else "")
    s_eff = a.meta.get("sigma_eff_px", ctx["sigma_px"])
    scaled = (f" Because the points scatter more than the stated click "
              f"precision (χ² &gt; 1), the precision was scaled up by √χ² to "
              f"±{s_eff:.1f} px before propagating uncertainties (Birge ratio), "
              f"so the quoted errors are conservative."
              if s_eff > ctx["sigma_px"] * 1.01 else "")

    doc = f"""<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{E(title)}</title><style>{CSS}</style></head><body>
<h1>{E(title)}</h1>
<div class="sub">Video analysis of <code>{E(ctx['video'])}</code> ·
generated {_dt.datetime.now():%d %B %Y, %H:%M}</div>

<h2>Key results</h2>
<div class="cards">{cards}</div>
<p class="note">Uncertainties are one standard deviation (68 % confidence),
from Monte-Carlo propagation of click and calibration errors.</p>

<h2>Figure</h2>
<figure><img src="data:image/png;base64,{img64}" alt="analysis figure">
<figcaption><b>Figure 1.</b> (a) Measured trajectory with fitted path; dashed:
extrapolation without air resistance{'; dotted: model with quadratic air drag' if a.drag is not None else ''}.
(b) Height against time with 95 % confidence band. (c) Velocity components:
points from frame-to-frame differences, lines from the fit. (d) Fit residuals
compared with the estimated click precision.</figcaption></figure>

<h2>Method</h2>
<p>The video ({E(ctx['size'])}, {ctx['fps']:.3f} frames per second,
{ctx['frames']} frames) was stepped through frame by frame and the centre of
the rocket was marked by hand in {a.n_points} frames. {E(ctx['calibration'])}
The origin of the coordinate system was {E(ctx['origin'])}; x points right
and y points up. Time t is measured from the origin frame.</p>
<p>The positions were fitted by least squares with {mode_txt}, where
τ is the time since the first tracked point. Each click was given a
precision of ±{ctx['sigma_px']:g} px. Uncertainties of every result were found
by repeating the whole fit for {ctx['mc']} randomly perturbed copies of the
data (clicks and calibration). RMS fit residual =
{a.residual_rms_px:.2f} px{chi}.{scaled}</p>
<p>Predictions without drag use the projectile equations
h<sub>max</sub> = y₀ + v<sub>y</sub>²/2g and the landing time where y = 0.
{E(ctx.get('rocket', ''))}</p>

<h2>Results</h2>
<table><tr><th>Quantity</th><th>Value</th><th>Uncertainty</th><th>Unit</th><th>Note</th></tr>
{trs}</table>

<h2>Measured data</h2>
<table><tr><th>Frame</th><th>t (s)</th><th>x ({lu})</th><th>y ({lu})</th></tr>
{data_rows}</table>

<h2>Assumptions and limitations</h2>
<ul>
<li>The camera is assumed not to move, and to look at the flight side-on
(perpendicular to the plane of motion). Panning or zooming invalidates the
measurement for those frames.</li>
<li>The calibration object must be at the same distance from the camera as
the rocket; otherwise perspective changes the scale.</li>
<li>Motion blur spreads the rocket over many pixels; the centre of the blur
marks its position at the middle of the exposure.</li>
<li>Frame timing is taken from the video file (constant frame rate assumed).
Phone cameras use a rolling shutter, which can slightly skew fast objects.</li>
<li>Extrapolations far beyond the tracked section are model predictions, not
measurements; walls, ceilings and wind are not included.</li>
{'<li>The drag model assumes a constant drag coefficient, still air of density 1.225 kg/m³ and no spin or tumbling.</li>' if a.drag is not None else ''}
</ul>

<h2>Reproducibility</h2>
<p class="note">Rocket Tracker · Python {platform.python_version()} ·
NumPy {np.__version__} · Matplotlib {matplotlib.__version__} ·
Monte-Carlo samples {ctx['mc']} · random seed {ctx.get('seed', '')}.</p>
</body></html>"""
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(doc)
    return path

"""
physics.py - measurement and flight-physics engine for Rocket Tracker.

Everything in here is plain math (NumPy only) so it can be tested on its own.

Coordinate system
-----------------
* Points are clicked in image pixels (x right, y DOWN).
* The analysis converts them to a physics frame: origin at the chosen origin
  point (usually the launch pad), x to the right, y UP.
* With a calibration the pixels are turned into metres; without one every
  length stays in pixels.

Model
-----
After the rocket leaves the launcher it is a projectile.  Over the short time
it is visible, its path is fitted with

    x(tau) = x0 + vx * tau
    y(tau) = y0 + vy * tau - 1/2 g tau^2           (tau = t - t_first)

by least squares.  g is either fixed at 9.81 m/s^2 (needs a calibration) or
fitted from the data (needs >= 4 points), which gives an independent check of
the calibration.

Uncertainty
-----------
Each click is assumed to have a random error of `sigma_px` pixels, and the
calibration has its own error from the two calibration clicks.  Uncertainties
are found by Monte-Carlo propagation: the clicks and the scale are randomly
perturbed thousands of times, every perturbed data set is re-fitted, and the
spread (standard deviation) of each result is reported.  This works for
non-linear results such as the apogee, range and drag-model predictions too.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field, asdict

import numpy as np

G0 = 9.80665          # standard gravity, m/s^2
RHO_AIR = 1.225       # sea-level air density, kg/m^3

# metres per unit
UNITS = {"m": 1.0, "cm": 0.01, "mm": 0.001, "in": 0.0254, "ft": 0.3048}


# ----------------------------------------------------------------------
# Calibration
# ----------------------------------------------------------------------
@dataclass
class Calibration:
    """Two clicked points a known real distance apart."""
    p1: tuple
    p2: tuple
    length: float          # real distance in `unit`
    unit: str = "m"

    @property
    def length_px(self) -> float:
        return math.dist(self.p1, self.p2)

    @property
    def m_per_px(self) -> float:
        return self.length * UNITS[self.unit] / self.length_px

    def rel_uncertainty(self, sigma_px: float) -> float:
        """Relative scale error from the two calibration clicks
        (each end off by sigma_px -> length off by sqrt(2)*sigma_px).
        A calibration made from gravity carries its own error instead."""
        override = getattr(self, "rel_override", None)
        if override:
            return override
        return math.sqrt(2) * sigma_px / self.length_px

    def to_dict(self):
        return asdict(self)

    @staticmethod
    def from_dict(d):
        return Calibration(tuple(d["p1"]), tuple(d["p2"]), d["length"], d["unit"])


@dataclass
class RocketProps:
    mass_kg: float | None = None       # for energy / momentum / drag
    diameter_m: float | None = None    # for the drag model
    cd: float = 0.75                   # drag coefficient (typical model rocket)


@dataclass
class Settings:
    fps: float = 30.0
    sigma_px: float = 2.0              # click precision, pixels (1 sigma)
    gravity_mode: str = "auto"         # "auto" | "fixed" | "fit"
    g: float = G0
    mc_samples: int = 2000
    seed: int = 12345


# ----------------------------------------------------------------------
# Least squares
# ----------------------------------------------------------------------
def _design(tau, quadratic):
    cols = [np.ones_like(tau), tau]
    if quadratic:
        cols.append(-0.5 * tau ** 2)
    return np.column_stack(cols)


def _solve(A, Y):
    """Least-squares solution for one or many right-hand sides (columns)."""
    pinv = np.linalg.pinv(A)
    return pinv @ Y


# ----------------------------------------------------------------------
# Result container
# ----------------------------------------------------------------------
@dataclass
class Quantity:
    value: float
    sigma: float | None = None
    kind: str = ""          # "length", "speed", "accel", "time", "angle", ...
    note: str = ""


@dataclass
class Analysis:
    ok: bool = False
    message: str = ""
    unit: str = "px"                   # base length unit: "px" or "m"
    mode: str = ""                     # fit mode actually used
    n_points: int = 0
    # per-point data (physics frame, base units)
    t: np.ndarray = field(default_factory=lambda: np.zeros(0))
    x: np.ndarray = field(default_factory=lambda: np.zeros(0))
    y: np.ndarray = field(default_factory=lambda: np.zeros(0))
    sigma_pos: float = 0.0
    # finite-difference velocities at mid-points
    t_mid: np.ndarray = field(default_factory=lambda: np.zeros(0))
    vx_fd: np.ndarray = field(default_factory=lambda: np.zeros(0))
    vy_fd: np.ndarray = field(default_factory=lambda: np.zeros(0))
    sigma_v_fd: np.ndarray = field(default_factory=lambda: np.zeros(0))
    # fit
    t0: float = 0.0                    # time of first fitted point
    params: dict = field(default_factory=dict)      # x0 vx y0 vy g (base units)
    samples: dict = field(default_factory=dict)     # MC samples of params
    residual_rms_px: float = 0.0
    chi2_red: float | None = None
    results: dict = field(default_factory=dict)     # name -> Quantity
    drag: dict | None = None                        # drag-model trajectory
    meta: dict = field(default_factory=dict)        # sigma_px, px_per_unit

    # -- fitted curves ------------------------------------------------
    def curve(self, t):
        p = self.params
        tau = np.asarray(t) - self.t0
        return (p["x0"] + p["vx"] * tau,
                p["y0"] + p["vy"] * tau - 0.5 * p["g"] * tau ** 2)

    def velocity(self, t):
        p = self.params
        tau = np.asarray(t) - self.t0
        return np.full_like(tau, p["vx"], dtype=float), p["vy"] - p["g"] * tau

    def band(self, t, which="y", level=0.95):
        """Lower/upper confidence band of the fitted position."""
        s = self.samples
        tau = np.asarray(t)[:, None] - self.t0
        if which == "y":
            vals = s["y0"][None] + s["vy"][None] * tau - 0.5 * s["g"][None] * tau ** 2
        else:
            vals = s["x0"][None] + s["vx"][None] * tau
        lo = (1 - level) / 2 * 100
        return np.percentile(vals, lo, axis=1), np.percentile(vals, 100 - lo, axis=1)


# ----------------------------------------------------------------------
# Main analysis
# ----------------------------------------------------------------------
def analyze(points, origin=None, calibration: Calibration | None = None,
            settings: Settings | None = None, rocket: RocketProps | None = None,
            output="m") -> Analysis:
    """
    points      : list of (frame, x_px, y_px) clicked on the rocket in flight
    origin      : (frame, x_px, y_px) of the launch point, or None
                  (then the first point is the origin)
    calibration : Calibration or None (results in pixels)
    output      : "m" for real units (needs calibration) or "px"
    """
    st = settings or Settings()
    rk = rocket or RocketProps()
    res = Analysis()

    pts = sorted(points)
    if len(pts) < 2:
        res.message = "Click the rocket in at least 2 frames to start the analysis."
        return res

    frames = np.array([p[0] for p in pts], float)
    xp = np.array([p[1] for p in pts], float)
    yp = np.array([p[2] for p in pts], float)
    org = origin if origin is not None else pts[0]
    t_origin = org[0] / st.fps
    t = frames / st.fps - t_origin
    X = xp - org[1]                     # px, right
    Y = -(yp - org[2])                  # px, up
    n = len(pts)

    calibrated = calibration is not None
    use_m = calibrated and output == "m"
    scale = calibration.m_per_px if calibrated else 1.0
    rel_s = calibration.rel_uncertainty(st.sigma_px) if calibrated else 0.0
    out_scale = scale if use_m else 1.0
    res.unit = "m" if use_m else "px"
    res.n_points = n

    # ---- choose the fit model ---------------------------------------
    mode = st.gravity_mode
    if mode == "auto":
        mode = "fixed" if calibrated else ("fit" if n >= 4 else "linear")
        if calibrated and n >= 6:
            mode = "fit"
    if mode == "fixed" and not calibrated:
        mode = "fit" if n >= 4 else "linear"
    if mode == "fit" and n < 3:
        mode = "fixed" if calibrated else "linear"
    res.mode = mode

    t0 = t[0]
    tau = t - t0
    quadratic = mode == "fit"
    A_y = _design(tau, quadratic)
    A_x = _design(tau, False)

    g_px = st.g / scale

    def fit(Xc, Yc, gpx):
        """Least-squares fit of many data columns at once."""
        bx = _solve(A_x, Xc)
        if mode == "fixed":
            by = _solve(A_y, Yc + 0.5 * gpx[None] * tau[:, None] ** 2)
            gk = gpx
        elif mode == "fit":
            by = _solve(A_y, Yc)
            gk = by[2]
        else:
            by = _solve(A_y, Yc)
            gk = np.zeros(Xc.shape[1])
        return bx, by, gk

    # ---- nominal fit and its quality (pixels) -------------------------
    bx, by, gk = fit(X[:, None], Y[:, None], np.array([g_px]))
    fx = bx[0, 0] + bx[1, 0] * tau
    fy = by[0, 0] + by[1, 0] * tau - 0.5 * gk[0] * tau ** 2
    r = np.concatenate([X - fx, Y - fy])
    res.residual_rms_px = float(np.sqrt(np.mean(r ** 2)))
    dof = 2 * n - (2 + A_y.shape[1])
    res.chi2_red = float(np.sum(r ** 2) / st.sigma_px ** 2 / dof) if dof > 0 else None
    # If the points scatter more than the stated click precision, the
    # precision was too optimistic: scale it up by sqrt(chi2_red)
    # (Birge ratio) so the uncertainties stay honest.
    sigma_eff = st.sigma_px
    if res.chi2_red is not None and res.chi2_red > 1:
        sigma_eff = st.sigma_px * math.sqrt(res.chi2_red)

    # ---- Monte-Carlo propagation -------------------------------------
    rng = np.random.default_rng(st.seed)
    N = st.mc_samples
    Xs = np.column_stack([X, X[:, None] + rng.normal(0, sigma_eff, (n, N))])
    Ys = np.column_stack([Y, Y[:, None] + rng.normal(0, sigma_eff, (n, N))])
    # column 0 = the unperturbed data (nominal result)
    scale_k = scale * np.concatenate([[1.0], 1 + rng.normal(0, rel_s, N)])
    g_px_k = st.g / scale_k                 # gravity in px/s^2 for each sample
    bx, by, g_k = fit(Xs, Ys, g_px_k)

    conv = scale_k if use_m else np.ones(N + 1)     # px -> output units
    P = {
        "x0": bx[0] * conv, "vx": bx[1] * conv,
        "y0": by[0] * conv, "vy": by[1] * conv,
        "g": g_k * conv,
    }

    res.t, res.x, res.y = t, X * out_scale, Y * out_scale
    res.sigma_pos = sigma_eff * out_scale
    res.meta = {"sigma_px": st.sigma_px, "sigma_eff_px": sigma_eff,
                "px_per_unit": 1.0 / out_scale}
    res.t0 = t0
    res.params = {k: float(v[0]) for k, v in P.items()}
    res.samples = {k: v[1:] for k, v in P.items()}

    # finite-difference velocities (for plotting the raw data)
    dt = np.diff(t)
    good = dt > 0
    res.t_mid = (t[:-1] + dt / 2)[good]
    res.vx_fd = (np.diff(res.x) / dt)[good]
    res.vy_fd = (np.diff(res.y) / dt)[good]
    res.sigma_v_fd = (math.sqrt(2) * res.sigma_pos / dt)[good]

    # ---- derived quantities, computed for every MC sample -------------
    Q = {}

    def add(name, arr, kind, note=""):
        arr = np.asarray(arr, float)
        nom = float(arr[0])
        smp = arr[1:]
        smp = smp[np.isfinite(smp)]
        sig = float(np.std(smp)) if smp.size > 10 and np.isfinite(nom) else None
        if sig is not None and sig <= 1e-9 * max(abs(nom), 1e-300):
            sig = None                     # exact quantity, no uncertainty
        Q[name] = Quantity(nom, sig, kind, note)

    vx, vy, g = P["vx"], P["vy"], P["g"]
    speed = np.hypot(vx, vy)
    if origin is not None and mode != "linear" and t0 > 0:
        # the fit extrapolated back to the launch (origin) frame
        vy_l = vy + g * t0
        add("Launch speed", np.hypot(vx, vy_l), "speed",
            "fit extrapolated back to the origin frame")
        add("Launch angle (from horizontal)", np.degrees(np.arctan2(vy_l, vx)), "angle")
    add("Speed at first point", speed, "speed")
    add("Horizontal velocity", vx, "speed")
    add("Vertical velocity", vy, "speed")
    add("Flight angle (from horizontal)", np.degrees(np.arctan2(vy, vx)), "angle")
    add("Tilt from vertical", np.degrees(np.arctan2(np.abs(vx), vy)), "angle")
    if mode == "fit":
        add("Measured gravity g", g, "accel",
            "fitted from the curve of the path")
    if calibrated and mode == "fit" and use_m:
        add("g error vs 9.81", (g - st.g) / st.g * 100, "percent")

    # max observed
    add("Max height seen", np.max(Ys, axis=0) * conv, "length")
    add("Time span tracked", np.full(N + 1, t[-1] - t[0]), "time")
    if n >= 2:
        disp = np.hypot(Xs[-1] - Xs[0], Ys[-1] - Ys[0]) * conv
        add("Average speed (first->last)", disp / (t[-1] - t[0]), "speed")

    if mode != "linear":
        with np.errstate(invalid="ignore", divide="ignore"):
            y0 = P["y0"]
            rising = vy > 0
            t_up = np.where(rising, vy / g, 0.0)
            apogee = y0 + np.where(rising, vy ** 2 / (2 * g), 0.0)
            disc = vy ** 2 + 2 * g * y0
            tau_land = (vy + np.sqrt(np.where(disc > 0, disc, np.nan))) / g
            rng_x = P["x0"] + vx * tau_land
        add("Predicted max height (no drag)", apogee, "length",
            "y0 + vy^2 / 2g")
        add("Time to max height", t0 + t_up, "time", "from origin frame")
        add("Predicted landing time (no drag)", t0 + tau_land, "time",
            "back to origin height")
        add("Predicted range (no drag)", rng_x, "length")

    # ---- needs mass ----------------------------------------------------
    if use_m and rk.mass_kg:
        m = rk.mass_kg
        add("Momentum p = m v", m * speed, "momentum")
        add("Kinetic energy (1/2 m v^2)", 0.5 * m * speed ** 2, "energy")
        if mode != "linear":
            add("Potential energy at max height (m g h)",
                m * g * apogee, "energy")
        if origin is not None and t0 > 0:
            # rocket was at rest at the origin frame and moving by t0,
            # so the push lasted at most t0 -> average force at least m v / t0
            add("Avg launch force (lower bound)",
                m * speed / t0, "force",
                f"push lasted <= {t0 * 1000:.0f} ms")

    # ---- drag model -----------------------------------------------------
    if (use_m and rk.mass_kg and rk.diameter_m and mode != "linear"):
        k = RHO_AIR * rk.cd * math.pi * (rk.diameter_m / 2) ** 2 / (2 * rk.mass_kg)
        nsim = min(400, N)
        idx = np.concatenate([[0], 1 + np.arange(nsim)])
        sim = simulate_drag(P["x0"][idx], P["y0"][idx], vx[idx], vy[idx],
                            g[idx], k)
        add("Predicted max height (with drag)", sim["apogee"], "length",
            f"Cd={rk.cd}, d={rk.diameter_m * 1000:.0f} mm")
        add("Predicted range (with drag)", sim["range"], "length")
        add("Predicted landing time (with drag)", t0 + sim["t_land"], "time")
        add("Terminal velocity", np.full(nsim + 1, math.sqrt(st.g / k)),
            "speed", "sqrt(g/k)")
        res.drag = {"t": t0 + sim["path_t"], "x": sim["path_x"],
                    "y": sim["path_y"], "k": k}

    res.results = Q
    res.ok = True
    res.message = {
        "fixed": "Fit: straight-line x, parabola in y with g = 9.81 m/s^2.",
        "fit": "Fit: straight-line x, parabola in y with g fitted from the data.",
        "linear": "Fit: constant velocity (calibrate or add points to include gravity).",
    }[mode]
    return res


# ----------------------------------------------------------------------
# Quadratic-drag trajectory (vectorised RK4 over many initial conditions)
# ----------------------------------------------------------------------
def simulate_drag(x0, y0, vx0, vy0, g, k, t_max=None, steps=3000):
    """Integrate  a = -k |v| v - g j  for arrays of start states.
    Returns apogee, range and landing time (y back to 0) per state, and the
    full path of the first state."""
    x0, y0, vx0, vy0, g = (np.atleast_1d(np.asarray(a, float)) for a in
                           (x0, y0, vx0, vy0, g))
    if t_max is None:
        disc = np.maximum(vy0[0] ** 2 + 2 * g[0] * max(y0[0], 0), 0)
        t_max = 1.5 * (vy0[0] + math.sqrt(disc)) / g[0] + 0.5
    dt = t_max / steps
    s = np.stack([x0, y0, vx0, vy0])          # (4, M)

    def f(s):
        v = np.hypot(s[2], s[3])
        return np.stack([s[2], s[3], -k * v * s[2], -k * v * s[3] - g])

    M = s.shape[1]
    apogee = s[1].copy()
    t_land = np.full(M, np.nan)
    rng = np.full(M, np.nan)
    path = [s[:, 0].copy()]
    landed = np.zeros(M, bool)
    for i in range(steps):
        k1 = f(s); k2 = f(s + dt / 2 * k1); k3 = f(s + dt / 2 * k2); k4 = f(s + dt * k3)
        new = s + dt / 6 * (k1 + 2 * k2 + 2 * k3 + k4)
        crossing = (~landed) & (new[1] <= 0) & (s[1] > 0) & (new[3] < 0)
        if crossing.any():
            frac = s[1, crossing] / (s[1, crossing] - new[1, crossing])
            t_land[crossing] = (i + frac) * dt
            rng[crossing] = s[0, crossing] + frac * (new[0, crossing] - s[0, crossing])
            landed |= crossing
        s = np.where(landed[None], s, new)
        apogee = np.maximum(apogee, s[1])
        if not landed[0]:
            path.append(s[:, 0].copy())
        if landed.all():
            break
    path = np.array(path)
    return {"apogee": apogee, "range": rng, "t_land": t_land,
            "path_t": np.arange(len(path)) * dt,
            "path_x": path[:, 0], "path_y": path[:, 1]}


# ----------------------------------------------------------------------
# Formatting helpers
# ----------------------------------------------------------------------
def round_sig(value, sigma):
    """Round a value and its uncertainty the way papers do: uncertainty to
    2 significant figures, value to the same decimal place."""
    if sigma is None or not np.isfinite(sigma) or sigma <= 0:
        return f"{value:.4g}", ""
    digits = -int(math.floor(math.log10(sigma))) + 1
    digits = max(digits, 0)
    return f"{value:.{digits}f}", f"{sigma:.{digits}f}"


def convert(q: Quantity, length_unit: str):
    """Convert a Quantity from base units (m or px) into the display unit.
    Returns (value, sigma, unit_label)."""
    lu = length_unit
    f = 1.0 if lu == "px" else 1.0 / UNITS[lu]
    lab = {"length": lu, "speed": f"{lu}/s", "accel": f"{lu}/s²"}
    if q.kind in lab:
        s = q.sigma * f if q.sigma is not None else None
        return q.value * f, s, lab[q.kind]
    other = {"angle": "°", "time": "s", "percent": "%", "energy": "J",
             "momentum": "kg·m/s", "force": "N"}
    return q.value, q.sigma, other.get(q.kind, "")

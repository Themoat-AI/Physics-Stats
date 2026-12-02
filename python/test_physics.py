"""Checks that the physics engine gives the right answers on flights whose
true values are known.   Run with:   python -m pytest -q"""

import math

import numpy as np
import pytest

from physics import (Calibration, RocketProps, Settings, analyze,
                     simulate_drag, round_sig, G0)

FPS = 60.0
M_PER_PX = 0.002          # 2 mm per pixel
V0, ANGLE = 15.0, 70.0    # m/s, degrees
ORIGIN = (0, 500.0, 900.0)


def make_points(n=12, noise_px=0.0, start=3, step=2, seed=0):
    rng = np.random.default_rng(seed)
    vx = V0 * math.cos(math.radians(ANGLE))
    vy = V0 * math.sin(math.radians(ANGLE))
    pts = []
    for i in range(n):
        f = start + i * step
        t = f / FPS
        x = vx * t
        y = vy * t - 0.5 * G0 * t * t
        px = ORIGIN[1] + x / M_PER_PX + rng.normal(0, noise_px)
        py = ORIGIN[2] - y / M_PER_PX + rng.normal(0, noise_px)
        pts.append((f, px, py))
    return pts


def calib():
    # 250 px line that is 0.5 m long -> 2 mm/px
    return Calibration((100, 100), (100, 350), 50, "cm")


def test_calibration_scale():
    c = calib()
    assert c.m_per_px == pytest.approx(M_PER_PX)
    assert c.rel_uncertainty(2) == pytest.approx(math.sqrt(2) * 2 / 250)


def test_exact_projectile_fixed_g():
    a = analyze(make_points(), ORIGIN, calib(),
                Settings(fps=FPS, gravity_mode="fixed", g=G0))
    assert a.ok and a.mode == "fixed"
    t0 = a.t0
    vy_t0 = V0 * math.sin(math.radians(ANGLE)) - G0 * t0
    vx = V0 * math.cos(math.radians(ANGLE))
    assert a.params["vx"] == pytest.approx(vx, rel=1e-9)
    assert a.params["vy"] == pytest.approx(vy_t0, rel=1e-9)
    apo = (V0 * math.sin(math.radians(ANGLE))) ** 2 / (2 * G0)
    assert a.results["Predicted max height (no drag)"].value == pytest.approx(apo, rel=1e-9)
    t_land = 2 * V0 * math.sin(math.radians(ANGLE)) / G0
    assert a.results["Predicted landing time (no drag)"].value == pytest.approx(t_land, rel=1e-9)
    assert a.results["Predicted range (no drag)"].value == pytest.approx(vx * t_land, rel=1e-9)


def test_gravity_is_recovered_when_fitted():
    a = analyze(make_points(n=15, noise_px=1.0), ORIGIN, calib(),
                Settings(fps=FPS, gravity_mode="fit", sigma_px=1.0))
    g = a.results["Measured gravity g"]
    assert a.mode == "fit"
    assert abs(g.value - G0) < 3 * g.sigma          # within 3 sigma
    assert 0 < g.sigma < 2


def test_uncertainty_is_honest():
    """Across many noisy experiments the true speed should fall inside
    +-1 sigma about 68 % of the time."""
    hits, trials = 0, 120
    for s in range(trials):
        # very long calibration line -> scale error negligible, so only the
        # click noise is tested here
        long_cal = Calibration((0, 0), (0, 50000), 100, "m")
        a = analyze(make_points(n=10, noise_px=2.0, seed=s), ORIGIN, long_cal,
                    Settings(fps=FPS, gravity_mode="fixed", sigma_px=2.0,
                             mc_samples=800, seed=s + 1000))
        true_vy = V0 * math.sin(math.radians(ANGLE)) - G0 * a.t0
        q = a.results["Vertical velocity"]
        hits += abs(q.value - true_vy) < q.sigma
    assert 0.55 < hits / trials < 0.82


def test_pixels_without_calibration():
    a = analyze(make_points(n=8), ORIGIN, None, Settings(fps=FPS))
    assert a.unit == "px" and a.mode == "fit"
    g_px = a.results["Measured gravity g"].value
    assert g_px == pytest.approx(G0 / M_PER_PX, rel=1e-6)


def test_drag_model_matches_vacuum_when_drag_is_tiny():
    sim = simulate_drag(0, 0.0001, 5, 10, G0, k=1e-12)
    assert sim["apogee"][0] == pytest.approx(100 / (2 * G0), rel=1e-4)
    assert sim["range"][0] == pytest.approx(5 * 2 * 10 / G0, rel=1e-3)


def test_drag_lowers_apogee():
    a = analyze(make_points(), ORIGIN, calib(), Settings(fps=FPS),
                RocketProps(mass_kg=0.05, diameter_m=0.03, cd=0.75))
    no = a.results["Predicted max height (no drag)"].value
    yes = a.results["Predicted max height (with drag)"].value
    assert 0 < yes < no


def test_round_sig():
    assert round_sig(12.3456, 0.0234) == ("12.346", "0.023")
    assert round_sig(9.81, None) == ("9.81", "")


def test_uncertainty_stays_honest_when_click_precision_is_too_optimistic():
    """User says +-1 px but the clicks really scatter by 5 px: the chi^2
    scaling must widen the error bars so coverage is still reasonable."""
    hits, trials = 0, 120
    long_cal = Calibration((0, 0), (0, 50000), 100, "m")
    for s in range(trials):
        a = analyze(make_points(n=12, noise_px=5.0, seed=s), ORIGIN, long_cal,
                    Settings(fps=FPS, gravity_mode="fixed", sigma_px=1.0,
                             mc_samples=600, seed=s + 7))
        true_vy = V0 * math.sin(math.radians(ANGLE)) - G0 * a.t0
        q = a.results["Vertical velocity"]
        hits += abs(q.value - true_vy) < q.sigma
    assert 0.5 < hits / trials < 0.85


def test_launch_speed_extrapolated_to_origin():
    a = analyze(make_points(), ORIGIN, calib(),
                Settings(fps=FPS, gravity_mode="fixed", g=G0))
    assert a.results["Launch speed"].value == pytest.approx(V0, rel=1e-9)
    assert a.results["Launch angle (from horizontal)"].value == pytest.approx(ANGLE, rel=1e-9)

# Rocket Tracker (desktop app)

The Python/Tkinter desktop version of [Physics Stats](../README.md). Same physics, same session files.

Measure a rocket's flight from an ordinary phone video. Step through the
video, click the rocket, and Rocket Tracker fits the physics of projectile
motion. You get launch speed, angle, predicted maximum height, range, energy
and an air-drag prediction, **each with an honest uncertainty**. It exports a
complete lab report.

## Install and run

```bash
python -m pip install -r requirements.txt
python rocket_tracker.py
```

Drag a video onto the window, click the window, or press **Ctrl+O**. Any
missing libraries are installed into the Python you run it with.

## How to measure a flight

| Step | Key | What to do |
|---|---|---|
| 1. Calibrate (optional) | `2` | Click both ends of something of known length (the rocket on the pad is ideal). Type its length and unit in **Setup**. Without this, all results are in pixels. Switch any time with the **Units** box. |
| 2. Origin (optional) | `3` | Click the launch point. Time *t* = 0 is that frame. |
| 3. Track | `1` | Click the **centre** of the rocket in each frame it is visible. For a blur streak, click the centre of the streak. The view jumps forward after each click. `T` auto-tracks from the current point. |
| 4. Read | | Open the **Results** and **Graphs** tabs. They update live. |
| 5. Export | `Ctrl+E` | Saves an HTML report, the figure as PNG and PDF, a CSV of the data, and a session file. |

Other keys: `Space` play, `←/→` step, `Shift+←/→` ±10 frames,
right-click or `Del` removes a point, `Ctrl+Z` undoes, mouse wheel scrubs.
A magnifier follows the cursor for pixel-precise clicks.

## Physics and statistics

* **Model.** After launch the rocket is a projectile:
  x(τ) = x₀ + vₓτ, y(τ) = y₀ + v_yτ − ½gτ², fitted by least squares.
  g is fixed at 9.80665 m/s² or **measured from the video**
  (*Gravity = fit*, needs ≥ 4 points). Measuring g checks the calibration
  independently.
* **Uncertainties.** Clicks (±σ px) and the calibration ends are randomly
  perturbed 2000 times and the whole analysis is repeated (Monte-Carlo
  propagation). Every result, including non-linear ones like apogee and the
  drag model, gets a ±1σ error. If the points scatter more than the stated
  click precision (reduced χ² > 1), the precision is scaled up by √χ² (the
  Birge ratio). The tests confirm that the true value falls inside ±1σ about
  68 % of the time.
* **Calibrate with gravity.** With a long, curved track and no ruler in the
  picture, *Use gravity* sets the scale so that the fitted g equals 9.81 m/s².
* **Air drag.** With a mass and diameter entered, the flight is integrated
  with RK4 under m dv/dt = −½ρC_dA|v|v − mg, giving the apogee, range and
  terminal velocity with drag.
* **Energy and force.** With a mass entered you also get kinetic and potential
  energy, momentum, and a lower bound on the average launch force
  (m·v / time between the rest frame and the first moving frame).

Run the tests with `python -m pytest -q`.

## For good measurements

* Keep the camera **still** (on a tripod) and **side-on** to the flight. Frames
  where the camera pans or zooms cannot be measured.
* Calibrate with an object at the **same distance** from the camera as the
  rocket.
* Use slow-motion (120 or 240 fps) and plenty of light to reduce blur. Check
  that the *Frame rate* box matches the real capture rate.
* The more frames you track, the smaller the errors. With 6 or more points
  the program measures g by itself.

## Files

| File | Purpose |
|---|---|
| `rocket_tracker.py` | The application (GUI, tracking, export) |
| `physics.py` | Fitting, Monte-Carlo uncertainties, drag model |
| `report.py` | Figures, CSV and the HTML report |
| `test_physics.py` | Tests against flights with known answers |

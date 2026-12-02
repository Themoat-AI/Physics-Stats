# Physics Stats

**Turn a rocket video into real physics, right in your browser.**
Pause any frame, click the rocket, and get its launch speed, angle, maximum
height, air drag and energy. Every number comes with an honest error bar, and
you can export a publication-ready lab report.

**Live site:** https://themoat-ai.github.io/physics-stats/
&nbsp;·&nbsp; [Try the sample launch](https://themoat-ai.github.io/physics-stats/?sample)

![Landing page](docs/landing.png)

## Features

- **Pixels → real units.** Click both ends of anything of known length. Switch
  between px, mm, cm, m, in and ft at any time, or use gravity itself as the
  ruler.
- **Precise tracking.** Frame-by-frame stepping, an 8× magnifier under the
  cursor, and one-key **auto-tracking** by template matching.
- **A real physics fit.** All points are fitted at once with a least-squares
  projectile model. You get launch speed and angle (extrapolated to the launch
  frame), max height, range and flight time. With 6+ points it **measures g**
  from your video.
- **Honest uncertainties.** Every result is ±1σ from 2000 Monte-Carlo re-fits
  of perturbed clicks and calibration. Error bars widen automatically when
  points scatter more than expected (χ² > 1, Birge ratio).
- **Air drag.** Add the rocket's mass and diameter for an RK4 simulation of
  quadratic drag, terminal velocity, energy, momentum and launch force.
- **Lab report.** A four-panel figure (trajectory, height–time with 95 % band,
  velocities, residuals), method, results, data and limitations. Print it to
  PDF, or download HTML, PNG, SVG, CSV and session files.
- **Private.** The video is opened by your browser and never uploaded. Once
  the page has loaded, it works offline.

| Workspace | Report |
|---|---|
| ![Workspace](docs/workspace.png) | ![Report](docs/report.png) |

## Accuracy check

`public/sample.mp4` is a simulated launch with known answers, rendered by
`scripts/make_sample.py`. Calibrated on the metre stick, with the origin at
frame 30 and 20 clicked points (±1.5 px of hand jitter), the app reports:

| Quantity | Measured | True |
|---|---|---|
| Launch speed | 7.001 ± 0.083 m/s | 7.000 m/s |
| Launch angle | 79.98 ± 0.05° | 80.00° |
| Gravity | 9.81 ± 0.12 m/s² | 9.807 m/s² |
| Max height | 2.423 ± 0.028 m | 2.423 m |

The automated tests also check that the error bars contain the true value
about 68 % of the time, as a 1σ error bar should.

## Run it locally

You need [Node.js](https://nodejs.org) 18 or newer.

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # physics tests
npm run build      # production build in dist/
```

## Deploy

The site is a static build, so any static host works.

- **GitHub Pages (set up already).** `.github/workflows/deploy.yml` tests,
  builds and publishes on every push to `main`. Enable it once under
  *Settings → Pages → Source: GitHub Actions*.
- **Vercel / Netlify / Cloudflare Pages.** Import the repo with build command
  `npm run build` and output directory `dist`.

## How it works

After it leaves the launcher, an unpowered rocket is a projectile:

```
x(t) = x₀ + vₓ·τ
y(t) = y₀ + v_y·τ − ½·g·τ²        (τ = time since the first tracked point)
```

The model is fitted to every clicked point by linear least squares, with g
either fixed at 9.80665 m/s² or fitted. The launch velocity is the fit
extrapolated back to the origin (launch) frame.

Predictions:
- maximum height h = y₀ + v_y²/2g
- landing time and range, where y returns to 0
- with mass m and diameter d, the drag model
  m·dv/dt = −½ρC_dA|v|v − mg, integrated with RK4

Uncertainties are propagated by Monte Carlo:
1. Each click is jittered by its precision σ, and the scale by its
   calibration error.
2. The whole analysis is repeated 2000 times (seeded, so it is
   reproducible).
3. The standard deviation of each result is reported.

If the reduced χ² of the fit exceeds 1, σ is multiplied by √χ², so the error
bars stay honest.

## Project layout

```
src/
  lib/physics.ts         fitting, Monte-Carlo uncertainties, drag model (+ tests)
  lib/track.ts           template-matching auto-tracker
  lib/video.ts           frame-accurate seeking, frame-rate detection
  lib/session.ts         session files (shared with the desktop app) and CSV
  components/            Landing, Workspace, Stage (canvas), Sidebar, Plot, ReportModal
public/sample.mp4|webm   simulated launch with known answers
scripts/make_sample.py   renders the sample video
python/                  the original Python/Tkinter desktop app (same physics)
```

## Desktop app

`python/` has a desktop version with the same analysis, built with OpenCV,
Tkinter and Matplotlib. It can also export an annotated MP4. Session files
work in both apps. See [`python/README.md`](python/README.md).

## Filming tips

- Put the camera on a tripod, **side-on** to the flight, and keep it still.
- Calibrate with something at the **same distance** as the rocket.
- Use slow-motion (120 or 240 fps) and good light. Check that the frame-rate
  box matches the real capture rate.
- Browsers can't decode every phone format. If a `.mov` won't open, use Chrome
  or Safari, or convert it to MP4 (H.264).

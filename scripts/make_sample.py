"""
Render the synthetic sample video used by the website's "Try the sample"
button.  The flight is an exact projectile, so the app's answers can be
checked against the true values below.

    TRUE VALUES
    launch speed     7.00 m/s
    launch angle     80.0 deg from horizontal (leans right)
    gravity          9.80665 m/s^2 (no air drag)
    max height       2.423 m above the pad
    flight time      1.406 s
    metre stick      1.000 m (for calibration)
    frame rate       60 fps
    launch           frame 30 (mark the origin there)

Needs numpy, pillow and ffmpeg (libx264 + libvpx-vp9).
Run:  python scripts/make_sample.py   -> public/sample.mp4, public/sample.webm
"""

import math
import os
import subprocess

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

W, H, FPS = 1280, 720, 60
M_PER_PX = 0.004                      # 4 mm per pixel
G = 9.80665
V0, ANGLE = 7.0, 80.0
PAD_X, GROUND_Y = 300, 650            # launch pad position in pixels
ROCKET_LEN = 0.25                     # m
HOLD, AFTER = 30.5 / 60, 0.45         # launch at mid-exposure of frame 30
SUB = 6                               # sub-frames for motion blur (shutter 1/120 s)
SS = 2                                # supersampling for anti-aliasing

vx = V0 * math.cos(math.radians(ANGLE))
vy = V0 * math.sin(math.radians(ANGLE))
T_FLIGHT = 2 * vy / G
DURATION = HOLD + T_FLIGHT + AFTER


def background():
    img = Image.new("RGB", (W * SS, H * SS))
    d = ImageDraw.Draw(img)
    for y in range(H * SS):                      # wall gradient
        k = y / (H * SS)
        d.line([(0, y), (W * SS, y)], fill=(int(206 - 40 * k), int(214 - 36 * k), int(226 - 30 * k)))
    gy = GROUND_Y * SS
    d.rectangle([0, gy, W * SS, H * SS], fill=(92, 104, 84))     # grass
    for i in range(0, W * SS, 14 * SS):
        d.line([(i, gy), (i + 6 * SS, gy - 6 * SS)], fill=(70, 84, 64), width=SS)
    # metre stick, 1.000 m, standing next to the pad
    sx = (PAD_X - 140) * SS
    top = gy - int(1.0 / M_PER_PX) * SS
    seg = int(0.1 / M_PER_PX) * SS
    for i in range(10):
        col = (240, 200, 40) if i % 2 == 0 else (30, 30, 30)
        d.rectangle([sx, gy - (i + 1) * seg, sx + 10 * SS, gy - i * seg], fill=col)
    d.rectangle([sx, top, sx + 10 * SS, gy], outline=(20, 20, 20), width=SS)
    # launch pad
    d.rectangle([(PAD_X - 40) * SS, gy - 8 * SS, (PAD_X + 40) * SS, gy], fill=(60, 60, 66))
    d.rectangle([(PAD_X - 3) * SS, gy - 70 * SS, (PAD_X + 3) * SS, gy - 8 * SS], fill=(150, 150, 160))
    return img


def rocket_layer(x_m, y_m, ang):
    """Rocket centred at (x_m, y_m) metres above the pad, pointing at ang."""
    lay = Image.new("RGBA", (W * SS, H * SS), (0, 0, 0, 0))
    d = ImageDraw.Draw(lay)
    cx = (PAD_X + x_m / M_PER_PX) * SS
    cy = (GROUND_Y - 8 - y_m / M_PER_PX) * SS
    L = ROCKET_LEN / M_PER_PX * SS
    r = 9 * SS
    ux, uy = math.cos(ang), -math.sin(ang)       # along the body (screen coords)
    px, py = -uy, ux                             # across the body

    def P(a, b):                                 # a along, b across (pixels)
        return (cx + a * ux + b * px, cy + a * uy + b * py)

    body = [P(-L / 2, -r), P(L / 2 - 2.2 * r, -r), P(L / 2 - 2.2 * r, r), P(-L / 2, r)]
    d.polygon(body, fill=(245, 245, 248))
    d.polygon([P(L / 2 - 2.2 * r, -r), P(L / 2, 0), P(L / 2 - 2.2 * r, r)], fill=(225, 45, 60))
    for s in (-1, 1):
        d.polygon([P(-L / 2, s * r), P(-L / 2 + 2.4 * r, s * r), P(-L / 2 - 0.4 * r, s * 2.3 * r)],
                  fill=(225, 45, 60))
    d.line([P(-L / 2 + 0.25 * L, -r), P(-L / 2 + 0.25 * L, r)], fill=(40, 90, 200), width=3 * SS)
    return lay


def state(t):
    """Rocket centre position (m, above pad + half length) and angle."""
    lift = ROCKET_LEN / 2
    if t < HOLD:
        return 0.0, lift, math.radians(ANGLE)
    tt = min(t - HOLD, T_FLIGHT)
    x = vx * tt
    y = vy * tt - 0.5 * G * tt * tt
    ang = math.atan2(vy - G * tt, vx)
    if t - HOLD >= T_FLIGHT:                     # lying where it landed
        return x, 0.0, ang
    return x, y + lift, ang


def main():
    out = os.path.join(os.path.dirname(__file__), "..", "public")
    bg = background()
    n = int(round(DURATION * FPS))
    frames = []
    rng = np.random.default_rng(1)
    for i in range(n):
        acc = None
        for s in range(SUB):                     # exposure = half a frame
            t = (i + 0.25 + 0.5 * (s + 0.5) / SUB) / FPS   # centred on (i + 0.5) / FPS
            x, y, a = state(t)
            img = bg.copy()
            img.paste(rocket_layer(x, y, a), (0, 0), rocket_layer(x, y, a))
            arr = np.asarray(img.resize((W, H), Image.LANCZOS), np.float32)
            acc = arr if acc is None else acc + arr
        frame = acc / SUB + rng.normal(0, 2.0, (H, W, 3))   # a little sensor noise
        frames.append(np.clip(frame, 0, 255).astype(np.uint8))
        if (i + 1) % 20 == 0 or i + 1 == n:
            print(f"rendering {i + 1}/{n}")
    print()
    raw = b"".join(f.tobytes() for f in frames)
    base = ["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
            "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-"]
    subprocess.run(base + ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20",
                           "-movflags", "+faststart", os.path.join(out, "sample.mp4")],
                   input=raw, check=True)
    subprocess.run(base + ["-c:v", "libvpx-vp9", "-pix_fmt", "yuv420p", "-crf", "32", "-b:v", "0",
                           os.path.join(out, "sample.webm")], input=raw, check=True)
    print(f"flight time {T_FLIGHT:.3f} s, apogee {vy * vy / 2 / G:.3f} m, {n} frames")


if __name__ == "__main__":
    main()

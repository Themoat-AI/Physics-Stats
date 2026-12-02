/** Helpers for frame-accurate work with an HTMLVideoElement. */

const COMMON_FPS = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 90, 100, 120, 240];

type RVFC = (cb: (now: number, meta: { mediaTime: number }) => void) => number;

/**
 * Detect the frame rate by playing a few frames muted and timing them with
 * requestVideoFrameCallback.  Returns null if the browser can't tell.
 */
export async function detectFps(v: HTMLVideoElement): Promise<number | null> {
  const rvfc = (v as unknown as { requestVideoFrameCallback?: RVFC }).requestVideoFrameCallback;
  if (!rvfc) return null;
  const times: number[] = [];
  const wasMuted = v.muted;
  v.muted = true;
  const fps = await new Promise<number | null>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      v.pause();
      const diffs = times
        .slice(1)
        .map((t, i) => t - times[i])
        .filter((d) => d > 1e-4)
        .sort((a, b) => a - b);
      if (diffs.length < 3) return resolve(null);
      // the smallest gaps are single frames (bigger gaps = dropped frames)
      const small = diffs.slice(0, Math.max(3, Math.floor(diffs.length / 2)));
      const d = small[Math.floor(small.length / 2)];
      resolve(snapFps(1 / d));
    };
    const cb = (_: number, meta: { mediaTime: number }) => {
      times.push(meta.mediaTime);
      if (times.length < 16) rvfc.call(v, cb);
      else finish();
    };
    rvfc.call(v, cb);
    v.play().catch(finish);
    setTimeout(finish, 3000);
  });
  v.muted = wasMuted;
  return fps;
}

export function snapFps(f: number) {
  if (!Number.isFinite(f) || f <= 0) return 30;
  // nearest standard rate within 3 % (60 vs 59.94 can't be told apart by
  // timing a few frames, so prefer the closest one)
  const best = COMMON_FPS.reduce((a, c) => (Math.abs(c - f) < Math.abs(a - f) ? c : a));
  return Math.abs(best - f) / best < 0.03 ? best : Math.round(f * 100) / 100;
}

/** Seek to the middle of a frame and wait until it is decoded. */
export function seekFrame(v: HTMLVideoElement, frame: number, fps: number): Promise<void> {
  const target = (frame + 0.5) / fps;
  return new Promise((resolve) => {
    if (Math.abs(v.currentTime - target) < 1e-4 && v.readyState >= 2) return resolve();
    const done = () => {
      v.removeEventListener("seeked", done);
      resolve();
    };
    v.addEventListener("seeked", done);
    v.currentTime = Math.min(target, Math.max(0, (v.duration || target) - 1e-3));
  });
}

export const frameCount = (duration: number, fps: number) =>
  Math.max(1, Math.floor(duration * fps + 1e-6));

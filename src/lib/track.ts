/**
 * Auto-tracking by normalised cross-correlation template matching on a
 * grey-scale, down-sampled copy of each frame.
 */

export interface Gray {
  data: Float32Array;
  w: number;
  h: number;
}

export function toGray(img: ImageData): Gray {
  const { width: w, height: h, data } = img;
  const g = new Float32Array(w * h);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) {
    g[i] = 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2];
  }
  return { data: g, w, h };
}

/** Square patch of half-size R centred on (x, y), or null at the border. */
export function patch(img: Gray, x: number, y: number, R: number): Gray | null {
  const cx = Math.round(x), cy = Math.round(y), s = 2 * R + 1;
  if (cx - R < 0 || cy - R < 0 || cx + R >= img.w || cy + R >= img.h) return null;
  const out = new Float32Array(s * s);
  for (let j = 0; j < s; j++) {
    const row = (cy - R + j) * img.w + (cx - R);
    out.set(img.data.subarray(row, row + s), j * s);
  }
  return { data: out, w: s, h: s };
}

/**
 * Best match of `tpl` inside the window centred on (px, py) with half-size S.
 * Returns the centre of the best match and its correlation score (-1..1).
 */
export function matchTemplate(img: Gray, tpl: Gray, px: number, py: number, S: number) {
  const R = (tpl.w - 1) / 2;
  const n = tpl.w * tpl.h;
  let tm = 0;
  for (let i = 0; i < n; i++) tm += tpl.data[i];
  tm /= n;
  const t = new Float32Array(n);
  let tss = 0;
  for (let i = 0; i < n; i++) {
    t[i] = tpl.data[i] - tm;
    tss += t[i] * t[i];
  }
  const x0 = Math.max(R, Math.round(px - S)), x1 = Math.min(img.w - R - 1, Math.round(px + S));
  const y0 = Math.max(R, Math.round(py - S)), y1 = Math.min(img.h - R - 1, Math.round(py + S));
  let best = { x: NaN, y: NaN, score: -2 };
  if (x1 < x0 || y1 < y0 || tss === 0) return best;
  for (let cy = y0; cy <= y1; cy++) {
    for (let cx = x0; cx <= x1; cx++) {
      let sum = 0, sum2 = 0, cross = 0;
      for (let j = 0; j < tpl.h; j++) {
        const row = (cy - R + j) * img.w + (cx - R);
        const trow = j * tpl.w;
        for (let i = 0; i < tpl.w; i++) {
          const v = img.data[row + i];
          sum += v;
          sum2 += v * v;
          cross += v * t[trow + i];
        }
      }
      const varW = sum2 - (sum * sum) / n;
      if (varW <= 1e-6) continue;
      const score = cross / Math.sqrt(varW * tss);
      if (score > best.score) best = { x: cx, y: cy, score };
    }
  }
  return best;
}

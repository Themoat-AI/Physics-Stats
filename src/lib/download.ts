export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export const downloadText = (text: string, name: string, type = "text/plain") =>
  downloadBlob(new Blob([text], { type: `${type};charset=utf-8` }), name);

/** Render SVG elements into one PNG (grid layout), scaled for print. */
export async function svgsToPng(svgs: SVGSVGElement[], cols: number, scale = 3, bg = "#ffffff") {
  const boxes = svgs.map((s) => s.viewBox.baseVal);
  const cw = Math.max(...boxes.map((b) => b.width));
  const ch = Math.max(...boxes.map((b) => b.height));
  const rows = Math.ceil(svgs.length / cols);
  const canvas = document.createElement("canvas");
  canvas.width = cw * cols * scale;
  canvas.height = ch * rows * scale;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await Promise.all(
    svgs.map(
      (svg, i) =>
        new Promise<void>((resolve, reject) => {
          const xml = new XMLSerializer().serializeToString(svg);
          const img = new Image();
          img.onload = () => {
            ctx.drawImage(img, (i % cols) * cw * scale, Math.floor(i / cols) * ch * scale,
              boxes[i].width * scale, boxes[i].height * scale);
            resolve();
          };
          img.onerror = reject;
          img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml);
        }),
    ),
  );
  return new Promise<Blob>((res) => canvas.toBlob((b) => res(b!), "image/png"));
}

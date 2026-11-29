// Экспорт схемы в SVG/PNG (ТЗ §7.3). Цвета в сетке заданы CSS-переменными темы,
// а в отдельном файле переменных нет — поэтому перед сохранением подставляем
// вычисленные браузером значения прямо в атрибуты копии.

const PAINT = ["fill", "stroke", "stroke-width", "opacity", "font-family", "font-size", "font-weight"] as const;

function standaloneSvg(svg: SVGSVGElement): string {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  const src = svg.querySelectorAll("*");
  const dst = clone.querySelectorAll("*");
  src.forEach((el, i) => {
    const cs = getComputedStyle(el);
    for (const prop of PAINT) {
      const v = cs.getPropertyValue(prop);
      if (v) dst[i].setAttribute(prop, v);
    }
  });
  const bg = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  bg.setAttribute("width", "100%");
  bg.setAttribute("height", "100%");
  bg.setAttribute("fill", getComputedStyle(document.body).backgroundColor || "#ffffff");
  clone.insertBefore(bg, clone.firstChild);
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  return new XMLSerializer().serializeToString(clone);
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function safeName(name: string): string {
  return (name.trim() || "circuit").replace(/[\\/:*?"<>|]+/g, "_");
}

export function exportSvg(svg: SVGSVGElement, name: string) {
  download(new Blob([standaloneSvg(svg)], { type: "image/svg+xml" }), `${safeName(name)}.svg`);
}

export async function exportPng(svg: SVGSVGElement, name: string, scale = 2) {
  const url = URL.createObjectURL(new Blob([standaloneSvg(svg)], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("svg render failed"));
      img.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = svg.width.baseVal.value * scale;
    canvas.height = svg.height.baseVal.value * scale;
    const ctx = canvas.getContext("2d")!;
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (blob) download(blob, `${safeName(name)}.png`);
  } finally {
    URL.revokeObjectURL(url);
  }
}

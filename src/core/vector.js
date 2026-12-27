// 位图转 SVG：imagetracer.js（Unlicense / 公有领域）做描摹，我们自己负责出入口。
// 它的产物带一句 "Created with imagetracer.js version x.y.z" 的 desc 属性和一个硬的
// width/height，这里统一收拾成干净的、能按比例缩放的 SVG。

import { makeCanvas } from "./encode.js";

const TRACE_EDGE = 1000; // 超过这个长边先缩小再描 —— 路径数是按像素来的，越大越慢也越碎

export const PRESETS = [
  { key: "flat", label: "极简", colors: 3, blur: 2, ltres: 2, qtres: 2, pathomit: 24 },
  { key: "cartoon", label: "卡通", colors: 6, blur: 0, ltres: 1, qtres: 1, pathomit: 8 },
  { key: "detail", label: "细节", colors: 16, blur: 0, ltres: 0.5, qtres: 0.5, pathomit: 4 },
  { key: "photo", label: "照片", colors: 32, blur: 0, ltres: 0.2, qtres: 0.2, pathomit: 2 },
];

export const DEFAULT = { colors: 6, blur: 0, ltres: 1, qtres: 1, pathomit: 8, strokewidth: 0 };

/** 把 imagedataToSVG 的产物洗成标准 SVG：去掉 desc、换成 viewBox、剔掉无用属性 */
function cleanSvg(svg, width, height) {
  let body = svg.slice(svg.indexOf(">") + 1);
  // 它给每条路径都写 stroke 与 opacity，多数情况这两个属性白占体积：
  // stroke-width 0 表示没描边，stroke 与 fill 同色时也无意义，opacity 1 是默认值
  body = body
    .replace(/ stroke="[^"]*" stroke-width="0"/g, "")
    .replace(/ opacity="1"/g, "");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="${width}" height="${height}" ` +
    `viewBox="0 0 ${width} ${height}" shape-rendering="geometricPrecision">${body}`
  );
}

/** 数一数描出来多少条路径、用了多少种颜色 —— 面板上的「代价」指标 */
function svgStats(svg) {
  const paths = svg.match(/<path\b/g)?.length ?? 0;
  const colors = new Set();
  for (const m of svg.matchAll(/fill="rgb\((\d+),(\d+),(\d+)\)"/g)) colors.add(`${m[1]},${m[2]},${m[3]}`);
  return { paths, colors: colors.size };
}

/**
 * 描摹一张 canvas。
 * @returns {Promise<{blob: Blob, svg: string, paths: number, colors: number}>}
 */
export async function traceToSvg(canvas, opts = {}) {
  const o = { ...DEFAULT, ...opts };
  const mod = await import("imagetracerjs");
  const tracer = mod.default ?? mod;

  // 长边超过 TRACE_EDGE 就先缩 —— 描摹耗时与路径数都随像素线性涨，画布大不等于线条准
  let src = canvas;
  const edge = Math.max(canvas.width, canvas.height);
  if (edge > TRACE_EDGE) {
    const k = TRACE_EDGE / edge;
    const small = makeCanvas(
      Math.max(1, Math.round(canvas.width * k)),
      Math.max(1, Math.round(canvas.height * k)),
    );
    const sctx = small.getContext("2d");
    sctx.imageSmoothingQuality = "high";
    sctx.drawImage(canvas, 0, 0, small.width, small.height);
    src = small;
  }

  const ctx = src.getContext("2d", { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, src.width, src.height);
  const raw = tracer.imagedataToSVG(img, {
    numberofcolors: o.colors,
    blurradius: o.blur,
    blurdelta: 64,
    ltres: o.ltres,
    qtres: o.qtres,
    pathomit: o.pathomit,
    strokewidth: o.strokewidth,
    roundcoords: 1,
    desc: false,
  });

  // 尺寸一律用原图的 —— 描摹用的可能是缩图，但 viewBox 缩放后视觉一致
  const svg = cleanSvg(raw, canvas.width, canvas.height);
  const stats = svgStats(svg);
  return { blob: new Blob([svg], { type: "image/svg+xml" }), svg, ...stats };
}

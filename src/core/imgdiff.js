// 图像差异：两张图逐像素比，标出「哪里变了、变了多少」。
//
// 为什么单开而不是用「双重曝光」的差值模式：那一个是把两张叠成一张混合图给人看，不能放大
// 微弱差异、不能量化、也不能只标出超过门槛的地方。修图前后核对、压缩前后画质损失、截图有
// 没有变、修复有没有连别处一起改了 —— 要的是「哪里变了」这个判断，不是一张好看的重影。
//
// 和「对齐」的分工：对齐是估出两张错开多少像素再把它们挪回去，是这一步的前置动作，本身不
// 回答「变了什么」。手持重拍的两张差十几像素，不对齐直接比时整幅都在「变」（轮廓全成双线），
// 所以这里带一个可选的对齐开关。
//
// 三条判据：
// ① 差值按感知算，不是按通道差。亮度差加上一多半色度差 —— 只看 RGB 欧氏距离时，纯色相
//    变化（红换绿）会被明显低估，那是人眼最敏感的变化之一。
// ② 有噪声门槛。传感器噪声和 JPEG 块效应让每个像素都有三五级差，不设门槛时整幅泛蓝，看得
//    见的只有「这是一张噪点图」。门槛以下直接归零，不是减掉。
// ③ 色阶按实测峰值归一。差异到底有多强没人预先知道：压缩损失可能最大只有 8，换背景可能
//    满幅 240。按固定系数映射时前者一片黑、后者一片红，增益滑杆就没意义了。

import { estimateShift, shiftFrame } from "./align.js";

export const MODES = [
  ["heat", "热力图"],
  ["boost", "放大灰阶"],
  ["opacity", "原图叠红"],
  ["mask", "改动区域"],
];

export const DEFAULT = {
  mode: "heat",
  gain: 100,
  threshold: 12,
  align: 1,
  strength: 100,
};

export const MIN_GAIN = 10;
export const MAX_GAIN = 400;
export const MIN_THRESHOLD = 0;
export const MAX_THRESHOLD = 60;
export const MAX_STRENGTH = 100;

/** 色度差的权重：亮度差算 1，色度差算 0.55 —— 人眼对色度分辨力低于亮度，但纯色相变化
 *  恰恰只有色度在动，全按亮度算会把「红换绿」判成没变。 */
const CHROMA_W = 0.55;

/** 热力图色阶：黑 → 深蓝 → 青 → 黄 → 红。等间距取五站，线性插值。
 *  不用「蓝→红」两站是因为中间那一段在灰度上几乎一样亮，看图时分不清是 80 还是 160。 */
const RAMP = [
  [10, 12, 18],
  [26, 62, 160],
  [47, 208, 208],
  [255, 225, 77],
  [255, 59, 48],
];

const EPS = 1e-6;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function modeOf(v) {
  const key = String(v ?? "").trim();
  return MODES.some(([k]) => k === key) ? key : DEFAULT.mode;
}

export function normalize(opts) {
  const o = opts ?? {};
  return {
    mode: modeOf(o.mode),
    gain: clamp(num(o.gain, DEFAULT.gain), MIN_GAIN, MAX_GAIN),
    threshold: clamp(num(o.threshold, DEFAULT.threshold), MIN_THRESHOLD, MAX_THRESHOLD),
    align: num(o.align, DEFAULT.align) > 0.5 ? 1 : 0,
    strength: clamp(num(o.strength, DEFAULT.strength), 0, MAX_STRENGTH),
  };
}

/** 难度：差异图永远「有事发生」还是「什么都不该发生」，没有恒等态。所以这里判断的是
 *  「强度为 0 就等于不比」，供面板做提示。 */
export function isIdentity(opts) {
  const o = normalize(opts);
  return o.strength <= 0.5;
}

/** 按透明度加权颜色。隐藏 RGB 不影响完全透明区域，纯透明度变化单独计入。 */
export function deltaAt(a, b, pa, pb) {
  const aa = a[pa + 3] ?? 255;
  const ab = b[pb + 3] ?? 255;
  const r = (a[pa] * aa - b[pb] * ab) / 255;
  const g = (a[pa + 1] * aa - b[pb + 1] * ab) / 255;
  const blue = (a[pa + 2] * aa - b[pb + 2] * ab) / 255;
  const y = 0.299 * r + 0.587 * g + 0.114 * blue;
  const cb = -0.168736 * r - 0.331264 * g + 0.5 * blue;
  const cr = 0.5 * r - 0.418688 * g - 0.081312 * blue;
  return Math.max(Math.abs(aa - ab), Math.abs(y) + CHROMA_W * (Math.abs(cb) + Math.abs(cr)));
}

function rampAt(t) {
  const u = clamp(t, 0, 1) * (RAMP.length - 1);
  const i = Math.min(RAMP.length - 2, Math.floor(u));
  const f = u - i;
  const a = RAMP[i];
  const b = RAMP[i + 1];
  return [
    a[0] + (b[0] - a[0]) * f,
    a[1] + (b[1] - a[1]) * f,
    a[2] + (b[2] - a[2]) * f,
  ];
}

/** 两张同尺寸 RGBA 逐像素比。
 *  `a` 是基准（通常是当前画布），`b` 是拿来比的另一张，两者必须已经同尺寸。
 *  `o.valid` 可选：只有这块矩形里的像素参与比较，框外原样铺回基准图。对齐之后边缘会空出
 *  一条（挪出去的部分本来就没有对应像素），不排除的话那一圈会被当成「整圈都变了」。 */
export function imageDiff(a, b, width, height, opts) {
  const o = normalize(opts);
  const w = Math.max(1, Math.floor(num(width, 0)));
  const h = Math.max(1, Math.floor(num(height, 0)));
  const size = w * h * 4;
  const out = new Uint8ClampedArray(size);
  const empty = {
    changed: 0,
    total: w * h,
    ratio: 0,
    peak: 0,
    mean: 0,
    box: null,
    shift: { dx: 0, dy: 0, ok: false },
  };
  if (!a || !b || a.length < size || b.length < size) {
    return { data: out, ...empty };
  }

  // `valid` 不在 normalize 的白名单里（它不是用户参数，是对齐之后临时算出来的比较范围），
  // 所以直接从原始入参取，不能走归一化过的对象。
  const box = (opts ?? {}).valid ?? null;
  const x0 = box ? clamp(Math.floor(box.x), 0, w) : 0;
  const y0 = box ? clamp(Math.floor(box.y), 0, h) : 0;
  const x1 = box ? clamp(Math.ceil(box.x + box.w), 0, w) : w;
  const y1 = box ? clamp(Math.ceil(box.y + box.h), 0, h) : h;
  const inside = (x, y) => x >= x0 && x < x1 && y >= y0 && y < y1;

  // 第一趟：算差、找峰值。峰值是归一化的分母，不先量出来就没法把弱差异拉到能看见。
  // 每个浮点差值正好占一个 RGBA 像素的空间。第二趟先读出差值再写回同一像素。
  const delta = new Float32Array(out.buffer);
  let peak = 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      const p = i * 4;
      if (!inside(x, y) || (a[p + 3] === 0 && b[p + 3] === 0)) {
        delta[i] = 0;
        continue;
      }
      const d = deltaAt(a, b, p, p);
      delta[i] = d;
      if (d > peak) peak = d;
    }
  }

  const thr = o.threshold;
  const span = peak - thr;
  const scale = span > EPS ? (o.gain / 100) * (255 / span) : 0;
  const strength = o.strength / 100;
  const usingBase = Boolean(box);

  let changed = 0;
  let sum = 0;
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      const p = i * 4;
      if (!inside(x, y)) {
        // 框外：铺回基准图，让人一眼看出「这一圈没比过」而不是「这一圈没变」。
        out[p] = a[p];
        out[p + 1] = a[p + 1];
        out[p + 2] = a[p + 2];
        out[p + 3] = 255;
        continue;
      }
      const raw = delta[i];
      const hot = raw > thr;
      if (hot) {
        changed += 1;
        sum += raw;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
      const v = hot ? clamp((raw - thr) * scale, 0, 255) : 0;

      if (o.mode === "mask") {
        // 黑底白块：只回答「变没变」，不回答「变了多少」。给眼睛找人眼看不见的改动用。
        const ink = hot ? 255 : 0;
        out[p] = ink;
        out[p + 1] = ink;
        out[p + 2] = ink;
        out[p + 3] = 255;
        continue;
      }
      if (o.mode === "opacity") {
        // 原图打底，改动处按强弱涂红：既看得见改在哪，也不丢掉原来是什么。
        const t = clamp(v / 140, 0, 1) * strength;
        out[p] = a[p] + (255 - a[p]) * t;
        out[p + 1] = a[p + 1] * (1 - t * 0.72);
        out[p + 2] = a[p + 2] * (1 - t * 0.72);
        out[p + 3] = a[p + 3] === 0 ? 255 : a[p + 3];
        continue;
      }
      if (o.mode === "boost") {
        const g = v * strength;
        out[p] = g;
        out[p + 1] = g;
        out[p + 2] = g;
        out[p + 3] = 255;
        continue;
      }
      // heat
      const rgb = rampAt(v / 255);
      const t = strength;
      out[p] = rgb[0] * t;
      out[p + 1] = rgb[1] * t;
      out[p + 2] = rgb[2] * t;
      out[p + 3] = 255;
    }
  }

  return {
    data: out,
    changed,
    total: (x1 - x0) * (y1 - y0),
    ratio: (x1 - x0) * (y1 - y0) ? changed / ((x1 - x0) * (y1 - y0)) : 0,
    peak,
    mean: changed ? sum / changed : 0,
    box: maxX >= 0 ? { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 } : null,
    shift: { dx: 0, dy: 0, ok: false },
    valid: usingBase ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null,
  };
}

/** 带对齐的版本：先估平移把 `b` 挪回来，再比。返回结果里带上估到的位移，
 *  面板据此说明「这张是先对齐过的」—— 位移太大时对齐本身可能估错。 */
export function compareFrames(a, b, width, height, opts) {
  const o = normalize(opts);
  const w = Math.max(1, Math.floor(num(width, 0)));
  const h = Math.max(1, Math.floor(num(height, 0)));
  if (!o.align) return imageDiff(a, b, w, h, o);
  const est = estimateShift(a, b, w, h, {});
  if (!est.ok) return imageDiff(a, b, w, h, o);
  const moved = est.dx || est.dy ? shiftFrame(b, w, h, est.dx, est.dy) : b;
  // shiftFrame 在 (x + dx, y + dy) 取样。每条轴只排除越界的那一侧。
  const valid = {
    x: Math.ceil(Math.max(0, -est.dx)),
    y: Math.ceil(Math.max(0, -est.dy)),
    w: Math.max(0, w - Math.ceil(Math.abs(est.dx))),
    h: Math.max(0, h - Math.ceil(Math.abs(est.dy))),
  };
  const res = imageDiff(a, moved, w, h, { ...o, valid });
  res.shift = { dx: est.dx, dy: est.dy, ok: true };
  return res;
}

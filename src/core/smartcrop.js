// 智能裁剪：在整张图里找"内容最密"那扇窗。
//
// 不做人脸识别，也不猜构图规则 —— 只用两件事打分：边缘有多密（Sobel 梯度），
// 颜色有多艳（饱和度）。人眼先看的地方几乎总是"有东西、有对比"的地方。
// 再加一个"偏心"权重：滑块拉高就只认画面中心，拉低就完全让内容决定。
//
// 找窗户本身不复杂，麻烦的是候选窗太多（一张 4000×3000 的图上百万个位置）。
// 所以先把打分图做一次积分图，任意矩形的分数 O(1) 就能算出来。

/** 目标比例：`0` 表示"不锁比例，用当前画面能给出的最大 4:3 折衷"由调用方决定。 */
export const RATIOS = [
  ["free", 0],
  ["1:1", 1],
  ["4:5", 0.8],
  ["3:2", 1.5],
  ["16:9", 16 / 9],
  ["9:16", 9 / 16],
];

export const DEFAULT = { ratio: 1, bias: 40, zoom: 100 };

const MIN_ZOOM = 50;

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function normalize(opts) {
  const o = opts ?? {};
  const ratio = num(o.ratio, DEFAULT.ratio);
  return {
    // 比例允许调用方传任意正数；0 或负数当作"用源图比例"
    ratio: ratio > 0 ? ratio : 0,
    bias: clamp(num(o.bias, DEFAULT.bias), 0, 100),
    zoom: clamp(num(o.zoom, DEFAULT.zoom), MIN_ZOOM, 100),
  };
}

/**
 * 打分图：边缘密度 + 颜色鲜艳度，归一到 0..1。
 * @returns {Float32Array} 长度 width*height
 */
export function saliency(data, width, height) {
  const out = new Float32Array(width * height);
  if (width < 1 || height < 1 || data.length < width * height * 4) return out;

  const lum = new Float32Array(width * height);
  for (let i = 0, p = 0; i < lum.length; i++, p += 4) {
    lum[i] = data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114;
  }

  let max = 0;
  for (let y = 0; y < height; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < height - 1 ? y + 1 : height - 1;
    for (let x = 0; x < width; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < width - 1 ? x + 1 : width - 1;
      const tl = lum[ym * width + xm];
      const tc = lum[ym * width + x];
      const tr = lum[ym * width + xp];
      const ml = lum[y * width + xm];
      const mr = lum[y * width + xp];
      const bl = lum[yp * width + xm];
      const bc = lum[yp * width + x];
      const br = lum[yp * width + xp];
      const gx = (tr + 2 * mr + br) - (tl + 2 * ml + bl);
      const gy = (bl + 2 * bc + br) - (tl + 2 * tc + tr);
      const i = y * width + x;
      const p = i * 4;
      // 饱和度：灰扑扑的区域即使有边也不算"要看的地方"
      const hi = Math.max(data[p], data[p + 1], data[p + 2]);
      const lo = Math.min(data[p], data[p + 1], data[p + 2]);
      const sat = hi > 0 ? (hi - lo) / hi : 0;
      const v = Math.sqrt(gx * gx + gy * gy) / 4 + sat * 64;
      out[i] = data[p + 3] === 0 ? 0 : v;
      if (out[i] > max) max = out[i];
    }
  }

  if (max > 0) {
    for (let i = 0; i < out.length; i++) out[i] /= max;
  }
  return out;
}

/** 叠上中心权重：bias 100 时只看正中，0 时完全不管位置。 */
export function withBias(map, width, height, bias) {
  const b = clamp(num(bias, 0), 0, 100) / 100;
  if (b <= 0) return map;
  const out = new Float32Array(map.length);
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  const sx = Math.max(1, width / 2);
  const sy = Math.max(1, height / 2);
  for (let y = 0; y < height; y++) {
    const dy = (y - cy) / sy;
    for (let x = 0; x < width; x++) {
      const dx = (x - cx) / sx;
      const center = Math.exp(-(dx * dx + dy * dy) * 2.2);
      const i = y * width + x;
      out[i] = map[i] * (1 - b) + center * b;
    }
  }
  return out;
}

function integralOf(map, width, height) {
  const w1 = width + 1;
  const sum = new Float64Array(w1 * (height + 1));
  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    for (let x = 0; x < width; x++) {
      rowSum += map[y * width + x];
      sum[(y + 1) * w1 + (x + 1)] = sum[y * w1 + (x + 1)] + rowSum;
    }
  }
  return sum;
}

function boxSum(sum, width, x, y, w, h) {
  const w1 = width + 1;
  const a = sum[y * w1 + x];
  const b = sum[y * w1 + (x + w)];
  const c = sum[(y + h) * w1 + x];
  const d = sum[(y + h) * w1 + (x + w)];
  return d - b - c + a;
}

/** 按比例与缩放算出窗口尺寸（尽量大，塞得进原图）。 */
export function windowSize(width, height, opts) {
  const o = normalize(opts);
  const ratio = o.ratio > 0 ? o.ratio : width / Math.max(1, height);
  let bw = Math.min(width, Math.round(height * ratio));
  let bh = Math.min(height, Math.round(bw / ratio));
  // 收比例时可能算出比原图还大的一位，回夹一次
  if (bw > width) { bw = width; bh = Math.round(bw / ratio); }
  if (bh > height) { bh = height; bw = Math.round(bh * ratio); }
  const k = o.zoom / 100;
  bw = Math.max(1, Math.round(bw * k));
  bh = Math.max(1, Math.round(bh * k));
  return { w: bw, h: bh };
}

/**
 * 排名前几的候选窗。
 * @returns {{x:number,y:number,w:number,h:number,score:number}[]}
 */
export function rankCrops(data, width, height, opts, count = 3) {
  if (width < 1 || height < 1) return [];
  const o = normalize(opts);
  const map = withBias(saliency(data, width, height), width, height, o.bias);
  const sum = integralOf(map, width, height);
  const { w: bw, h: bh } = windowSize(width, height, o);

  const maxX = Math.max(0, width - bw);
  const maxY = Math.max(0, height - bh);
  const step = Math.max(1, Math.round(Math.min(bw, bh) / 32));

  const all = [];
  for (let y = 0; y <= maxY; y += step) {
    for (let x = 0; x <= maxX; x += step) {
      const score = boxSum(sum, width, x, y, bw, bh) / (bw * bh);
      all.push({ x, y, w: bw, h: bh, score });
    }
  }
  // 贴边那一格常常是最好的，步长跳过去了就补上
  for (const y of [maxY]) {
    for (const x of [maxX]) {
      if (y % step === 0 && x % step === 0) continue;
      all.push({ x, y, w: bw, h: bh, score: boxSum(sum, width, x, y, bw, bh) / (bw * bh) });
    }
  }

  all.sort((a, b) => b.score - a.score || a.y - b.y || a.x - b.x);

  // 全图一样（纯色、或者均匀的雾）时，"内容最多"没有意义，直接给居中
  if (!(all[0]?.score > 0)) return [centeredBox(width, height, bw, bh)];

  // 挑互不重叠的：跟已选的框重叠超过一半就跳过，免得三个候选全在同一处
  const picks = [];
  for (const c of all) {
    const clash = picks.some((p) => {
      const ox = Math.min(p.x + p.w, c.x + c.w) - Math.max(p.x, c.x);
      const oy = Math.min(p.y + p.h, c.y + c.h) - Math.max(p.y, c.y);
      if (ox <= 0 || oy <= 0) return false;
      return (ox * oy) / (c.w * c.h) > 0.5;
    });
    if (!clash) picks.push(c);
    if (picks.length >= Math.max(1, count)) break;
  }
  return picks;
}

function centeredBox(width, height, bw, bh) {
  return { x: Math.round((width - bw) / 2), y: Math.round((height - bh) / 2), w: bw, h: bh, score: 0 };
}

/** 最好的那一扇窗。没有内容（纯色图）时退回居中。 */
export function bestCrop(data, width, height, opts) {
  const picks = rankCrops(data, width, height, opts, 1);
  if (picks.length) return picks[0];
  const { w, h } = windowSize(width, height, opts);
  return centeredBox(width, height, w, h);
}

/** 把裁剪框转成 state.crop 用的整数字节（左上角 + 宽高，源图坐标系）。 */
export function cropOf(box, width, height) {
  const w = clamp(Math.round(box.w), 1, Math.max(1, width));
  const h = clamp(Math.round(box.h), 1, Math.max(1, height));
  const x = clamp(Math.round(box.x), 0, Math.max(0, width - w));
  const y = clamp(Math.round(box.y), 0, Math.max(0, height - h));
  return { x, y, w, h };
}

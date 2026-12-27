/**
 * 时间合成：把一叠连拍压成一张，留下「这几十秒里出现过的东西」。
 *
 * 车灯在夜里划过去、星星绕北极转、云被风吹成丝，单张照片里全是没有的 ——
 * 它们只在时间里存在。做法是把同一机位的连拍逐像素叠起来，
 * 每一格取「这一段时间里最亮的那个样子」。
 *
 * 三条判据：
 *
 * ① 按亮度挑**整颗像素**，不是三个通道各自取最大。逐通道取最大值会让红通道
 *    来自第三张、蓝通道来自第七张，一条白色的车灯轨迹会变成一条彩色噪点河，
 *    那是错的 —— 车灯在白炽和 LED 之间变色是真的，但同一时刻它只有一个颜色。
 *
 * ② 阈值量的是「比这片地方的底色亮了多些」，不是绝对亮度。夜景天空本身就
 *    二十几级，拿 30 当门槛会把整片天空都算成「有东西」，星星反而被淹掉；
 *    所以先估一个底色（所有帧的中位数），只有超出的部分才参与竞争。
 *
 * ③ 淡入淡出不改最亮值，只改累积模式的权重。轨迹的头尾是「这张拍到了、
 *    前一张还没到」，本来就不该均匀 —— 但取最亮这件事跟权重无关，
 *    强行加权只会让轨迹变暗、露出断口。
 */

const KR = 0.299;
const KG = 0.587;
const KB = 0.114;

export const MODES = [
  ["brightest", "取最亮（星轨 / 车灯）"],
  ["accumulate", "累积叠加（光绘）"],
  ["average", "平均（云彩拉丝）"],
];

export const DEFAULT = { mode: "brightest", threshold: 8, fade: 0, strength: 100 };

export const MIN_THRESHOLD = 0;
export const MAX_THRESHOLD = 60;
export const MIN_FRAMES = 2;
export const MAX_FADE = 100;
/** 累积模式每一格的固有色贡献上限：叠太多会一路糊成白斑 */
export const ACCUM_GAIN = 1.6;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts) {
  const raw = opts ?? {};
  const mode = MODES.some((m) => m[0] === raw.mode) ? raw.mode : DEFAULT.mode;
  return {
    mode,
    threshold: clamp(num(raw.threshold, DEFAULT.threshold), MIN_THRESHOLD, MAX_THRESHOLD),
    fade: clamp(num(raw.fade, DEFAULT.fade), 0, MAX_FADE),
    strength: clamp(num(raw.strength, DEFAULT.strength), 0, 100),
  };
}

export function isIdentity(opts) {
  const o = normalize(opts);
  return o.strength <= 0.5;
}

export function lumaOf(data, i) {
  return data[i] * KR + data[i + 1] * KG + data[i + 2] * KB;
}

/**
 * 底色：所有帧逐像素的中位数亮度，再取整幅中位数。
 *
 * 用「逐像素中位数再来一次中位数」而不是「整帧平均」：整帧平均会被大片高光
 * （月亮、路灯）拽上去，底色一高，阈值就形同虚设。
 */
export function baseOf(frames, width, height) {
  const usable = (frames ?? []).filter((f) => f && f.data && f.data.length >= width * height * 4);
  if (!usable.length) return 0;
  const n = Math.floor(width) * Math.floor(height);
  const step = Math.max(1, Math.floor(n / 4096));
  const samples = [];
  for (let i = 0; i < n; i += step) {
    const j = i * 4;
    const vals = usable.map((f) => lumaOf(f.data, j)).sort((a, b) => a - b);
    samples.push(vals[Math.floor(vals.length / 2)]);
  }
  samples.sort((a, b) => a - b);
  return samples.length ? samples[Math.floor(samples.length / 2)] : 0;
}

/**
 * 合。frames[0] 当基准画布，其余按模式叠上去。
 * 返回 { data, touched, count, base, mode }
 */
export function stackFrames(frames, width, height, opts) {
  const o = normalize(opts);
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const size = w * h * 4;
  const list = (frames ?? []).filter(
    (f) => f && f.data && f.data.length >= size && Math.floor(f.width) === w && Math.floor(f.height) === h,
  );
  const base = baseOf(list, w, h);
  const out = new Uint8ClampedArray(size);
  if (!list.length) return { data: out, touched: 0, count: 0, base, mode: o.mode };
  out.set(list[0].data.subarray(0, size));
  const count = list.length;
  if (count < MIN_FRAMES || o.strength <= 0.5) {
    return { data: out, touched: 0, count, base, mode: o.mode };
  }

  const k = o.strength / 100;
  const thr = base + o.threshold;
  const n = w * h;
  const fadeK = o.fade / 100;
  let touched = 0;

  if (o.mode === "average") {
    // 云彩拉丝：就是要平均，但按 fade 给头尾轻一点，免得开头结尾硬切
    const weight = (idx) => {
      if (fadeK <= 0 || count < 3) return 1;
      const t = idx / (count - 1);
      const wgt = Math.min(1, Math.min(t, 1 - t) / Math.max(1e-6, fadeK * 0.5));
      return Math.max(0.02, wgt);
    };
    const weights = list.map((_, idx) => weight(idx));
    const total = weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < n; i += 1) {
      const j = i * 4;
      if (list[0].data[j + 3] === 0) continue;
      const mean = [0, 0, 0];
      for (let c = 0; c < 3; c += 1) {
        let sum = 0;
        for (let f = 0; f < count; f += 1) sum += list[f].data[j + c] * weights[f];
        mean[c] = sum / total;
      }
      let moved = false;
      for (let c = 0; c < 3; c += 1) {
        const v = mean[c];
        const before = out[j + c];
        if (Math.abs(v - before) > 0.5) moved = true;
        out[j + c] = before + (v - before) * k;
      }
      if (moved) touched += 1;
    }
    return { data: out, touched, count, base, mode: o.mode };
  }

  for (let i = 0; i < n; i += 1) {
    const j = i * 4;
    if (list[0].data[j + 3] === 0) continue;
    if (o.mode === "brightest") {
      let bestLuma = -1;
      let bestFrame = -1;
      for (let f = 0; f < count; f += 1) {
        const px = list[f].data;
        if (px[j + 3] === 0) continue;
        const l = lumaOf(px, j);
        if (l < thr) continue;
        if (l > bestLuma) {
          bestLuma = l;
          bestFrame = f;
        }
      }
      if (bestFrame < 0) continue;
      const src = list[bestFrame].data;
      let moved = false;
      for (let c = 0; c < 3; c += 1) {
        const v = src[j + c];
        const before = out[j + c];
        if (v !== before) moved = true;
        out[j + c] = before + (v - before) * k;
      }
      if (moved) touched += 1;
    } else {
      // accumulate：把每一格「比底色多出来的部分」按 screen 叠回去
      let r = out[j];
      let g = out[j + 1];
      let b = out[j + 2];
      for (let f = 0; f < count; f += 1) {
        const px = list[f].data;
        if (px[j + 3] === 0) continue;
        const l = lumaOf(px, j);
        if (l < thr) continue;
        const gain = Math.min(1, (l - thr) / Math.max(4, 255 - thr)) * ACCUM_GAIN;
        const kk = k * gain;
        if (kk <= 0.004) continue;
        r += ((255 - r) * px[j]) / 255 * kk;
        g += ((255 - g) * px[j + 1]) / 255 * kk;
        b += ((255 - b) * px[j + 2]) / 255 * kk;
      }
      const nr = clamp(r, 0, 255);
      const ng = clamp(g, 0, 255);
      const nb = clamp(b, 0, 255);
      if (nr !== out[j] || ng !== out[j + 1] || nb !== out[j + 2]) touched += 1;
      out[j] = nr;
      out[j + 1] = ng;
      out[j + 2] = nb;
    }
  }
  return { data: out, touched, count, base, mode: o.mode };
}

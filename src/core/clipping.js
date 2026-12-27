/**
 * 裁切警告：把被压到纯黑、纯白、或者某个通道单独爆掉的像素**标在图上**。
 *
 * 跟「直方图」的分工（这是它存在的理由）：
 *   直方图说「3.2% 的像素压在纯白」，但它只给一个比例和一根柱子，
 *   **不告诉你在哪里**。一片过曝的天空和几十个分散的高光点，直方图上长得一样，
 *   处理办法完全不同：前者要减曝光重拍，后者可能只是灯泡反光，根本不用管。
 *   所以这个工具画的是**位置**，不是统计。
 *
 * 跟「色阶 / 曲线」的分工：
 *   那两个是**改**画面的，这个是**看**画面的 —— 它只产出掩膜和叠加图，
 *   除非显式调「救回量」，否则不动原始像素。
 *
 * 零 DOM：只吃 RGBA 数组，返回掩膜和统计；配色和画法交给面板。
 */

export const VIEWS = [
  ["overlay", "叠在图上"],
  ["mask", "只看掩膜"],
];

export const DEFAULT = {
  high: 255, // 亮度 >= 这个值算高光溢出
  low: 0, // 亮度 <= 这个值算阴影死黑
  highTol: 0, // 留一点余量，探针/相机直方图常说「253 以上已经没了」
  lowTol: 0,
  channel: false, // 是否也标「单通道爆掉」（红花只剩红色通道时提示）
  strength: 55, // 掩膜不透明度，%
  view: "overlay",
  highColor: "#ff2d55",
  lowColor: "#00c2ff",
  zebra: false, // 斜纹条带，而不是实心色块
  zebraGap: 6, // 条纹周期，像素
  rescue: 0, // 0 = 只看；> 0 = 把压死的部分拉回来多少
};

export const MIN_LEVEL = 0;
export const MAX_LEVEL = 255;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const num = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

export function normalize(opts) {
  const o = opts ?? {};
  const view = VIEWS.some(([k]) => k === o.view) ? o.view : DEFAULT.view;
  const high = clamp(Math.round(num(o.high, DEFAULT.high)), MIN_LEVEL, MAX_LEVEL);
  const low = clamp(Math.round(num(o.low, DEFAULT.low)), MIN_LEVEL, MAX_LEVEL);
  return {
    // 高低不能交叉：反了就换回来，否则后面两个判断同时成立
    high: Math.max(high, low),
    low: Math.min(high, low),
    highTol: clamp(Math.round(num(o.highTol, DEFAULT.highTol)), 0, 32),
    lowTol: clamp(Math.round(num(o.lowTol, DEFAULT.lowTol)), 0, 32),
    channel: !!o.channel,
    strength: clamp(num(o.strength, DEFAULT.strength), 0, 100),
    view,
    highColor: typeof o.highColor === "string" && o.highColor ? o.highColor : DEFAULT.highColor,
    lowColor: typeof o.lowColor === "string" && o.lowColor ? o.lowColor : DEFAULT.lowColor,
    zebra: !!o.zebra,
    zebraGap: clamp(Math.round(num(o.zebraGap, DEFAULT.zebraGap)), 2, 40),
    rescue: clamp(num(o.rescue, DEFAULT.rescue), 0, 100),
  };
}

/** 只「看」的时候完全不动像素。 */
export function isIdentity(opts) {
  return normalize(opts).rescue === 0;
}

/**
 * 实际生效的阈值。`highTol` 是「还差多少就算溢出」，所以它**降低**判定线：
 * highTol=2、high=255 时，253 就已经算溢出了。
 */
export function thresholds(opts) {
  const o = normalize(opts);
  return {
    high: clamp(o.high - o.highTol, MIN_LEVEL, MAX_LEVEL),
    low: clamp(o.low + o.lowTol, MIN_LEVEL, MAX_LEVEL),
  };
}

/** 一个像素算哪种裁切。0 = 没有，1 = 高光，2 = 阴影。 */
export function classify(r, g, b, th, channelMode) {
  const lum = (r * 299 + g * 587 + b * 114) / 1000;
  if (lum >= th.high) return 1;
  if (lum <= th.low) return 2;
  if (channelMode) {
    // 单通道爆掉：亮度还没到顶，但某个通道已经顶到 255 或压到 0，
    // 这时候颜色已经变了 —— 比如大红的花，红通道先饱和，花瓣就糊成一片。
    if (r >= 255 || g >= 255 || b >= 255) return 3;
    if (r <= 0 || g <= 0 || b <= 0) return 4;
  }
  return 0;
}

/**
 * 扫一遍，返回掩膜和统计。
 *
 * @param {Uint8ClampedArray} data RGBA
 * @returns {{mask:Uint8Array, width:number, height:number, counts:object, total:number, ratio:object}}
 *          mask[i] 对应第 i 个像素的类别（0/1/2/3/4）
 */
export function scan(data, width, height, opts, maskIn) {
  const o = normalize(opts);
  const th = thresholds(o);
  const w = Math.max(0, Math.round(Number(width) || 0));
  const h = Math.max(0, Math.round(Number(height) || 0));
  const n = w * h;
  const mask = maskIn ?? new Uint8Array(n);
  const counts = { high: 0, low: 0, channelHigh: 0, channelLow: 0 };
  let total = 0;

  for (let i = 0; i < n; i++) {
    const j = i * 4;
    // 全透明像素不算：它们既不是高光也不是阴影，算进去会让比例虚高
    if (data[j + 3] === 0) continue;
    total += 1;
    const c = maskIn ? maskIn[i] : classify(data[j], data[j + 1], data[j + 2], th, o.channel);
    mask[i] = c;
    if (c === 1) counts.high += 1;
    else if (c === 2) counts.low += 1;
    else if (c === 3) counts.channelHigh += 1;
    else if (c === 4) counts.channelLow += 1;
  }

  const denom = total || 1;
  return {
    mask,
    width: w,
    height: h,
    counts,
    total,
    th,
    ratio: {
      high: counts.high / denom,
      low: counts.low / denom,
      channelHigh: counts.channelHigh / denom,
      channelLow: counts.channelLow / denom,
      any: (counts.high + counts.low + counts.channelHigh + counts.channelLow) / denom,
    },
  };
}

/**
 * 把掩膜叠到画面上。返回**新的** ImageData 数据之外还改传入的 out 数组，
 * 也不动 data —— 探针要能拿到原始像素做对比。
 *
 * @param {Uint8ClampedArray} data 原图 RGBA
 * @param {Uint8Array} mask scan() 的掩膜
 * @param {object} opts
 * @param {{r:number,g:number,b:number}} highRgb
 * @returns {{out:Uint8ClampedArray, marked:number}}
 */
export function paint(data, mask, opts, highRgb, lowRgb, out, width) {
  const o = normalize(opts);
  const dst = out ?? new Uint8ClampedArray(data.length);
  if (dst !== data) dst.set(data);
  const a = o.strength / 100;
  const gap = Math.max(2, o.zebraGap);
  const n = mask.length;
  // 斑马纹要知道真实宽度才能画斜条 —— 用 sqrt(n) 猜在非正方形图上会歪
  const w = Math.max(1, Math.round(Number(width) || Math.sqrt(n) || 1));
  let marked = 0;

  for (let i = 0; i < n; i++) {
    const c = mask[i];
    if (!c) continue;
    marked += 1;
    // 斑马纹：按 (x + y) 切条，斜 45°，肉眼最容易分辨，也不会跟图里的竖线混
    if (o.zebra) {
      const x = i % w;
      const y = (i / w) | 0;
      if (((x + y) % gap) >= gap / 2) continue;
    }
    const col = c === 1 || c === 3 ? highRgb : lowRgb;
    const j = i * 4;
    dst[j] = dst[j] * (1 - a) + col.r * a;
    dst[j + 1] = dst[j + 1] * (1 - a) + col.g * a;
    dst[j + 2] = dst[j + 2] * (1 - a) + col.b * a;
  }
  return { out: dst, marked };
}

/**
 * 「救回」：把压死的高光往中间拉一点，把糊成一片的阴影提一点。
 *
 * 注意这**不是**能凭空恢复细节 —— 压到 255 的像素信息已经没了，
 * 这里只是把死白变成灰白，让画面不至于刺眼。面板上必须说清楚。
 */
export function rescue(data, mask, opts, out) {
  const o = normalize(opts);
  const dst = out ?? new Uint8ClampedArray(data.length);
  if (dst !== data) dst.set(data);
  if (o.rescue <= 0) return { out: dst, changed: 0 };
  const k = o.rescue / 100;
  let changed = 0;
  for (let i = 0; i < mask.length; i++) {
    const c = mask[i];
    if (c !== 1 && c !== 2) continue;
    const j = i * 4;
    let touched = false;
    for (let ch = 0; ch < 3; ch++) {
      const v = dst[j + ch];
      if (c === 1) {
        // 高光：往 235 拉，留一点白但不再死白
        const t = 235;
        if (v > t) {
          dst[j + ch] = Math.round(v - (v - t) * k);
          touched = true;
        }
      } else {
        // 阴影：往 20 提，留一点黑但不糊
        const t = 20;
        if (v < t) {
          dst[j + ch] = Math.round(v + (t - v) * k);
          touched = true;
        }
      }
    }
    if (touched) changed += 1;
  }
  return { out: dst, changed };
}

/** 一次做完：扫 + 叠 + 救。面板和测试都用这个，免得两边顺序不一致。 */
export function applyClipping(data, width, height, opts, rgb, maskIn) {
  const o = normalize(opts);
  // maskIn：外部算好的掩膜。「只看掩膜」模式下底子是灰的，必须用原图的掩膜，
  // 不能在灰底上重新扫 —— 灰底既不是纯白也不是纯黑，扫不出东西。
  const s = maskIn ? scan(data, width, height, o, maskIn) : scan(data, width, height, o);
  const hi = rgb?.high ?? hexToRgb(o.highColor);
  const lo = rgb?.low ?? hexToRgb(o.lowColor);
  let out = data;
  const r1 = rescue(out, s.mask, o);
  out = r1.out;
  const p = paint(out, s.mask, o, hi, lo, undefined, width);
  return { ...s, data: p.out, marked: p.marked, rescued: r1.changed };
}

export function hexToRgb(hex) {
  const h = String(hex ?? "").replace("#", "").trim();
  // 必须是合法十六进制：parseInt("zz", 16) 返回 NaN，不会抛
  if (!/^[0-9a-fA-F]+$/.test(h)) return { r: 255, g: 0, b: 0 };
  if (h.length === 3) {
    return { r: parseInt(h[0] + h[0], 16), g: parseInt(h[1] + h[1], 16), b: parseInt(h[2] + h[2], 16) };
  }
  if (h.length === 6) {
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
  }
  return { r: 255, g: 0, b: 0 };
}

/** 一句话结论。面板和状态栏都用它，避免两处措辞不一致。 */
export function verdict(stats) {
  const { ratio } = stats;
  if (stats.total === 0) return "这张图是空的";
  const pct = (v) => (v * 100).toFixed(v >= 0.1 ? 0 : 1);
  const parts = [];
  if (ratio.high > 0.00001) parts.push(`高光 ${pct(ratio.high)}%`);
  if (ratio.low > 0.00001) parts.push(`阴影 ${pct(ratio.low)}%`);
  if (ratio.channelHigh > 0.00001) parts.push(`单通道顶到 ${pct(ratio.channelHigh)}%`);
  if (ratio.channelLow > 0.00001) parts.push(`单通道压零 ${pct(ratio.channelLow)}%`);
  if (!parts.length) return "没有裁切 —— 这张图的层次是完整的";
  if (ratio.high > 0.05) return `${parts.join("，")}；高光偏多，会丢细节`;
  if (ratio.low > 0.05) return `${parts.join("，")}；阴影偏多，暗部会糊成一块`;
  return parts.join("，");
}

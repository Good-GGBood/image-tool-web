/**
 * 色键抠像：绿幕 / 蓝幕。
 *
 * 和「抠图」面板不是一件事：那个是拿你点的像素当样本往外长一片（魔法棒），
 * 这个是不管画面上有什么，只要是那个颜色就抠掉 —— 拍视频用的那块布。
 *
 * 判据用的是色度平面上的方向，不是「离绿色多远」：
 *   - 把中灰当原点，算出每个像素的色度向量 (cb, cr)。
 *   - 幕布色的方向是固定的一条线，只有「沿着这条线走够远」的像素才算幕布。
 *   - 只比距离不行：中灰离纯绿 127、青色离纯绿 127，两个一样远，灰背景会被一起抠掉。
 *     加方向投影之后，中灰的投影是 0、青色 34、纯绿 84，三者分得开。
 *
 * 暗部要按亮度补偿：同一块布在阴影里的色度幅度会等比缩小（0,110,40 的投影只有 52，
 * 纯绿是 84），不补的话褶子和脚下永远抠不干净。
 *
 * 零 DOM：只吃 {data,width,height} 与参数。
 */

/** 预置的两个幕布色。 */
export const KEYS = [
  ["green", "绿幕", "#00b140"],
  ["blue", "蓝幕", "#0047bb"],
];

export const DEFAULT = {
  key: "green",
  color: "",
  strength: 0,
  tolerance: 42,
  softness: 30,
  despill: 60,
  shrink: 0,
};

const MAX_TOL = 100;
const MAX_SOFT = 100;
const MAX_DESPILL = 100;
const MAX_SHRINK = 100;
const LIFT_AT = 110;
const LIFT_CAP = 2.6;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** #rrggbb / #rgb / rgb() 都认；认不出给 null。 */
export function parseColor(text) {
  if (typeof text !== "string") return null;
  const s = text.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(s)) {
    return [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
  }
  if (/^#[0-9a-f]{3}$/.test(s)) {
    return [parseInt(s[1] + s[1], 16), parseInt(s[2] + s[2], 16), parseInt(s[3] + s[3], 16)];
  }
  const m = s.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
  return null;
}

/** 面板要用的实际幕布色：给了 color 就用它，否则按预设。 */
export function colorOf(opts) {
  const o = opts ?? {};
  const custom = parseColor(o.color);
  if (custom) return custom;
  const hit = KEYS.find(([key]) => key === (o.key ?? DEFAULT.key));
  return parseColor(hit ? hit[2] : KEYS[0][2]);
}

/** 幕布色的色度向量（中灰为原点），判据的核心。 */
export function keyVector(opts) {
  const [r, g, b] = colorOf(opts);
  const cb = -0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 0.5 * r - 0.418688 * g - 0.081312 * b;
  const len = Math.hypot(cb, cr);
  return { cb, cr, len: len > 1 ? len : 1 };
}

export function normalize(opts) {
  const o = opts ?? {};
  const key = KEYS.some(([k]) => k === o.key) ? o.key : DEFAULT.key;
  return {
    key,
    color: typeof o.color === "string" ? o.color.trim() : "",
    strength: clamp(num(o.strength, DEFAULT.strength), 0, 100),
    tolerance: clamp(num(o.tolerance, DEFAULT.tolerance), 0, MAX_TOL),
    softness: clamp(num(o.softness, DEFAULT.softness), 0, MAX_SOFT),
    despill: clamp(num(o.despill, DEFAULT.despill), 0, MAX_DESPILL),
    shrink: clamp(num(o.shrink, DEFAULT.shrink), 0, MAX_SHRINK),
  };
}

/** 强度是 0 就等于没开 —— 换了幕布色但强度还是 0，不该悄悄改图。 */
export function isIdentity(opts) {
  return !(normalize(opts).strength > 0.5);
}

/**
 * 三道门限，都按幕布色自己的色度长度换算，所以换幕布色不用重新调参。
 *   reach —— 投影走到多远算「这是幕布」。容差越大门限越低、抠得越多：
 *            容差 0 只抠正对幕布色的（要求 100% 投影），100 连偏绿一大截的也算（30%）。
 *   band  —— 投影方向的过渡带，也就是软边宽度。
 *   width —— 允许的方向偏差（垂直方向），越大越能容忍反光不均的幕布。
 */
export function gatesOf(opts) {
  const o = normalize(opts);
  const len = keyVector(o).len;
  const soft = o.softness / 100;
  const tol = o.tolerance / 100;
  return {
    reach: len * (0.8 - 0.55 * tol),
    band: Math.max(2, len * (0.06 + 0.35 * soft)),
    width: Math.max(5, len * (0.16 + 0.45 * soft)),
  };
}

/** 一个像素的色度投影、偏差，以及暗部补偿后的投影。 */
export function project(r, g, b, kv) {
  const cb = -0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 0.5 * r - 0.418688 * g - 0.081312 * b;
  const raw = (cb * kv.cb + cr * kv.cr) / kv.len;
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  // 只放大暗部，不压亮部：亮部照出来就是那个样子，压低会把白背景算成幕布。
  const lift = raw > 0 ? clamp(LIFT_AT / Math.max(y, 1), 1, LIFT_CAP) : 1;
  return {
    proj: raw * lift,
    perp: Math.abs((cb * kv.cr - cr * kv.cb) / kv.len),
  };
}

/** 由投影与偏差算覆盖率，两处共用同一套公式（面板读数与整幅处理必须一致）。 */
function coverOf(proj, perp, gates, opts) {
  if (!(proj > 0) || perp >= gates.width) return 0;
  const along = clamp((proj - gates.reach) / gates.band, 0, 1);
  if (along <= 0) return 0;
  const cov = along * clamp((gates.width - perp) / (gates.width * 0.55), 0, 1);
  if (!(opts.shrink > 0) || cov <= 0) return cov;
  // 收缩：把覆盖率整体往上抬，等于把留下的那一圈再削薄，去掉边缘残留的幕布色。
  return Math.pow(cov, 1 - opts.shrink * 0.006);
}

/** 单个像素被判成幕布的程度 0–1。面板与测试都能直接调。 */
export function coverageAt(r, g, b, opts) {
  const o = normalize(opts);
  const { proj, perp } = project(r, g, b, keyVector(o));
  return coverOf(proj, perp, gatesOf(o), o);
}

/**
 * 溢色的权重：越像幕布越该压，但压的量还要按「超出去多少」算 ——
 * 只按相似度压会把主体边缘的好颜色一起洗掉。
 */
export function spillWeight(proj, reach) {
  return clamp(proj / Math.max(1, reach), 0, 1);
}

/** 幕布色里最突出的那个通道：绿幕压绿、蓝幕压蓝。 */
export function spillChannel(opts) {
  const [r, g, b] = colorOf(opts);
  if (b >= r && b >= g) return 2;
  if (g >= r) return 1;
  return 0;
}

/**
 * 溢色抑制：幕布会把反光打到主体边缘。
 * 只压幕布那个通道，且按「这个像素有多像幕布」加权 ——
 * 一律压会把画面里的草地、绿叶一起洗灰。
 * @returns {{ch:number, value:number, k:number}|null}
 */
export function despillAt(r, g, b, opts) {
  const o = normalize(opts);
  if (!(o.despill > 0)) return null;
  const { proj } = project(r, g, b, keyVector(o));
  if (!(proj > 0)) return null;
  const ch = spillChannel(o);
  const px = [r, g, b];
  const v = px[ch];
  const mid = (px[(ch + 1) % 3] + px[(ch + 2) % 3]) / 2;
  if (!(v > mid + 1)) return null;
  const { reach } = gatesOf(o);
  const k = (o.despill / 100) * spillWeight(proj, reach);
  if (!(k > 0.002)) return null;
  return { ch, value: v - (v - mid) * k, k };
}

/**
 * 抠像。
 * @returns {{touched:boolean, cleared:number, soft:number}}
 */
export function chromakey(data, width, height, opts) {
  const o = normalize(opts);
  if (isIdentity(o) || !(width > 0) || !(height > 0) || data.length < width * height * 4) {
    return { touched: false, cleared: 0, soft: 0 };
  }
  const gates = gatesOf(o);
  const kv = keyVector(o);
  const k = o.strength / 100;
  const dk = o.despill / 100;
  const ch = spillChannel(o);
  let cleared = 0;
  let soft = 0;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const { proj, perp } = project(r, g, b, kv);

    if (proj > 0) {
      // 内联一份 coverOf 的算式：每个像素都走一遍函数调用，两千万像素就是两千万次。
      let cov = 0;
      if (perp < gates.width) {
        const along = clamp((proj - gates.reach) / gates.band, 0, 1);
        if (along > 0) cov = along * clamp((gates.width - perp) / (gates.width * 0.55), 0, 1);
      }
      if (cov > 0) {
        if (o.shrink > 0) cov = Math.pow(cov, 1 - o.shrink * 0.006);
        const cut = cov * k;
        data[i + 3] = Math.round(data[i + 3] * (1 - cut));
        if (data[i + 3] === 0) cleared++;
        else if (cut > 0.02) soft++;
      }
    }

    if (dk > 0 && proj > 0) {
      const v = data[i + ch];
      const mid = (data[i + ((ch + 1) % 3)] + data[i + ((ch + 2) % 3)]) / 2;
      if (v > mid + 1) {
        const amount = dk * spillWeight(proj, gates.reach);
        if (amount > 0.002) data[i + ch] = Math.round(v - (v - mid) * amount);
      }
    }
  }

  return { touched: true, cleared, soft };
}

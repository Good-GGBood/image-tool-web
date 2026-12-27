/**
 * 长阴影：从主体出发，沿一个方向把影子拉出去。
 *
 * 做法不是「按方向把遮罩平移几百次再叠起来」——那样 1000px 的图要跑几亿次加法。
 * 这里用倍增：一份遮罩和自己错开 k 步相或，就得到 2k 步的覆盖；
 * 于是 L 步只要 log2(L) 趟（默认 512 步也才 10 趟），每趟都是顺序扫一遍像素。
 *
 * 两条约定：
 *   - 影子从主体里长出来，所以起点是主体本身（含），不是主体的边缘外一圈；
 *   - `gap` 把影子整体往外挪几个像素，做出「主体浮在影子之上」的分离感。
 */

/** 主体怎么认：透明图看 alpha，白底产品图看亮度。 */
export const SOURCES = [
  ["alpha", "按透明通道"],
  ["luma", "按亮度（白底）"],
];

/** 六种常用影子色。 */
export const COLORS = ["#000000", "#1f2937", "#3b2f2a", "#0b3d5c", "#4a1f4a", "#ffffff"];

export const DEFAULT = {
  angle: 45,
  length: 26,
  opacity: 0,
  color: "#000000",
  from: "alpha",
  threshold: 128,
  feather: 2,
  gap: 0,
};

/** 五档常用配方。都不带 from/threshold —— 那是「主体怎么认」，跟风格无关。 */
export const PRESETS = [
  { key: "flat", label: "扁平投影", angle: 45, length: 30, opacity: 0.55, feather: 0, gap: 0, color: "#000000" },
  { key: "soft", label: "柔和", angle: 45, length: 26, opacity: 0.35, feather: 6, gap: 2, color: "#1f2937" },
  { key: "hard", label: "硬长影", angle: 45, length: 70, opacity: 0.85, feather: 0, gap: 0, color: "#000000" },
  { key: "float", label: "浮起", angle: 90, length: 22, opacity: 0.45, feather: 8, gap: 6, color: "#1f2937" },
  { key: "sticker", label: "贴纸", angle: 45, length: 14, opacity: 0.7, feather: 1, gap: 3, color: "#0b3d5c" },
];

/** 取一档预设，合并到默认值上。 */
export function presetOf(key) {
  const p = PRESETS.find((x) => x.key === key);
  return p ? { ...DEFAULT, ...p } : null;
}

export const MAX_FEATHER = 24;
export const MAX_GAP = 40;

const num = (v, fallback) => {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function rgb(hex) {
  const s = String(hex ?? "").replace("#", "");
  if (s.length !== 6) return [0, 0, 0];
  const n = Number.parseInt(s, 16);
  if (!Number.isFinite(n)) return [0, 0, 0];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function normalize(opts = {}) {
  const o = opts ?? {};
  const from = o.from === "luma" ? "luma" : "alpha";
  return {
    angle: ((num(o.angle, DEFAULT.angle) % 360) + 360) % 360,
    length: clamp(num(o.length, DEFAULT.length), 0, 100),
    opacity: clamp(num(o.opacity, DEFAULT.opacity), 0, 1),
    color: /^#[0-9a-f]{6}$/i.test(String(o.color ?? "")) ? String(o.color) : DEFAULT.color,
    from,
    threshold: clamp(num(o.threshold, DEFAULT.threshold), 0, 255),
    feather: clamp(num(o.feather, DEFAULT.feather), 0, MAX_FEATHER),
    gap: clamp(num(o.gap, DEFAULT.gap), 0, MAX_GAP),
  };
}

/** 强度与长度都是 0 的时候什么也不做。 */
export function isIdentity(opts) {
  if (!opts) return true;
  const o = normalize(opts);
  return !(o.opacity > 0.005 && o.length > 0.5);
}

/** 挑出主体：1 是主体，0 是背景。 */
export function maskFrom(data, width, height, opts) {
  const o = normalize(opts);
  const out = new Uint8Array(width * height);
  const t = o.threshold;
  for (let p = 0, i = 0; p < out.length; p++, i += 4) {
    const hit =
      o.from === "alpha"
        ? data[i + 3] >= t
        : data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114 <= t;
    out[p] = hit ? 1 : 0;
  }
  return out;
}

/** dst |= src 整体平移 (ox, oy)；越界的部分丢掉。 */
function orShift(dst, src, width, height, ox, oy) {
  const x0 = Math.max(0, ox);
  const x1 = Math.min(width, width + ox);
  const y0 = Math.max(0, oy);
  const y1 = Math.min(height, height + oy);
  for (let y = y0; y < y1; y++) {
    const row = y * width;
    const srcRow = (y - oy) * width - ox;
    for (let x = x0; x < x1; x++) {
      if (src[srcRow + x]) dst[row + x] = 1;
    }
  }
}

/**
 * 沿方向铺开 steps 步的遮罩覆盖（含起点）。
 * 倍增：S(2k) = S(k) ∪ S(k) 平移 k 步；不足 2 的幂的部分按二进制补上。
 */
export function spread(mask, width, height, dx, dy, steps) {
  if (steps < 1) return mask.slice();
  // levels[i] 覆盖 2^i 步（含起点）
  const levels = [mask];
  while (1 << levels.length <= steps) {
    const span = 1 << (levels.length - 1);
    const prev = levels[levels.length - 1];
    const next = new Uint8Array(prev.length);
    next.set(prev);
    orShift(next, prev, width, height, Math.round(dx * span), Math.round(dy * span));
    levels.push(next);
  }
  let out = levels[levels.length - 1].slice();
  let covered = 1 << (levels.length - 1);
  let rest = steps - covered;
  // 余下的步数按二进制从高位往低位补
  for (let bit = levels.length - 1; bit >= 0; bit--) {
    const span = 1 << bit;
    if (span > rest) continue;
    const shifted = new Uint8Array(out.length);
    shifted.set(out);
    orShift(shifted, levels[bit], width, height, Math.round(dx * covered), Math.round(dy * covered));
    out = shifted;
    covered += span;
    rest -= span;
  }
  return out;
}

function boxH(src, dst, width, height, radius) {
  const span = radius * 2 + 1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    for (let x = -radius; x <= radius; x++) sum += src[row + clamp(x, 0, width - 1)];
    for (let x = 0; x < width; x++) {
      dst[row + x] = sum / span;
      sum -= src[row + clamp(x - radius, 0, width - 1)];
      sum += src[row + clamp(x + radius + 1, 0, width - 1)];
    }
  }
}

function boxV(src, dst, width, height, radius) {
  const span = radius * 2 + 1;
  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let y = -radius; y <= radius; y++) sum += src[clamp(y, 0, height - 1) * width + x];
    for (let y = 0; y < height; y++) {
      dst[y * width + x] = sum / span;
      sum -= src[clamp(y - radius, 0, height - 1) * width + x];
      sum += src[clamp(y + radius + 1, 0, height - 1) * width + x];
    }
  }
}

/**
 * 柔和边缘：横一趟、竖一趟算一次，做两遍（近似高斯）。
 * 羽化值按 1/3 折算成半径 —— 实测羽化 3 就是这个半径下的一道细糊边。
 */
function soften(plane, width, height, feather) {
  if (feather <= 0) return plane;
  const radius = Math.max(1, Math.round(feather / 3));
  const a = Float32Array.from(plane);
  const b = new Float32Array(plane.length);
  for (let pass = 0; pass < 2; pass++) {
    boxH(a, b, width, height, radius);
    boxV(b, a, width, height, radius);
  }
  return a;
}

/**
 * 画长阴影。
 * @returns {{touched:boolean, pixels:number}}
 */
export function longShadow(data, width, height, opts) {
  if (isIdentity(opts) || width < 1 || height < 1 || data.length < width * height * 4) {
    return { touched: false, pixels: 0 };
  }
  const o = normalize(opts);
  const mask = maskFrom(data, width, height, o);
  const area = width * height;
  let base = 0;
  for (let i = 0; i < area; i++) base += mask[i];
  if (!base) return { touched: false, pixels: 0 };

  const rad = (o.angle * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dy = Math.sin(rad);
  const short = Math.min(width, height);
  const reach = Math.max(1, Math.round((o.length / 100) * short));
  const gap = Math.round((o.gap / 100) * reach);

  let plane = spread(mask, width, height, dx, dy, reach + 1);
  if (gap > 0) {
    const moved = new Uint8Array(area);
    orShift(moved, plane, width, height, Math.round(dx * gap), Math.round(dy * gap));
    plane = moved;
  }
  let alpha = plane;
  if (o.feather > 0) alpha = soften(plane, width, height, o.feather);

  const [cr, cg, cb] = rgb(o.color);
  // 影子颜色是「往这个颜色上压」：纯黑满强度压到 0，纯白等于什么都不做。
  const kr = 1 - o.opacity * (1 - cr / 255);
  const kg = 1 - o.opacity * (1 - cg / 255);
  const kb = 1 - o.opacity * (1 - cb / 255);
  let pixels = 0;
  for (let p = 0, i = 0; p < area; p++, i += 4) {
    if (alpha[p] <= 0.004) continue;
    // 主体本身不压暗：影子从主体后面长出来，盖到主体上就成脏块了
    if (mask[p]) continue;
    const k = alpha[p] > 1 ? 1 : alpha[p];
    if (data[i + 3] === 0) {
      // 透明的地方影子不能凭空消失 —— 抠好的 logo 叠到别处之前，影子得跟它一起走
      data[i] = cr;
      data[i + 1] = cg;
      data[i + 2] = cb;
      data[i + 3] = Math.round(255 * k * o.opacity);
      pixels++;
      continue;
    }
    const fr = 1 - (1 - kr) * k;
    const fg = 1 - (1 - kg) * k;
    const fb = 1 - (1 - kb) * k;
    data[i] = data[i] * fr;
    data[i + 1] = data[i + 1] * fg;
    data[i + 2] = data[i + 2] * fb;
    pixels++;
  }
  return { touched: pixels > 0, pixels };
}

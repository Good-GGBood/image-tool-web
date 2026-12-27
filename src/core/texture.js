// 纹理叠加：给画面压一层承印物的质感（纸纹、画布、磨砂、划痕）。
//
// 四件事必须成立，否则这就是一张贴纸：
// 1. 纹理是算出来的，不是 Math.random() —— 预览、导出、撤销重做必须得到同一张图。
// 2. 纹理的"中性值"是 0，不是 0.5。正片叠底的中性是白（1）、滤色的中性是黑（0），
//    叠加与柔光的中性是灰（0.5）—— 四种模式的中性点根本不一样。统一成「偏离量 d ∈ [-1,1]」
//    之后每种模式各自套自己的公式，同一个 d 在四种模式下都表示"和没压一样"。
// 3. 强度是混合不是替换：满强度才整档生效，一半强度只压一半。
// 4. 颗粒是感光层里的银盐、纹理是纸本身 —— 两份噪声必须各算各的，不能共用种子格子。

export const DEFAULT = { kind: "none", strength: 0, scale: 1, blend: "multiply", seed: 5 };

export const MAX_STRENGTH = 100;
export const MIN_SCALE = 0.4;
export const MAX_SCALE = 4;

export const KINDS = [
  ["paper", "纸纹"],
  ["canvas", "画布"],
  ["frost", "磨砂"],
  ["scratch", "划痕"],
];

export const BLENDS = [
  ["multiply", "正片叠底"],
  ["overlay", "叠加"],
  ["softlight", "柔光"],
  ["screen", "滤色"],
];

export const PRESETS = [
  { key: "none", label: "不压", kind: "none", strength: 0, scale: 1, blend: "multiply" },
  { key: "paper", label: "素描纸", kind: "paper", strength: 38, scale: 1, blend: "multiply" },
  { key: "canvas", label: "粗画布", kind: "canvas", strength: 46, scale: 1, blend: "overlay" },
  { key: "frost", label: "磨砂", kind: "frost", strength: 55, scale: 1.5, blend: "softlight" },
  { key: "scratch", label: "旧片划痕", kind: "scratch", strength: 30, scale: 1, blend: "screen" },
];

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** 32 位整数哈希，返回 -1..1。与胶片颗粒同族但换了一组乘数，两份噪声互不相关。 */
function hash2(x, y, seed) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 2147483648 - 1;
}

/** 平滑插值的格点噪声：格距 1，双线性 + smoothstep，返回 -1..1。 */
function valueNoise(x, y, seed) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash2(x0, y0, seed);
  const b = hash2(x0 + 1, y0, seed);
  const c = hash2(x0, y0 + 1, seed);
  const d = hash2(x0 + 1, y0 + 1, seed);
  const top = a + (b - a) * sx;
  const bot = c + (d - c) * sx;
  return top + (bot - top) * sy;
}

/** 多倍频叠加：低频定大块、高频定细节，各占一半权重。 */
function fbm(x, y, seed, octaves = 3) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let fx = x;
  let fy = y;
  for (let i = 0; i < octaves; i += 1) {
    sum += valueNoise(fx, fy, seed + i * 37) * amp;
    norm += amp;
    amp *= 0.5;
    fx *= 2;
    fy *= 2;
  }
  return sum / norm;
}

export function normalize(opts) {
  const o = opts ?? {};
  const blend = BLENDS.some(([k]) => k === o.blend) ? o.blend : DEFAULT.blend;
  return {
    kind: o.kind === "none" || KINDS.some(([k]) => k === o.kind) ? o.kind : "none",
    strength: clamp(num(o.strength, 0), 0, MAX_STRENGTH),
    scale: clamp(num(o.scale, 1), MIN_SCALE, MAX_SCALE),
    blend,
    seed: Math.abs(Math.round(num(o.seed, DEFAULT.seed))) % 100000,
  };
}

export function isIdentity(opts) {
  const o = normalize(opts);
  return o.kind === "none" || o.strength < 0.5;
}

/**
 * 纹理在 (x, y) 处的偏离量，-1..1，0 表示与不压一样。
 * @param {string} kind
 * @param {number} scale 越大纹理越粗（格子边长按 scale 像素算）
 */
export function deviationAt(kind, x, y, scale = 1, seed = DEFAULT.seed) {
  const u = x / Math.max(MIN_SCALE, scale);
  const v = y / Math.max(MIN_SCALE, scale);
  switch (kind) {
    case "paper": {
      // 纸纹：细碎的纤维 + 一点点大块不匀（同一张纸也不是纯平的）
      const fiber = fbm(u * 0.85, v * 2.6, seed, 3) * 0.72;
      const blotch = valueNoise(u * 0.12, v * 0.12, seed + 11) * 0.28;
      return clamp(fiber + blotch, -1, 1);
    }
    case "canvas": {
      // 画布：经纬两向的织纹，交叉处最亮（凸起的纱线顶到了印版）
      const warp = Math.sin(u * 2.1);
      const weft = Math.sin(v * 2.1);
      const weave = (warp + weft) / 2;
      const fuzz = fbm(u * 3.4, v * 3.4, seed + 5, 2) * 0.3;
      return clamp(weave * 0.8 + fuzz, -1, 1);
    }
    case "frost": {
      // 磨砂：高频细砂，没有大结构
      return clamp(fbm(u * 5.5, v * 5.5, seed + 3, 2), -1, 1);
    }
    case "scratch": {
      // 划痕：稀疏的细线。按行分桶，只有落在特定行上的像素才被划到。
      const row = Math.floor(v * 0.5);
      const lane = hash2(0, row, seed + 21);
      const onLane = Math.abs(lane) > 0.82 ? 1 : 0;
      if (!onLane) return 0;
      // 行内沿 x 方向断续，划痕不是一笔到底
      const broken = valueNoise(u * 0.5, row * 3.1, seed + 9);
      const depth = Math.pow(Math.abs(lane), 3) * (broken > -0.1 ? 1 : 0.25);
      return clamp(depth * 1.4, -1, 1);
    }
    default:
      return 0;
  }
}

/**
 * 把偏离量按混合模式套到通道值上（都是 0..1 的浮点）。d=0 时四种模式都精确等于原值。
 *
 * 正片叠底与滤色是单向的：纸只挡光不发光，所以叠底用 |d| 只会压暗（连纯白都压成纸色）；
 * 划痕是反光，滤色用 |d| 只会提亮（连纯黑都能提出一道亮线）。
 * 要双向起伏（凹下去的坑和凸起来的纱线）用叠加或柔光，这两个模式对 d 的正负敏感。
 */
export function blendChannel(channel, d, blend) {
  const c = clamp(channel, 0, 1);
  const k = clamp(d, -1, 1);
  switch (blend) {
    case "screen":
      return c + Math.abs(k) * 0.8 * (1 - c);
    case "overlay":
      return c + k * (c < 0.5 ? c : 1 - c);
    case "softlight":
      return c + k * 2 * c * (1 - c);
    default:
      return c * (1 - Math.abs(k) * 0.85);
  }
}

/**
 * @param {Uint8ClampedArray} data RGBA
 * @returns {{touched:boolean, kind:string}}
 */
export function applyTexture(data, width, height, opts) {
  const o = normalize(opts);
  if (o.kind === "none" || o.strength < 0.5) return { touched: false, kind: o.kind };
  const s = o.strength / MAX_STRENGTH;
  const n = width * height;
  for (let y = 0, p = 0, i = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1, p += 1, i += 4) {
      if (data[i + 3] === 0) continue;
      const d = deviationAt(o.kind, x, y, o.scale, o.seed);
      if (d === 0) continue;
      for (let c = 0; c < 3; c += 1) {
        const v = data[i + c] / 255;
        const next = blendChannel(v, d, o.blend);
        data[i + c] = (v + (next - v) * s) * 255;
      }
    }
  }
  return { touched: true, kind: o.kind };
}

export function presetOf(key) {
  const p = PRESETS.find((x) => x.key === key);
  return p ? { ...p } : null;
}

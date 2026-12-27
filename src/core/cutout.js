/**
 * 抠图：魔法棒选区。
 *
 * 背景色不是"取某一处定死"——是拿你点的那个像素当样本，按容差往外长。
 * 点一次长一片，再点一处接着长，最后按选区把 alpha 清零。
 *
 * 零 DOM：只吃 {data,width,height} 与坐标，吐蒙版与 alpha。
 */

let wand = null;

async function loadWand() {
  if (!wand) {
    const ns = await import("magic-wand-tool");
    // 它是 CJS 产物，ESM 下拿到的是 default
    wand = ns.default ?? ns;
  }
  return wand;
}

export const DEFAULT = { tolerance: 32, feather: 0 };

/** 合并两块选区：先点的和后来点的连不起来也该一起算，所以是并集不是覆盖。 */
export function mergeMask(base, add) {
  if (!base) return add;
  const out = new Uint8Array(base.length);
  for (let i = 0; i < out.length; i++) out[i] = base[i] || add[i] ? 1 : 0;
  return out;
}

/**
 * 从若干起点往外长选区。
 * seeds 是原图坐标；给了 mask 就在它基础上继续长（后点的补进没连上的区域）。
 */
export async function growMask(data, width, height, seeds, opts = {}) {
  const lib = await loadWand();
  const tolerance = Math.max(0, Math.min(255, Math.round(opts.tolerance ?? DEFAULT.tolerance)));
  const image = { data, width, height, bytes: 4 };

  let mask = opts.mask ? Uint8Array.from(opts.mask) : null;
  let added = 0;
  for (const seed of seeds) {
    const x = Math.max(0, Math.min(width - 1, Math.round(seed.x)));
    const y = Math.max(0, Math.min(height - 1, Math.round(seed.y)));
    const piece = lib.floodFill(image, x, y, tolerance, mask);
    // 起点已经在选区里时返回 null，这不是错误
    if (!piece) continue;
    let n = 0;
    for (let i = 0; i < piece.data.length; i++) if (piece.data[i]) n++;
    if (!n) continue;
    added += n;
    mask = mergeMask(mask, piece.data);
  }

  return { mask, added, tolerance };
}

/** 单通道盒式模糊。羽化要的是软边，不是把选区磨圆。 */
export function softenMask(mask, width, height, radius = 0) {
  const r = Math.max(0, Math.min(16, Math.round(radius)));
  const src = Uint8Array.from(mask, (v) => (v ? 255 : 0));
  if (!r) return src;

  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const span = r * 2 + 1;

  // 横向
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let d = -r; d <= r; d++) {
        sum += src[row + Math.max(0, Math.min(width - 1, x + d))];
      }
      tmp[row + x] = sum / span;
    }
  }
  // 纵向
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      let sum = 0;
      for (let d = -r; d <= r; d++) {
        sum += tmp[Math.max(0, Math.min(height - 1, y + d)) * width + x];
      }
      out[y * width + x] = sum / span;
    }
  }

  return Uint8Array.from(out, (v) => Math.round(v));
}

/**
 * 选区 -> 每个像素的保留系数（255 保留，0 抠掉）。
 * 羽化时中间值是渐变的，所以边缘不会出现锯齿。
 */
export function maskAlpha(mask, width, height, opts = {}) {
  const r = Math.max(0, Math.round(opts.feather ?? DEFAULT.feather));
  const alpha = new Uint8Array(width * height);
  if (!r) {
    for (let i = 0; i < alpha.length; i++) alpha[i] = mask[i] ? 0 : 255;
    return alpha;
  }
  const soft = softenMask(mask, width, height, r);
  for (let i = 0; i < alpha.length; i++) alpha[i] = 255 - soft[i];
  return alpha;
}

/** 按保留系数改 alpha，就地改。返回完全变透明的像素数。 */
export function applyMaskAlpha(data, alpha) {
  let cleared = 0;
  for (let i = 0, p = 3; i < alpha.length; i++, p += 4) {
    const keep = alpha[i];
    if (keep === 255) continue;
    const a = Math.round((data[p] * keep) / 255);
    data[p] = a;
    if (!a) cleared++;
  }
  return cleared;
}

/** 抠掉的面积占比，用来显示进度。 */
export function maskRatio(mask) {
  let n = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]) n++;
  return mask.length ? n / mask.length : 0;
}

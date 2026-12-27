/**
 * 故障艺术：横条错位 + 红蓝分离。
 *
 * 老录像带丢帧时场同步丢了，画面上就横着错开一条；同时色度信号的带宽比亮度低，
 * 丢的数据不一样，于是错位那条的红蓝会再往两边岔开一点。
 *
 * 两件事都按「条」来做：整幅均匀位移是重影，不是故障。
 */

export const DEFAULT = { amount: 0, bands: 7, shift: 18, split: 0.45, seed: 7 };

export const MAX_BANDS = 40;
export const MAX_SHIFT = 40;

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * 把外部传进来的参数收拢成一份能直接用的。
 * @param {object|null} opts
 */
export function normalize(opts) {
  const o = opts ?? {};
  return {
    amount: clamp(Math.round(num(o.amount, DEFAULT.amount)), 0, 100),
    bands: clamp(Math.round(num(o.bands, DEFAULT.bands)), 1, MAX_BANDS),
    shift: clamp(Math.round(num(o.shift, DEFAULT.shift)), 0, MAX_SHIFT),
    split: clamp(Math.round(num(o.split, DEFAULT.split) * 100) / 100, 0, 1),
    seed: clamp(Math.round(num(o.seed, DEFAULT.seed)), 0, 999),
  };
}

/** 强度为 0 就什么都不做。 */
export function isIdentity(opts) {
  const o = normalize(opts);
  return o.amount < 0.5 || (o.shift === 0 && o.split === 0);
}

export const PRESETS = [
  { key: "none", label: "不故障", amount: 0, bands: 7, shift: 18, split: 0.45, seed: 7 },
  { key: "mild", label: "轻微抖动", amount: 22, bands: 3, shift: 6, split: 0.2, seed: 3 },
  { key: "tape", label: "磁带丢帧", amount: 45, bands: 6, shift: 12, split: 0.35, seed: 7 },
  { key: "bad", label: "花屏", amount: 78, bands: 18, shift: 26, split: 0.7, seed: 13 },
  { key: "split", label: "只有色散", amount: 60, bands: 1, shift: 0, split: 0.85, seed: 5 },
  { key: "tear", label: "整片撕裂", amount: 90, bands: 4, shift: 34, split: 0.5, seed: 21 },
];

export function presetOf(key) {
  const p = PRESETS.find((x) => x.key === key);
  if (!p) return null;
  const { key: _k, label: _l, ...rest } = p;
  return { ...rest };
}

function hash(n, seed) {
  let h = Math.imul(n + 0x9e37, 0x27d4eb2d) ^ Math.imul(seed + 0x85eb, 0x165667b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2545f491);
  h ^= h >>> 13;
  return ((h >>> 0) % 100000) / 100000;
}

/**
 * 每条横带的错位量。条宽取整后再均分，最后一条吃掉余数，
 * 否则总高度除不尽时底部会留一条没处理过的暗缝。
 *
 * 随机抽条有个坏处：条数少的时候可能一条都抽不中，滑到 90% 还在原地，
 * 用起来像坏了。所以抽不中时强行点一条来错，保证强度不是白设的。
 * @param {ReturnType<typeof normalize>} o
 * @param {number} width
 * @param {number} height
 */
export function planBands(o, width, height) {
  const bandH = Math.max(1, Math.round(height / o.bands));
  const out = [];
  for (let i = 0; i < o.bands; i += 1) {
    const y0 = i * bandH;
    if (y0 >= height) break;
    const h = Math.min(bandH, height - y0);
    // 最后一条吃掉除不尽的余数，否则底部会留一条没处理过的窄条
    out.push({ y0, h: i === o.bands - 1 ? height - y0 : h, i });
  }

  const p = (o.amount / 100) * 0.85;
  const hit = out.map((b) => hash(b.i, o.seed) < p);
  if (!hit.some(Boolean)) hit[Math.floor(hash(0, o.seed) * out.length)] = true;

  const sep = Math.round(o.split * o.split * 0.12 * width);
  return out.map((b, idx) => {
    if (!hit[idx]) return { y0: b.y0, h: b.h, dx: 0, dr: 0, db: 0 };
    const r2 = hash(b.i + 101, o.seed);
    const r3 = hash(b.i + 211, o.seed);
    const dx = Math.round((r2 * 2 - 1) * (o.shift / 100) * width);
    // 色散量按 split 的平方走：小值只留一点点彩边，拉满才明显岔开。
    // 红蓝必须往相反方向走，各随各的随机数会撞成同一个方向，那就成了整体位移。
    const dirn = r3 > 0.5 ? 1 : -1;
    return {
      y0: b.y0,
      h: b.h,
      dx,
      dr: dx + sep * dirn,
      db: dx - sep * dirn,
    };
  });
}

/**
 * @param {Uint8ClampedArray} data
 * @param {number} width
 * @param {number} height
 * @param {object|null} opts
 * @returns {{touched:boolean, bands:number}}
 */
export function glitch(data, width, height, opts) {
  if (width < 1 || height < 1) return { touched: false, bands: 0 };
  const o = normalize(opts);
  if (isIdentity(o)) return { touched: false, bands: 0 };

  const plan = planBands(o, width, height);
  const hit = plan.filter((b) => b.dx !== 0 || b.dr !== b.dx || b.db !== b.dx);
  if (!hit.length) return { touched: false, bands: 0 };

  // 每条覆盖哪些行先摊成一张表，逐行再算一遍除法没必要
  const rowBand = new Array(height).fill(null);
  for (const band of plan) {
    if (band.dx === 0 && band.dr === band.dx && band.db === band.dx) continue;
    for (let y = band.y0; y < band.y0 + band.h && y < height; y += 1) rowBand[y] = band;
  }

  const src = new Uint8ClampedArray(data);
  let touched = false;

  for (let y = 0; y < height; y += 1) {
    const band = rowBand[y];
    if (!band) continue;
    touched = true;
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = (row + x) * 4;
      if (src[i + 3] === 0) continue;
      // 横向位移按环形回卷：录像带错位是把这一行接到另一头，夹边会拖出一条色带
      const xr = (((x - band.dr) % width) + width) % width;
      const xg = (((x - band.dx) % width) + width) % width;
      const xb = (((x - band.db) % width) + width) % width;
      data[i] = src[(row + xr) * 4];
      data[i + 1] = src[(row + xg) * 4 + 1];
      data[i + 2] = src[(row + xb) * 4 + 2];
    }
  }

  return { touched, bands: hit.length };
}

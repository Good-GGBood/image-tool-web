/**
 * 像素排序：把一行里亮度相近的一段像素，按某个键重新排队。
 *
 * 出来的味道像是「数据被摊开重写过一遍」：亮部和暗部分别被拉成丝，
 * 交界处留着没动的地方，就有了那种硬边。它不是模糊、不是错位、
 * 也不是像素化 —— 每个像素都还在，只是位置换了。
 *
 * 零 DOM：只吃 {data,width,height} 与参数。
 */

export const DEFAULT = {
  amount: 0,
  direction: "h",
  by: "luma",
  mask: "light",
  threshold: 50,
  span: 0,
  reverse: false,
  seed: 7,
};

export const DIRECTIONS = [
  ["h", "横着排"],
  ["v", "竖着排"],
];

export const BYS = [
  ["luma", "按亮度"],
  ["hue", "按色相"],
  ["random", "打乱"],
];

export const MASKS = [
  ["light", "只排亮部"],
  ["dark", "只排暗部"],
  ["both", "整行都排"],
];

export const PRESETS = [
  { key: "none", label: "不排", amount: 0, direction: "h", by: "luma", mask: "light", threshold: 50, span: 0, reverse: false, seed: 7 },
  { key: "soft", label: "抽丝", amount: 48, direction: "h", by: "luma", mask: "light", threshold: 58, span: 0, reverse: false, seed: 7 },
  { key: "dark", label: "暗部拉丝", amount: 72, direction: "h", by: "luma", mask: "dark", threshold: 46, span: 0, reverse: false, seed: 11 },
  { key: "hue", label: "按色相", amount: 66, direction: "v", by: "hue", mask: "both", threshold: 50, span: 0, reverse: false, seed: 5 },
  { key: "chop", label: "切碎", amount: 92, direction: "h", by: "luma", mask: "light", threshold: 32, span: 22, reverse: false, seed: 17 },
  { key: "chaos", label: "打乱", amount: 100, direction: "v", by: "random", mask: "both", threshold: 50, span: 0, reverse: false, seed: 23 },
];

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function pick(v, list, fallback) {
  for (const [k] of list) if (k === v) return k;
  return fallback;
}

/** 把外部参数收拢成一份能直接用的。 */
export function normalize(opts) {
  const o = opts ?? {};
  return {
    amount: clamp(Math.round(num(o.amount, DEFAULT.amount)), 0, 100),
    direction: pick(o.direction ?? DEFAULT.direction, DIRECTIONS, DEFAULT.direction),
    by: pick(o.by ?? DEFAULT.by, BYS, DEFAULT.by),
    mask: pick(o.mask ?? DEFAULT.mask, MASKS, DEFAULT.mask),
    threshold: clamp(Math.round(num(o.threshold, DEFAULT.threshold)), 0, 100),
    span: clamp(Math.round(num(o.span, DEFAULT.span)), 0, 100),
    reverse: o.reverse === true,
    seed: clamp(Math.round(num(o.seed, DEFAULT.seed)), 0, 999),
  };
}

/** 强度为 0 就什么都不做。 */
export function isIdentity(opts) {
  const o = normalize(opts);
  return o.amount < 0.5;
}

export function presetOf(key) {
  const p = PRESETS.find((x) => x.key === key);
  if (!p) return null;
  const { key: _k, label: _l, ...rest } = p;
  return { ...rest };
}

/** 当前参数跟哪一档预设一致（比对时不看 label） */
export function matchPreset(opts) {
  const o = normalize(opts);
  for (const p of PRESETS) {
    const q = normalize(p);
    if (q.amount === o.amount && q.direction === o.direction && q.by === o.by
      && q.mask === o.mask && q.threshold === o.threshold && q.span === o.span
      && q.reverse === o.reverse) return p.key;
  }
  return null;
}

function hash(n, seed) {
  let h = Math.imul(n + 0x9e37, 0x27d4eb2d) ^ Math.imul(seed + 0x85eb, 0x165667b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2545f491);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/**
 * 色相角（0–360）。灰色没有色相，给 0 而不是给 NaN，
 * 否则整段灰会被排到末尾，看着像被"扫"过一遍。
 */
function hueOf(r, g, b) {
  const max = r > g ? (r > b ? r : b) : (g > b ? g : b);
  const min = r < g ? (r < b ? r : b) : (g < b ? g : b);
  const d = max - min;
  if (d < 1) return 0;
  let h;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
}

/** 某一行/列上，这个像素允不允许参与排序 */
function allowAt(data, i, mask, cut) {
  const r = data[i];
  const g = data[i + 1];
  const b = data[i + 2];
  if (data[i + 3] === 0) return false;
  const luma = (r * 299 + g * 587 + b * 114) / 1000;
  if (mask === "light") return luma >= cut;
  if (mask === "dark") return luma <= cut;
  return true;
}

/**
 * 排序。
 * @param {Uint8ClampedArray} data RGBA
 * @param {number} width
 * @param {number} height
 * @param {object|null} opts
 * @returns {{touched:boolean, runs:number}}
 */
export function pixelsort(data, width, height, opts) {
  if (isIdentity(opts) || width < 1 || height < 1) return { touched: false, runs: 0 };
  const o = normalize(opts);
  const cut = (o.threshold / 100) * 255;
  const horizontal = o.direction === "h";
  const lines = horizontal ? height : width;
  const lineLen = horizontal ? width : height;
  const step = horizontal ? 4 : width * 4;
  const maxRun = o.span > 0 ? Math.max(2, Math.round((lineLen * o.span) / 100)) : lineLen;

  // 一条线上最多能攒多少像素：一次分配，反复用，别在循环里 new
  const idx = new Int32Array(lineLen);
  const keys = new Float64Array(lineLen);
  const scratch = new Uint8ClampedArray(lineLen * 4);

  let runs = 0;

  for (let line = 0; line < lines; line += 1) {
    const base = horizontal ? line * width * 4 : line * 4;

    let runStart = -1;
    for (let t = 0; t <= lineLen; t += 1) {
      const inside = t < lineLen && allowAt(data, base + t * step, o.mask, cut);

      if (inside) {
        if (runStart < 0) runStart = t;
        continue;
      }

      // 段结束（或者被 span 切短后再处理）
      if (runStart >= 0) {
        let from = runStart;
        const to = t;
        while (to - from >= 2) {
          const end = Math.min(to, from + maxRun);
          runs += sortRun(data, base, step, from, end, o, idx, keys, scratch, line);
          from = end;
        }
        runStart = -1;
      }
      if (t >= lineLen) break;
    }
  }

  return { touched: runs > 0, runs };
}

/**
 * 排一段。返回 1 表示动过，0 表示这段没排（被 amount 抽掉了）。
 * amount 用「这段排不排」来体现，而不是把结果跟原样混一半 ——
 * 混一半出来的是糊，不是抽丝。
 */
function sortRun(data, base, step, from, to, o, idx, keys, scratch, line) {
  const n = to - from;
  if (n < 2) return 0;

  // salt 里必须带行号：只按 from/to 算的话，同一位置的段在每一行拿到同一个随机数，
  // 结果是要么整列都排、要么整列都不排，画出来是横条不是抽丝。
  const salt = o.seed * 131 + from * 7 + to * 13 + line * 977;
  if (o.amount < 100 && hash(salt, o.seed) * 100 >= o.amount) return 0;

  for (let k = 0; k < n; k += 1) {
    const i = base + (from + k) * step;
    idx[k] = from + k;
    if (o.by === "random") keys[k] = hash(i + salt, o.seed);
    else if (o.by === "hue") keys[k] = hueOf(data[i], data[i + 1], data[i + 2]);
    else keys[k] = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
  }

  // 先按 key 排索引，再照索引搬像素：这样 key 只算一次
  const order = Array.from({ length: n }, (_, k) => k);
  order.sort((a, b) => (keys[a] - keys[b]) || (a - b));
  if (o.reverse) order.reverse();

  // 已经是有序的就不用写了（省一次全段拷贝）
  let same = true;
  for (let k = 0; k < n; k += 1) {
    if (order[k] !== k) { same = false; break; }
  }
  if (same) return 0;

  for (let k = 0; k < n; k += 1) {
    const src = base + (from + order[k]) * step;
    scratch[k * 4] = data[src];
    scratch[k * 4 + 1] = data[src + 1];
    scratch[k * 4 + 2] = data[src + 2];
    scratch[k * 4 + 3] = data[src + 3];
  }
  for (let k = 0; k < n; k += 1) {
    const dst = base + (from + k) * step;
    data[dst] = scratch[k * 4];
    data[dst + 1] = scratch[k * 4 + 1];
    data[dst + 2] = scratch[k * 4 + 2];
    data[dst + 3] = scratch[k * 4 + 3];
  }
  return 1;
}

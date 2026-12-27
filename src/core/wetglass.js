/**
 * 雨窗水渍：在画面前面糊一层玻璃，玻璃上挂着水珠和流痕。
 *
 * 水珠不是"画上去的圆点"，是**一块凸起的透镜**：先造一张高度场，再按高度场的
 * 梯度去挪采样点 —— 水珠中心把画面放大、边缘把画面折射歪，这样它才像水。
 * 只是把圆点涂白/涂亮，出来的是肥皂泡，不是水珠。
 *
 * 两张平面：
 *   1. 高度场 hm：水珠是抛物面，流痕是往下拖的细长尾巴，都用最大值叠加；
 *   2. 模糊底：整幅先按 blur 糊一遍，水珠折射取样时读这张 —— 隔着水看东西本来就发虚。
 */

/** 一张画面最多挂多少颗水珠。再多也看不出来，只是变慢。 */
export const MAX_DROPS = 900;

/** 水珠半径的下限与上限（相对短边）。 */
export const MIN_RADIUS = 0.004;
export const MAX_RADIUS = 0.05;

export const DEFAULT = {
  amount: 0,
  drops: 45,
  size: 45,
  trails: 30,
  blur: 25,
  refr: 60,
  seed: 7,
};

export const PRESETS = [
  { key: "off", label: "没有水", amount: 0, drops: 45, size: 45, trails: 30, blur: 25, refr: 60 },
  { key: "drizzle", label: "细雨", amount: 55, drops: 35, size: 30, trails: 20, blur: 18, refr: 45 },
  { key: "shower", label: "阵雨", amount: 80, drops: 55, size: 45, trails: 40, blur: 30, refr: 65 },
  { key: "storm", label: "暴雨", amount: 100, drops: 85, size: 60, trails: 70, blur: 45, refr: 80 },
  { key: "cold", label: "结露", amount: 70, drops: 70, size: 25, trails: 5, blur: 35, refr: 40 },
];

export function presetOf(key) {
  const p = PRESETS.find((x) => x.key === key);
  if (!p) return { ...DEFAULT };
  const { key: _k, label: _l, ...params } = p;
  return { ...DEFAULT, ...params };
}

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function normalize(opts = {}) {
  const o = opts ?? {};
  return {
    amount: clamp(num(o.amount, DEFAULT.amount), 0, 100),
    drops: clamp(num(o.drops, DEFAULT.drops), 0, 100),
    size: clamp(num(o.size, DEFAULT.size), 0, 100),
    trails: clamp(num(o.trails, DEFAULT.trails), 0, 100),
    blur: clamp(num(o.blur, DEFAULT.blur), 0, 100),
    refr: clamp(num(o.refr, DEFAULT.refr), 0, 100),
    seed: Math.abs(Math.round(num(o.seed, DEFAULT.seed))) % 100000,
  };
}

export function isIdentity(opts) {
  if (!opts) return true;
  return !(num(opts.amount, DEFAULT.amount) > 0.5);
}

/** 同种子同结果的三段整数哈希，返回 0–1。 */
function hash(i, seed) {
  let x = Math.imul(i ^ seed, 0x27d4eb2d);
  x ^= x >>> 15;
  x = Math.imul(x | 0, 0x85ebca6b);
  x ^= x >>> 13;
  return (x >>> 0) / 4294967296;
}

/** 把一颗水珠（含流痕）打到高度场上，取最大值不累加。 */
function stampDrop(hm, w, h, cx, cy, r, amp, trail, seed, i) {
  const x0 = Math.max(0, Math.floor(cx - r));
  const x1 = Math.min(w - 1, Math.ceil(cx + r));
  const y0 = Math.max(0, Math.floor(cy - r));
  const y1 = Math.min(h - 1, Math.ceil(cy + r + trail));
  const r2 = r * r;
  for (let y = y0; y <= y1; y++) {
    const dy = y - cy;
    const row = y * w;
    if (y <= cy + r) {
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        const d2 = dx * dx + dy * dy;
        if (d2 > r2) continue;
        // 抛物面：中心 1、边缘 0，边缘处梯度最大 —— 折射最明显就发生在那一圈。
        const v = Math.sqrt(1 - d2 / r2) * amp;
        if (v > hm[row + x]) hm[row + x] = v;
      }
      continue;
    }
    // 尾巴：越往下越细、越淡，稍微左右摆一点才不像直线。
    const t = (y - cy - r) / Math.max(1e-6, trail);
    if (t > 1) continue;
    const halfW = r * (1 - t) * 0.55;
    const wobble = (hash(i * 7 + y, seed) - 0.5) * r * 0.5 * t;
    const tx0 = Math.max(0, Math.floor(cx + wobble - halfW));
    const tx1 = Math.min(w - 1, Math.ceil(cx + wobble + halfW));
    const v = amp * 0.45 * (1 - t);
    for (let x = tx0; x <= tx1; x++) {
      const nv = v * (1 - Math.abs(x - cx - wobble) / Math.max(0.5, halfW));
      if (nv > hm[row + x]) hm[row + x] = nv;
    }
  }
}

/** 造高度场。返回 0–1 的浮点平面。 */
export function heightField(w, h, opts) {
  const o = normalize(opts);
  const plane = new Float32Array(Math.max(1, w * h));
  if (w < 1 || h < 1 || !(o.drops > 0)) return plane;
  const unit = Math.min(w, h);
  const rBase = unit * (MIN_RADIUS + (MAX_RADIUS - MIN_RADIUS) * (o.size / 100));
  const area = (w * h) / (unit * unit);
  const count = Math.min(MAX_DROPS, Math.round((o.drops / 100) * area * 70));
  const trailLen = unit * 0.02 * (o.trails / 100) * 12;
  for (let i = 0; i < count; i++) {
    const cx = hash(i * 3 + 1, o.seed) * w;
    const cy = hash(i * 3 + 2, o.seed) * h;
    const r = rBase * (0.45 + hash(i * 3 + 3, o.seed) * 1.1);
    stampDrop(plane, w, h, cx, cy, r, 0.55 + hash(i * 5 + 4, o.seed) * 0.45, trailLen, o.seed, i);
  }
  return plane;
}

/** 盒式模糊一份拷贝，作为"隔着玻璃看"的底。 */
function blurred(src, w, h, radius) {
  const r = Math.max(0, Math.round(radius));
  if (r < 1) return src;
  const pass = new Uint8ClampedArray(src.length);
  const tmp = new Uint8ClampedArray(src.length);
  const win = r * 2 + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let c = 0; c < 4; c++) {
      let acc = 0;
      for (let k = -r; k <= r; k++) acc += src[(row + clamp(k, 0, w - 1)) * 4 + c];
      for (let x = 0; x < w; x++) {
        tmp[(row + x) * 4 + c] = acc / win;
        const out = clamp(x - r, 0, w - 1);
        const inn = clamp(x + r + 1, 0, w - 1);
        acc += src[(row + inn) * 4 + c] - src[(row + out) * 4 + c];
      }
    }
  }
  for (let x = 0; x < w; x++) {
    for (let c = 0; c < 4; c++) {
      let acc = 0;
      for (let k = -r; k <= r; k++) acc += tmp[(clamp(k, 0, h - 1) * w + x) * 4 + c];
      for (let y = 0; y < h; y++) {
        pass[(y * w + x) * 4 + c] = acc / win;
        const out = clamp(y - r, 0, h - 1);
        const inn = clamp(y + r + 1, 0, h - 1);
        acc += tmp[(inn * w + x) * 4 + c] - tmp[(out * w + x) * 4 + c];
      }
    }
  }
  return pass;
}

/**
 * 主函数。
 * @returns {{touched: boolean, wet: number}} wet 是被水改到的像素数。
 */
export function wetglass(data, width, height, opts) {
  if (isIdentity(opts) || width < 1 || height < 1 || data.length < width * height * 4) {
    return { touched: false, wet: 0 };
  }
  const o = normalize(opts);
  const hm = heightField(width, height, o);
  const base = o.blur > 0.5 ? blurred(data, width, height, (Math.min(width, height) * o.blur) / 100 / 8) : data;
  const out = new Uint8ClampedArray(data.length);
  out.set(data);
  const k = (o.amount / 100) * (Math.min(width, height) * 0.012 * (o.refr / 100));
  let wet = 0;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      const a = hm[i];
      if (a <= 0.002) continue;
      const p = i * 4;
      if (data[p + 3] === 0) continue;
      // 高度场梯度 = 表面朝哪边歪；沿着它反方向取样，看起来就是透过水面看到偏掉的东西。
      const xl = hm[row + Math.max(0, x - 1)];
      const xr = hm[row + Math.min(width - 1, x + 1)];
      const yu = hm[Math.max(0, y - 1) * width + x];
      const yd = hm[Math.min(height - 1, y + 1) * width + x];
      const gx = (xr - xl) * 0.5;
      const gy = (yd - yu) * 0.5;
      const sx = x - gx * k * 4;
      const sy = y - gy * k * 4;
      const x0 = clamp(Math.floor(sx), 0, width - 1);
      const y0 = clamp(Math.floor(sy), 0, height - 1);
      const x1 = Math.min(width - 1, x0 + 1);
      const y1 = Math.min(height - 1, y0 + 1);
      const fx = sx - x0;
      const fy = sy - y0;
      const q00 = (y0 * width + x0) * 4;
      const q10 = (y0 * width + x1) * 4;
      const q01 = (y1 * width + x0) * 4;
      const q11 = (y1 * width + x1) * 4;
      const lift = 1 + a * 0.12 * (o.amount / 100);
      for (let c = 0; c < 3; c++) {
        const top = base[q00 + c] * (1 - fx) + base[q10 + c] * fx;
        const bot = base[q01 + c] * (1 - fx) + base[q11 + c] * fx;
        const v = (top * (1 - fy) + bot * fy) * lift;
        out[p + c] = data[p + c] * (1 - a * (o.amount / 100)) + v * a * (o.amount / 100);
      }
      wet++;
    }
  }
  if (!wet) return { touched: false, wet: 0 };
  data.set(out);
  return { touched: true, wet };
}

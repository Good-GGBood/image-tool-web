// 镜头光晕（lens flare）：画面里有强光源时，光在镜片组之间反复反射，在传感器上留下
// 一串光圈形状的鬼影、一道光环和一层薄雾。
//
// 和另外三个「光不老实」的效果分工不同：
//   光晕 glow  —— 亮部揉开叠回去，是一团圆晕，没有形状；
//   星芒 starburst —— 亮点沿固定角度甩细线，来自滤镜玻璃上的衍射槽；
//   丁达尔 godray —— 光在空气里被尘埃散射，是从光源往外拉的光柱。
//   光晕 flare 则是镜片内部的多次反射：它必须有**一个具体的光源位置**，
//   鬼影沿「光源 → 画面中心」这条线排开，形状是光圈多边形，颜色由镀膜决定。
//
// 零 DOM：只吃 {data,width,height}。鬼影的软边用支撑函数解析算，
// 不画多边形再模糊 —— 这样边缘的软硬只由 soft 决定，跟尺寸无关。

export const DEFAULT = {
  // amount 0 表示不动：这个对象会进工作区初始状态，写非零等于每张图都自带一层雾
  amount: 0, // 强度（0–100）
  size: 46, // 光斑大小（0–100，按短边折算）
  count: 4, // 鬼影个数（0–6）
  halo: 40, // 光环强度（0–100）
  blades: 6, // 光圈叶片数（3–9）
  threshold: 72, // 多亮才算光源（0–100）
};

export const MIN_BLADES = 3;
export const MAX_BLADES = 9;
export const MAX_COUNT = 6;
export const WORK_SHORT = 480;

// 鬼影沿「光源 → 中心」这条线排开的比例（1 是以中心为对称点的位置）。
// 这几个数是照真实镜头排的：几条都落在中心对面那一半，最近的一条几乎贴着中心。
const GHOST_T = [0.42, 0.63, 0.86, 1.12, 1.46, 1.92];

// 镀膜把反射光染成的颜色。真实鬼影一团一个色（不同界面的镀膜厚度不同），
// 所以这里不按光源颜色推，而是一组固定的膜色，按鬼影序号取。
const TINTS = [
  [150, 200, 255],
  [255, 176, 208],
  [196, 255, 186],
  [255, 214, 148],
  [170, 236, 255],
  [255, 190, 150],
];

export const PRESETS = [
  { key: "none", label: "不叠", amount: 0, size: 46, count: 4, halo: 40, blades: 6, threshold: 72 },
  { key: "subtle", label: "轻轻一层", amount: 30, size: 34, count: 3, halo: 26, blades: 6, threshold: 80 },
  { key: "sun", label: "逆光太阳", amount: 62, size: 52, count: 5, halo: 52, blades: 6, threshold: 70 },
  { key: "wide", label: "广角大光斑", amount: 74, size: 86, count: 4, halo: 44, blades: 9, threshold: 66 },
  { key: "night", label: "夜景路灯", amount: 56, size: 40, count: 6, halo: 60, blades: 3, threshold: 76 },
];

function num(v, fallback) {
  // null / undefined / "" 都算「没给」：Number(null) 与 Number("") 都是 0，
  // 不挡住的话「字段缺了」会被当成「给了 0」，强度直接被关掉
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

export function normalize(opts) {
  const o = opts ?? {};
  return {
    amount: clamp(Math.round(num(o.amount, DEFAULT.amount)), 0, 100),
    size: clamp(Math.round(num(o.size, DEFAULT.size)), 0, 100),
    count: clamp(Math.round(num(o.count, DEFAULT.count)), 0, MAX_COUNT),
    halo: clamp(Math.round(num(o.halo, DEFAULT.halo)), 0, 100),
    blades: clamp(Math.round(num(o.blades, DEFAULT.blades)), MIN_BLADES, MAX_BLADES),
    threshold: clamp(Math.round(num(o.threshold, DEFAULT.threshold)), 0, 100),
  };
}

export function isIdentity(opts) {
  if (!opts) return true;
  const o = normalize(opts);
  return o.amount <= 0;
}

export function presetOf(key) {
  const p = PRESETS.find((x) => x.key === key);
  return p ? { ...p } : null;
}

/** 光斑的外接半径（像素）：按短边折算，横图竖图一样大。 */
export function radiusOf(size, width, height) {
  return (normalize({ size }).size / 100) * Math.min(width, height) * 0.22;
}

/** 光源锚点的找法：缩到短边 WORK_SHORT 再逐格取格内最亮真像素。 */
export function strideOf(width, height) {
  return Math.max(1, Math.round(Math.min(width, height) / WORK_SHORT));
}

/**
 * 找光源：整幅最亮的那一点。
 * @returns {{x:number,y:number,luma:number,r:number,g:number,b:number}|null}
 */
export function findSource(data, width, height, threshold = DEFAULT.threshold) {
  if (width < 1 || height < 1) return null;
  const step = strideOf(width, height);
  const cut = (clamp(threshold, 0, 100) / 100) * 255;
  let best = -1;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4;
      if (data[i + 3] === 0) continue;
      const l = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
      if (l > best) best = l;
    }
  }
  if (best < 0 || best < cut) return null;

  // 取「最亮那一小片」的重心，不取第一个最亮像素：一片均匀高光的第一个点在左上角，
  // 拿它当光源，鬼影整条会歪出去半个光斑。宽容 4 级，够把同一块高光都圈进来。
  const near = best - 4;
  let sx = 0;
  let sy = 0;
  let sr = 0;
  let sg = 0;
  let sb = 0;
  let n = 0;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4;
      if (data[i + 3] === 0) continue;
      const l = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
      if (l < near) continue;
      sx += x;
      sy += y;
      sr += data[i];
      sg += data[i + 1];
      sb += data[i + 2];
      n++;
    }
  }
  return {
    x: sx / n,
    y: sy / n,
    luma: best,
    r: sr / n,
    g: sg / n,
    b: sb / n,
  };
}

/**
 * 正 k 边形在 (dx,dy) 处的覆盖度（0–1，边缘线性过渡）。
 * 支撑函数：沿方向 θ 的边界半径是 ap / cos(a)，a 是 θ 折到最近一条边法线后的夹角。
 * 所以「离边界还有多远」= ap − r·cos(a)，不需要画多边形也不需要模糊。
 */
export function polygonAt(dx, dy, ap, blades, rotation = 0, soft = 1) {
  const k = clamp(Math.round(blades), MIN_BLADES, MAX_BLADES);
  const seg = (Math.PI * 2) / k;
  let th = Math.atan2(dy, dx) - rotation;
  let a = th % seg;
  if (a < 0) a += seg;
  if (a > seg / 2) a = seg - a;
  const r = Math.hypot(dx, dy);
  const q = ap - r * Math.cos(a);
  return clamp01(q / Math.max(1e-6, soft) + 0.5);
}

/** 圆环在 (dx,dy) 处的覆盖度：只有 r 落在 radius 附近的薄薄一圈。 */
export function ringAt(dx, dy, radius, soft) {
  const r = Math.hypot(dx, dy);
  return clamp01(1 - Math.abs(r - radius) / Math.max(1e-6, soft));
}

/**
 * 叠一层镜头光晕。
 * @returns {{touched:boolean, source:{x:number,y:number}|null}}
 */
export function flare(data, width, height, opts) {
  if (isIdentity(opts) || width < 1 || height < 1) return { touched: false, source: null };
  const o = normalize(opts);
  const src = findSource(data, width, height, o.threshold);
  if (!src) return { touched: false, source: null };

  const short = Math.min(width, height);
  const k = o.amount / 100;
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  const vx = cx - src.x;
  const vy = cy - src.y;
  const len = Math.hypot(vx, vy);
  const ap = Math.max(2, radiusOf(o.size, width, height));

  // 雾：光源周围一大团很淡的光。真实镜头里这一层（veiling glare）永远存在，
  // 它把画面提亮一档、把对比压下去，是「逆光发灰」的来源。
  const hazeR = short * 0.62;
  const hazeK = 0.30 * k;
  paint(data, width, height, src.x, src.y, hazeR, [255, 244, 226], (dx, dy) => {
    const r = Math.hypot(dx, dy) / hazeR;
    return r >= 1 ? 0 : (1 - r) * (1 - r) * hazeK;
  });

  // 光源正好在画面中心时没有「对面」可言：鬼影与光环都会叠成一坨，
  // 这时只留雾与中心那一团，不硬算方向。
  if (len < 1) return { touched: true, source: { x: src.x, y: src.y } };

  // 光环：落在中心对面、以中心为对称点的位置，是一圈很细的亮环（膜层干涉的彩色边）。
  if (o.halo > 0) {
    const hx = cx + vx * 1.0;
    const hy = cy + vy * 1.0;
    const hr = short * 0.19;
    const soft = Math.max(1.2, short * 0.012);
    const hk = (o.halo / 100) * k * 0.55;
    paint(data, width, height, hx, hy, hr + soft, [188, 255, 214], (dx, dy) => ringAt(dx, dy, hr, soft) * hk);
  }

  // 鬼影：沿「光源 → 中心」这条线继续往外排，一团比一团大、一团比一团淡。
  const n = o.count;
  const rot = len > 0 ? Math.atan2(vy, vx) : 0;
  for (let g = 0; g < n; g++) {
    const t = GHOST_T[g];
    const gx = cx + vx * t;
    const gy = cy + vy * t;
    // 越靠后越大：反射光走的界面的口径越宽
    const gAp = ap * (0.55 + 0.30 * g);
    const soft = Math.max(1, gAp * 0.16);
    // 序号越靠后越淡，再按序号左右晃一点，免得六团一模一样像复制粘贴
    const tone = 0.22 * (1 - g / (n + 1.4)) * (0.72 + 0.28 * Math.cos(g * 2.1));
    const gain = tone * k;
    if (gain <= 0.001) continue;
    const tint = TINTS[g % TINTS.length];
    const outer = gAp / Math.cos(Math.PI / o.blades) + soft;
    paint(data, width, height, gx, gy, outer, tint, (dx, dy) => polygonAt(dx, dy, gAp, o.blades, rot, soft) * gain);
  }

  return { touched: true, source: { x: src.x, y: src.y } };
}

/**
 * 只在包围盒内跑一个「按 (dx,dy) 给覆盖度、再乘颜色加进去」的函数。
 * 加法而不是混合：镜头光晕是**加**进来的光，它只会让像素更亮，
 * 混进去会把原有的暗部一起抬成膜色，看着像贴了张半透明色片。
 */
function paint(data, width, height, ox, oy, reach, tint, field) {
  const x0 = Math.max(0, Math.floor(ox - reach));
  const x1 = Math.min(width - 1, Math.ceil(ox + reach));
  const y0 = Math.max(0, Math.floor(oy - reach));
  const y1 = Math.min(height - 1, Math.ceil(oy + reach));
  for (let y = y0; y <= y1; y++) {
    const dy = y - oy;
    for (let x = x0; x <= x1; x++) {
      const a = field(x - ox, dy);
      if (a <= 0) continue;
      const i = (y * width + x) * 4;
      if (data[i + 3] === 0) continue;
      data[i] += tint[0] * a;
      data[i + 1] += tint[1] * a;
      data[i + 2] += tint[2] * a;
    }
  }
}

// 形状裁切：把画面剪成圆形、圆角矩形、星形这些轮廓，边上可以虚一点，剪掉的地方
// 填底色或者留透明。零 DOM —— 几何写成隐函数 f(x,y)，f<0 在里面，画的时候再按像素取。
//
// 为什么用隐函数而不是 Path2D：星形、心形这类轮廓用路径拼很容易在尖角处糊掉，
// 而且羽化要另算一份模糊掩膜。隐函数一个公式同时给出"在不在里面"和"离边多远"，
// 羽化直接用距离，不需要 blur（Safari 没有 ctx.filter，预览得跟导出一致）。

export const SHAPES = [
  ["none", "不裁"],
  ["circle", "圆形"],
  ["rounded", "圆角矩形"],
  ["squircle", "超椭圆"],
  ["star", "星形"],
  ["heart", "心形"],
  ["hexagon", "六边形"],
  ["diamond", "菱形"],
];

export const DEFAULT = {
  shape: "none",
  radius: 25,
  points: 5,
  inner: 45,
  feather: 0,
  background: "#ffffff",
};

const KEYS = SHAPES.map(([k]) => k);
const HEX = /^#[0-9a-f]{6}$/i;

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function normalize(opts = {}) {
  const o = opts ?? {};
  const shape = KEYS.includes(o.shape) ? o.shape : DEFAULT.shape;
  // null 表示留透明，只有"没给"才用默认底色
  const bg = o.background === null
    ? null
    : (typeof o.background === "string" && HEX.test(o.background) ? o.background : DEFAULT.background);
  return {
    shape,
    radius: clamp(num(o.radius, DEFAULT.radius), 0, 50),
    points: Math.round(clamp(num(o.points, DEFAULT.points), 3, 12)),
    inner: clamp(num(o.inner, DEFAULT.inner), 10, 90),
    feather: clamp(num(o.feather, DEFAULT.feather), 0, 40),
    background: bg,
  };
}

/** 星形在角度 a 处的边界半径（外接圆半径 1） */
function starRadius(a, points, innerR) {
  const step = Math.PI / points;
  const idx = Math.floor(a / step);
  const t = a / step - idx;
  const r0 = idx % 2 === 0 ? 1 : innerR;
  const r1 = idx % 2 === 0 ? innerR : 1;
  const s = Math.sin(step);
  // 近端半径配远端角度那一项，写反了星尖会被算成星谷
  return (r0 * r1 * s) / (r1 * Math.sin(step * (1 - t)) + r0 * Math.sin(step * t));
}

/**
 * 隐函数：负数在里面，0 在边上。
 * 坐标以短边一半为 1（`k = min(w,h)/2`），所以圆形在宽图上仍是正圆而不是椭圆；
 * 方形类形状（圆角矩形、超椭圆）把长边方向拉满画面，所以它们总是盖住整个画框。
 */
export function fieldAt(opts, width, height, x, y) {
  const o = normalize(opts);
  if (o.shape === "none") return -1;
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const k = Math.max(1, Math.min(w, h) / 2);
  const X = (x + 0.5 - w / 2) / k;
  const Y = (y + 0.5 - h / 2) / k;
  const halfX = w / 2 / k; // 1 或更宽
  const halfY = h / 2 / k;

  switch (o.shape) {
    case "rounded": {
      const r = (o.radius / 100) * 2; // 半径占短边一半的比例
      const qx = Math.abs(X) - (halfX - r);
      const qy = Math.abs(Y) - (halfY - r);
      const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
      const inside = Math.min(Math.max(qx, qy), 0);
      return outside + inside - r;
    }
    case "squircle": {
      const n = 4;
      return Math.pow(Math.abs(X / halfX), n) + Math.pow(Math.abs(Y / halfY), n) - 1;
    }
    case "star": {
      // 从正上方开始量角度，星尖朝上
      let a = Math.atan2(X, -Y);
      if (a < 0) a += Math.PI * 2;
      const r = starRadius(a % (Math.PI * 2), o.points, o.inner / 100);
      return Math.hypot(X, Y) - r;
    }
    case "heart": {
      const sx = X * 1.12;
      const sy = -Y * 1.12 + 0.1;
      const t = sx * sx + sy * sy - 1;
      return t * t * t - sx * sx * sy * sy * sy;
    }
    case "hexagon": {
      // 尖朝上时左右是竖边：三条边法线各取 |投影|，最大的那个减掉内切半径
      const c = 0.8660254;
      const d0 = Math.abs(X);
      const d1 = Math.abs(X * 0.5 + Y * c);
      const d2 = Math.abs(X * 0.5 - Y * c);
      return Math.max(d0, d1, d2) - c;
    }
    case "diamond":
      return Math.abs(X) + Math.abs(Y) - 1;
    case "circle":
    default:
      return Math.hypot(X, Y) - 1;
  }
}

/** 这个像素在形状里吗 */
export function insideAt(opts, width, height, x, y) {
  return fieldAt(opts, width, height, x, y) <= 0;
}

/**
 * 该像素的不透明度 0–1：边界上按到边的像素距离过渡。
 * feather 是额外柔和多少像素；0 时只剩约一像素的抗锯齿。
 */
export function alphaAt(opts, width, height, x, y) {
  const o = normalize(opts);
  const k = Math.max(1, Math.min(width, height) / 2);
  const f = fieldAt(o, width, height, x, y);
  // 远离边界的像素不必算梯度（隐函数大致就是到边距离，正负号已经够用）
  const far = 4 + o.feather;
  if (f * k > far) return 0;
  if (f * k < -far) return 1;
  const step = 0.01;
  const fx = fieldAt(o, width, height, x + step * k, y);
  const fy = fieldAt(o, width, height, x, y + step * k);
  const grad = Math.hypot((fx - f) / step, (fy - f) / step);
  // f 与 grad 都是归一化单位，乘回 k 才是像素距离；羽化档位本身也是按像素给的，
  // 两边单位不统一时硬边会摊成一条几像素宽的半透明带，调羽化几乎没反应。
  const dist = grad > 1e-6 ? (f * k) / grad : f * k;
  const soft = 1 + o.feather;
  return clamp(0.5 - dist / soft, 0, 1);
}

/**
 * 就地按形状裁切画布：先把边界外的像素清成透明，再把底色垫在下面。
 * @returns {{cut:number}} cut = 被切掉的像素数（用于界面上的说明）
 */
export function applyShape(ctx, width, height, opts = {}) {
  const o = normalize(opts);
  if (o.shape === "none") return { cut: 0 };
  const img = ctx.getImageData(0, 0, width, height);
  const d = img.data;
  let cut = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      if (!d[i + 3]) continue; // 本来就透明的地方不用管
      const a = alphaAt(o, width, height, x, y);
      if (a >= 1) continue;
      if (a <= 0) {
        d[i + 3] = 0;
        cut += 1;
        continue;
      }
      d[i + 3] = Math.round(d[i + 3] * a);
      cut += 1;
    }
  }
  ctx.putImageData(img, 0, 0);
  if (o.background) {
    ctx.save();
    ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = o.background;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }
  return { cut };
}

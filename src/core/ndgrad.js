/**
 * 渐变减光（渐变 ND）：真实相机前面插的那种半截灰片 —— 上半截压暗、下半截透光，
 * 用来救过曝的天空，或者把观众的眼睛压到画面的一侧。
 *
 * 它和「调色」「渐变映射」不是一回事：那两个按像素自己的亮度算，跟位置无关；
 * 这个只看坐标 —— 同一块亮斑，落在镜片覆盖的一侧就被压，落在另一半就没事。
 *
 * 方向约定：angle 是「镜片往哪边压」的朝向，0° 向右、90° 向下（y 轴朝下）。
 * 也就是默认 90° 压的是**上面**那片 —— 因为覆盖的一侧取的是朝向的反面。
 * 这样写是因为最常用的场景就是压天空，而天空在画面上方。
 */

export const DEFAULT = {
  angle: 90, // 朝向：90° = 压上半幅
  position: 40, // 过渡带中心在轴上的位置，0–100
  feather: 30, // 过渡带宽度，0–100（0 是硬边）
  density: 0, // 压暗多少，0–100
  tint: "#0a3b6b", // 染色
  tintAmount: 0, // 染色多少，0–100
};

export const MIN_FEATHER = 2;
export const MAX_ANGLE = 359;

export const PRESETS = [
  { key: "none", label: "不压", angle: 90, position: 40, feather: 30, density: 0, tintAmount: 0 },
  { key: "sky", label: "压天空", angle: 90, position: 34, feather: 26, density: 45, tint: "#0a3b6b", tintAmount: 18 },
  { key: "sky-hard", label: "压天空（硬）", angle: 90, position: 46, feather: 2, density: 55, tint: "#0a3b6b", tintAmount: 12 },
  { key: "ground", label: "压地面", angle: 270, position: 66, feather: 30, density: 38, tint: "#000000", tintAmount: 0 },
  { key: "side", label: "压右侧", angle: 0, position: 62, feather: 34, density: 40, tint: "#000000", tintAmount: 0 },
  { key: "wash", label: "整幅罩一层", angle: 90, position: 100, feather: 100, density: 22, tint: "#12203a", tintAmount: 30 },
];

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function num(v, fallback, lo, hi) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? clamp(n, lo, hi) : fallback;
}

/** #rgb / #rrggbb / 三位简写都认；认不出就退回默认色。 */
export function parseColor(hex) {
  if (typeof hex !== "string") return [10, 59, 107];
  let s = hex.trim().replace(/^#/, "");
  if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
  if (!/^[0-9a-fA-F]{6}$/.test(s)) return [10, 59, 107];
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}

export function normalize(opts) {
  const o = opts ?? {};
  // 先取模再夹：360 与 0 是同一个方向，别把它当两种状态（否则撤销会凭空多出一步）
  const raw = typeof o.angle === "number" && Number.isFinite(o.angle) ? o.angle : DEFAULT.angle;
  const angle = ((raw % 360) + 360) % 360;
  return {
    angle: angle >= MAX_ANGLE ? 0 : Math.round(angle),
    position: num(o.position, DEFAULT.position, 0, 100),
    feather: num(o.feather, DEFAULT.feather, 0, 100),
    density: num(o.density, DEFAULT.density, 0, 100),
    tint: typeof o.tint === "string" ? o.tint : DEFAULT.tint,
    tintAmount: num(o.tintAmount, DEFAULT.tintAmount, 0, 100),
  };
}

export function isIdentity(opts) {
  const o = normalize(opts);
  return o.density < 0.5 && o.tintAmount < 0.5;
}

export function presetOf(key) {
  const p = PRESETS.find((x) => x.key === key) ?? PRESETS[0];
  const { key: _k, label: _l, ...rest } = p;
  return rest;
}

/**
 * 某个归一化坐标 (0–1) 上，镜片压到多少（0 = 完全不压，1 = 压满）。
 * 单独导出来是为了面板能画一条示意曲线，也方便测试方向约定。
 */
export function weightAt(x, y, opts, width = 1, height = 1) {
  const o = normalize(opts);
  const rad = (o.angle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = (x - 0.5) * width;
  const dy = (y - 0.5) * height;
  // 半幅宽度：用 |cos|·W + |sin|·H 的一半，斜着压时画面沿轴的实际长度才是对的
  const half = (Math.abs(cos) * width + Math.abs(sin) * height) / 2;
  const u = half > 1e-9 ? (dx * cos + dy * sin) / half : 0;
  const p = (o.position / 100) * 2 - 1;
  const band = Math.max(1e-4, (o.feather / 100) * 2);
  // 覆盖的是朝向的反面：u 越小（越靠 "angle 的反方向"）压得越满
  const t = clamp(0.5 - (u - p) / band, 0, 1);
  return t * t * (3 - 2 * t); // smoothstep：硬切会在过渡带上留下一条可见的直边
}

/** 渐变减光不改画幅。 */
export function gradSize(width, height) {
  return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
}

/**
 * 主过程。`src` 是 RGBA 缓冲，原地改。
 * @returns {{touched:boolean, meanWeight:number}}
 */
export function graduatedNd(data, width, height, opts) {
  const out = { touched: false, meanWeight: 0 };
  const o = normalize(opts);
  if (!data || data.length < 4) return out;
  if (isIdentity(o)) return out;

  const W = Math.max(1, Math.round(width));
  const H = Math.max(1, Math.round(height));
  const rad = (o.angle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const half = (Math.abs(cos) * W + Math.abs(sin) * H) / 2 || 1;
  const cx = (W - 1) / 2;
  const cy = (H - 1) / 2;
  const p = (o.position / 100) * 2 - 1;
  const band = Math.max(1e-4, (o.feather / 100) * 2);
  const invBand = 1 / band;
  const d = o.density / 100;
  const k = o.tintAmount / 100;
  const [tr, tg, tb] = parseColor(o.tint);

  let sum = 0;
  for (let y = 0; y < H; y++) {
    const dy = y - cy;
    // 每行先把「点到轴上的投影」算成 y 的函数，内层只剩一次乘加
    const rowBase = dy * sin;
    for (let x = 0; x < W; x++) {
      const u = ((x - cx) * cos + rowBase) / half;
      let w = 0.5 - (u - p) * invBand;
      w = w < 0 ? 0 : w > 1 ? 1 : w;
      w = w * w * (3 - 2 * w);
      sum += w;
      if (w < 1 / 512) continue;
      const i = (y * W + x) * 4;
      if (data[i + 3] === 0) continue; // 透明处不动：铺在棋盘上时不该出现灰色方块
      const f = 1 - d * w;
      const mix = k * w;
      for (let c = 0; c < 3; c++) {
        const src = data[i + c];
        // 先染色再压暗，跟真镜片一样：染料在玻璃上，光穿过染料之后才被减光衰减。
        // 反过来的话把强度拉满就只剩一个影子般的染色，越压越看不见颜色。
        const tinted = src + ((c === 0 ? tr : c === 1 ? tg : tb) - src) * mix;
        data[i + c] = tinted * f;
      }
      out.touched = true;
    }
  }
  out.meanWeight = sum / (W * H);
  return out;
}

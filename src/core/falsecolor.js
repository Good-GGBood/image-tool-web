// 伪彩色：把亮度换成一套颜色，用来看「哪儿过曝、哪儿闷在暗部」，
// 也能当热成像 / 夜视这类风格直接用。
//
// 跟已有的几个不是一回事：
//   分色调（toning）是把整幅按亮度染成两种颜色，画面结构不动；
//   渐变映射（gradient）是拿一根自己配的颜色轴替换整幅颜色，为的是"调子"；
//   色觉模拟是把颜色换成人眼看到的样子；
//   这里做的是「按亮度分区上色」：亮度被切成台阶（曝光模式）或一根色标（热成像），
//   出来的颜色不表示物体本色，只表示它有多亮 —— 这正是它作为曝光检查工具的用法。
//
// 三条必须成立：
// 1. 只读亮度，不读各通道。伪彩色的全部意义是"这里有多亮"，按通道各算一次会
//    把颜色信息掺回去，同一个亮度出现两种颜色，分区就废了。
// 2. 曝光模式必须是硬台阶，不能插值。台阶的意义是"这几档亮度算同一类"，
//    插值之后边界糊成渐变，一眼看不出哪块是死白。
// 3. 强度是混合不是开关。100% 是纯热成像，30% 是"在原图上叠一层提示色"——
//    修图时常常想看着颜色顺便还能认出画面内容。

export const MODES = [
  ["ire", "曝光分区"],
  ["iron", "热成像"],
  ["rainbow", "彩虹"],
  ["night", "夜视"],
];

export const DEFAULT = { mode: "ire", strength: 0, gamma: 100 };

export const MIN_GAMMA = 40;
export const MAX_GAMMA = 220;

/**
 * 曝光分区的八档颜色：紫（死黑）→ 蓝（欠曝）→ 青 → 绿（中间调）→
 * 黄绿 → 黄（亮但还有细节）→ 橙 → 白（死白）。
 * 硬台阶，一档一个颜色，不插值。
 */
export const IRE_BANDS = [
  [72, 24, 110],
  [42, 84, 200],
  [34, 168, 214],
  [52, 196, 110],
  [176, 214, 64],
  [246, 200, 48],
  [242, 122, 42],
  [252, 252, 252],
];

/** 热成像（铁红）：黑 → 深紫 → 暗红 → 橙 → 黄 → 近白。平滑。 */
const IRON_STOPS = [
  [0, [8, 4, 22]],
  [0.18, [72, 10, 92]],
  [0.38, [170, 32, 84]],
  [0.58, [232, 112, 32]],
  [0.76, [250, 200, 62]],
  [0.9, [255, 250, 194]],
  [1, [255, 255, 255]],
];

function num(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/** 亮度：Rec.709 权重。伪彩色只认这一个数。 */
export function lumaOf(r, g, b) {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/** 参数归一化：模式名、强度 0–100、gamma 40–220。 */
export function normalize(opts) {
  const o = opts ?? {};
  const key = String(o.mode ?? "");
  const mode = MODES.some(([m]) => m === key) ? key : DEFAULT.mode;
  return {
    mode,
    strength: clamp(num(o.strength, DEFAULT.strength), 0, 100),
    gamma: clamp(num(o.gamma, DEFAULT.gamma), MIN_GAMMA, MAX_GAMMA),
  };
}

/** 强度为 0 才算恒等（强度是唯一开关）。 */
export function isIdentity(opts) {
  const o = normalize(opts ?? {});
  return !(o.strength > 0.01);
}

/** 曝光第几档（0–7）：按 gamma 调过之后切八段。 */
export function bandOf(luma, gamma = 100) {
  const t = clamp(Math.pow(clamp(luma, 0, 1), 100 / gamma), 0, 1);
  return Math.min(IRE_BANDS.length - 1, Math.floor(t * IRE_BANDS.length));
}

/** 平滑色标插值：给热成像这种连续渐变用。 */
export function rampAt(stops, t) {
  const x = clamp(t, 0, 1);
  for (let i = 1; i < stops.length; i++) {
    const [p1, c1] = stops[i];
    const [p0, c0] = stops[i - 1];
    if (x <= p1) {
      const k = p1 - p0 < 1e-6 ? 0 : (x - p0) / (p1 - p0);
      return [c0[0] + (c1[0] - c0[0]) * k, c0[1] + (c1[1] - c0[1]) * k, c0[2] + (c1[2] - c0[2]) * k];
    }
  }
  const last = stops[stops.length - 1][1];
  return [last[0], last[1], last[2]];
}

/**
 * 某一档亮度对应的颜色（0–255 浮点）。
 * 曝光是硬台阶取表，其余三种按各自公式算 —— 都不碰原像素，只吃亮度。
 */
export function colorOf(luma, mode, gamma = 100) {
  const t = clamp(Math.pow(clamp(luma, 0, 1), 100 / gamma), 0, 1);
  if (mode === "iron") return rampAt(IRON_STOPS, t);
  if (mode === "rainbow") {
    // 紫 → 蓝 → 青 → 绿 → 黄 → 红，色相从 275 走到 0
    const h = (275 * (1 - t) + 360) % 360;
    const s = 0.86;
    const l = 0.5;
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const hp = h / 60;
    const x = c * (1 - Math.abs((hp % 2) - 1));
    let r = 0;
    let g = 0;
    let b = 0;
    if (hp < 1) [r, g, b] = [c, x, 0];
    else if (hp < 2) [r, g, b] = [x, c, 0];
    else if (hp < 3) [r, g, b] = [0, c, x];
    else if (hp < 4) [r, g, b] = [0, x, c];
    else if (hp < 5) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];
    const m = l - c / 2;
    return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
  }
  if (mode === "night") {
    // 夜视：绿通道为主，红蓝只留一点点，暗部压到近黑
    const gain = Math.pow(t, 0.85);
    return [gain * 42, 18 + gain * 226, gain * 64];
  }
  const band = bandOf(luma, gamma);
  return IRE_BANDS[band].slice();
}

/**
 * 把画面替换（或混入）伪彩色。
 * 返回 { touched, mode } —— touched 是实际改动过的像素数。
 */
export function falsecolor(data, width, height, opts = {}) {
  const o = opts ?? {};
  const cfg = normalize(o);
  const k = cfg.strength / 100;
  if (!(k > 0.0001) || width < 1 || height < 1) return { touched: 0, mode: cfg.mode };
  if (data.length < width * height * 4) return { touched: 0, mode: cfg.mode };

  let touched = 0;
  for (let i = 0; i < width * height * 4; i += 4) {
    if (data[i + 3] === 0) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const [cr, cg, cb] = colorOf(lumaOf(r, g, b), cfg.mode, cfg.gamma);
    const nr = r + (cr - r) * k;
    const ng = g + (cg - g) * k;
    const nb = b + (cb - b) * k;
    if (nr !== r || ng !== g || nb !== b) touched++;
    data[i] = nr;
    data[i + 1] = ng;
    data[i + 2] = nb;
  }
  return { touched, mode: cfg.mode };
}

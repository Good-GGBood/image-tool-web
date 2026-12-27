// 图片转字符画：把每个格子压成一个字符，按深浅从字符表里挑一个。
//
// 两种打法：
//   ramp    —— 字符表按「墨的多少」排序，亮度低的用重字符（@），亮的用空格。
//              关键是每个格子必须"平均"而不是"取中心一个像素"：取中心的话
//              缩图会出现随机跳字，边上一会儿 @ 一会儿空格，看着像噪点。
//   braille —— 用盲文点阵（U+2800 起）：一个字符位里塞 2×4 个点，分辨率是
//              ramp 的 8 倍，适合把照片压成还能认出来的小图。
//
// 字体里字符的宽高比不是 1:1（多数字体一个字符约等于 0.5 个字高），
// 所以行数要乘 RATIO，不然出来的图被纵向拉长一倍。

export const CHARSETS = [
  ["classic", "经典", " .:-=+*#%@"],
  ["minimal", "极简", " ·:+#"],
  ["shade", "阴影块", " ░▒▓█"],
  ["matrix", "矩阵", " .;+xX$&@"],
];

/** 字符格宽高比：一个字符的宽度约为高度的百分之几。 */
export const RATIO = 0.5;

export const MODES = [
  ["ramp", "字符"],
  ["braille", "盲文点"],
];

export const DEFAULT = {
  cols: 96,
  mode: "ramp",
  charset: "classic",
  invert: false,
  contrast: 100,
  gamma: 100,
};

export const MIN_COLS = 20;
export const MAX_COLS = 240;
export const MIN_GAMMA = 40;
export const MAX_GAMMA = 260;
export const MIN_CONTRAST = 20;
export const MAX_CONTRAST = 300;

/** 盲文点的位序：左列四格 0x01/0x02/0x04/0x40，右列四格 0x08/0x10/0x20/0x80。 */
const DOT_BITS = [
  [0x01, 0x08],
  [0x02, 0x10],
  [0x04, 0x20],
  [0x40, 0x80],
];

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/** 字符表按 key 取字符数组；认不出的 key 退回第一张。 */
export function charsetOf(key) {
  const hit = CHARSETS.find((c) => c[0] === key) ?? CHARSETS[0];
  return [...hit[2]];
}

export function normalize(opts = {}) {
  const o = opts ?? {};
  const mode = MODES.some(([k]) => k === o.mode) ? o.mode : DEFAULT.mode;
  return {
    cols: Math.round(clamp(num(o.cols, DEFAULT.cols), MIN_COLS, MAX_COLS)),
    mode,
    charset: CHARSETS.some(([k]) => k === o.charset) ? o.charset : DEFAULT.charset,
    invert: o.invert === true,
    contrast: clamp(num(o.contrast, DEFAULT.contrast), MIN_CONTRAST, MAX_CONTRAST),
    gamma: clamp(num(o.gamma, DEFAULT.gamma), MIN_GAMMA, MAX_GAMMA),
  };
}

/** 输出多少行：按字符格宽高比折算。 */
export function rowsFor(width, height, opts = {}) {
  const o = normalize(opts);
  if (!(width > 0) || !(height > 0)) return 1;
  return Math.max(1, Math.round((height / width) * o.cols * RATIO));
}

/**
 * 把一格里所有像素平均成一个亮度。
 * @returns {number} 0–1，透明像素按白底处理（不计入）
 */
function cellLuma(data, width, height, x0, y0, x1, y1) {
  let sum = 0;
  let n = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const i = (y * width + x) * 4;
      if (data[i + 3] < 8) {
        sum += 255;
        n += 1;
        continue;
      }
      sum += data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
      n += 1;
    }
  }
  return n ? sum / n / 255 : 1;
}

/** 亮度整形：先 gamma 再绕 0.5 拉对比，最后按 invert 反转。 */
function shape(v, o) {
  const g = 100 / o.gamma;
  let out = Math.pow(clamp(v, 0, 1), g);
  out = 0.5 + (out - 0.5) * (o.contrast / 100);
  out = clamp(out, 0, 1);
  return o.invert ? 1 - out : out;
}

/**
 * 转字符画。
 * @param {Uint8ClampedArray} data RGBA
 * @returns {{lines: string[], cols: number, rows: number, mode: string, ink: number, text: string}}
 */
export function asciiArt(data, width, height, opts = {}) {
  const o = normalize(opts);
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  if (!data || data.length < w * h * 4) {
    return { lines: [""], cols: 0, rows: 0, mode: o.mode, ink: 0, text: "" };
  }

  const rows = rowsFor(w, h, o);
  const lines = [];
  let ink = 0;
  let cells = 0;

  if (o.mode === "braille") {
    for (let ry = 0; ry < rows; ry += 1) {
      let line = "";
      for (let cx = 0; cx < o.cols; cx += 1) {
        let bits = 0;
        for (let dy = 0; dy < 4; dy += 1) {
          for (let dx = 0; dx < 2; dx += 1) {
            const px0 = Math.floor(((cx * 2 + dx) * w) / (o.cols * 2));
            const px1 = Math.max(px0 + 1, Math.floor(((cx * 2 + dx + 1) * w) / (o.cols * 2)));
            const py0 = Math.floor(((ry * 4 + dy) * h) / (rows * 4));
            const py1 = Math.max(py0 + 1, Math.floor(((ry * 4 + dy + 1) * h) / (rows * 4)));
            const v = shape(cellLuma(data, w, h, Math.min(px0, w - 1), Math.min(py0, h - 1), Math.min(px1, w), Math.min(py1, h)), o);
            cells += 1;
            // 深的地方点上去（跟"墨"的逻辑一致），所以亮度低于一半才打点
            if (v < 0.5) {
              bits |= DOT_BITS[dy][dx];
              ink += 1;
            }
          }
        }
        line += String.fromCharCode(0x2800 + bits);
      }
      lines.push(line);
    }
    return { lines, cols: o.cols, rows, mode: o.mode, ink: cells ? ink / cells : 0, text: lines.join("\n") };
  }

  const ramp = charsetOf(o.charset);
  const last = ramp.length - 1;
  for (let ry = 0; ry < rows; ry += 1) {
    let line = "";
    for (let cx = 0; cx < o.cols; cx += 1) {
      const x0 = Math.min(w - 1, Math.floor((cx * w) / o.cols));
      const x1 = Math.min(w, Math.max(x0 + 1, Math.floor(((cx + 1) * w) / o.cols)));
      const y0 = Math.min(h - 1, Math.floor((ry * h) / rows));
      const y1 = Math.min(h, Math.max(y0 + 1, Math.floor(((ry + 1) * h) / rows)));
      const v = shape(cellLuma(data, w, h, x0, y0, x1, y1), o);
      // 亮 → 空格，暗 → 重字符，所以索引反过来取
      const idx = Math.round((1 - v) * last);
      const ch = ramp[clamp(idx, 0, last)];
      cells += 1;
      if (ch !== " " && ch !== "\u2800") ink += 1;
      line += ch;
    }
    lines.push(line);
  }
  return { lines, cols: o.cols, rows, mode: o.mode, ink: cells ? ink / cells : 0, text: lines.join("\n") };
}

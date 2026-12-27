// 条形码：把一串字符编成黑白条。零 DOM。
// 只做两种最常用的：Code 128（字母数字与符号都放得下）与 EAN-13（商品码）。
//
// 两种码的共同点：整条码就是「模块」的串，一个模块一格，黑就是 1。
// 差别在怎么把字符变成格子：Code 128 每一位是一个 11 格的图案，EAN-13 是
// 七格一组、左边六位按首位奇偶选 L 还是 G，右边一律用 R。

export const FORMATS = [
  ["code128", "Code 128（字母数字与符号）"],
  ["ean13", "EAN-13（13 位数字）"],
];

export const DEFAULT = {
  format: "code128",
  text: "",
  height: 20,
  module: 2,
  quiet: 10,
  showText: true,
  dark: "#000000",
  light: "#ffffff",
};

/** Code 128 的 107 个图案，每项是六段「条/空」的宽度，和为 11（停止符为 13）。 */
const C128 = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312",
  "132212", "221213", "221312", "231212", "112232", "122132", "122231", "113222",
  "123122", "123221", "223211", "221132", "221231", "213212", "223112", "312131",
  "311222", "321122", "321221", "312212", "322112", "322211", "212123", "212321",
  "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121",
  "313121", "211331", "231131", "213113", "213311", "213131", "311123", "311321",
  "331121", "312113", "312311", "332111", "314111", "221411", "431111", "111224",
  "111422", "121124", "121421", "141122", "141221", "112214", "112412", "122114",
  "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112",
  "421211", "212141", "214121", "412121", "111143", "111341", "131141", "114113",
  "114311", "411113", "411311", "113141", "114131", "311141", "411131", "211412",
  "211214", "211232", "2331112",
];

/** EAN-13 的三种七格图案：L（奇）、G（偶）、R（右半区）。 */
const EAN_L = [
  "0001101", "0011001", "0010011", "0111101", "0100011",
  "0110001", "0101111", "0111011", "0110111", "0001011",
];
const EAN_G = [
  "0100111", "0110011", "0011011", "0100001", "0011101",
  "0111001", "0000101", "0010001", "0001001", "0010111",
];
const EAN_R = [
  "1110010", "1100110", "1101100", "1000010", "1011100",
  "1001110", "1010000", "1000100", "1001000", "1110100",
];
/** 首位数字决定左边六位用 L 还是 G：0 是六个 L，1 是 LLGLGG…… */
const EAN_PARITY = [
  "LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG",
  "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL",
];

function pad(n, len) {
  let s = String(n);
  while (s.length < len) s = `0${s}`;
  return s;
}

/** EAN-13 的校验位：奇数位权重 1、偶数位权重 3，补到十位。 */
export function eanCheckDigit(digits12) {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    sum += Number(digits12[i]) * (i % 2 === 0 ? 1 : 3);
  }
  return (10 - (sum % 10)) % 10;
}

/** 收进 12 位数字，返回补好校验位的 13 位。 */
function normalizeEan(text) {
  const raw = String(text ?? "").replace(/[\s-]/g, "");
  if (!/^\d+$/.test(raw)) throw new Error("EAN-13 只放得下数字");
  if (raw.length === 12) return raw + eanCheckDigit(raw);
  if (raw.length !== 13) throw new Error("EAN-13 要 12 位（自动补校验位）或 13 位数字");
  if (Number(raw[12]) !== eanCheckDigit(raw.slice(0, 12))) throw new Error("第 13 位校验位不对，按前 12 位算应该是 " + eanCheckDigit(raw.slice(0, 12)));
  return raw;
}

/** 把 Code 128 的一个图案展开成格：「2 1 2」→ 两格黑、一格空、两格黑。 */
function pushPattern(out, pattern) {
  for (let i = 0; i < pattern.length; i += 1) {
    const w = Number(pattern[i]);
    const bit = i % 2 === 0 ? "1" : "0";
    for (let k = 0; k < w; k += 1) out.push(bit);
  }
}

/**
 * Code 128 只走 B 码表：可打印 ASCII（32–126）一个字符一个码字。
 * 没做 C 码表的数字压缩 —— 那要凑偶数位数字并处理切换，收益只在长数字串上，
 * 一起塞进来会让这里多出一堆分支，而多数人要印的是短编号。
 */
function encodeCode128(text) {
  const s = String(text ?? "");
  if (!s) throw new Error("内容还是空的");
  for (const ch of s) {
    const code = ch.codePointAt(0);
    if (code < 32 || code > 126) {
      throw new Error(`Code 128 只放得下可打印的 ASCII 字符，「${ch}」不行`);
    }
  }
  const start = 104; // Start B
  const data = [...s].map((ch) => ch.codePointAt(0) - 32);
  const values = [start, ...data];
  let sum = start;
  data.forEach((v, i) => {
    sum += v * (i + 1);
  });
  const check = sum % 103;
  values.push(check, 106);

  const bits = [];
  for (const v of values) pushPattern(bits, C128[v]);
  return { bits: bits.join(""), human: s };
}

function encodeEan13(text) {
  const code = normalizeEan(text);
  const parity = EAN_PARITY[Number(code[0])];
  let bits = "101";
  for (let i = 0; i < 6; i += 1) {
    const d = Number(code[i + 1]);
    bits += parity[i] === "L" ? EAN_L[d] : EAN_G[d];
  }
  bits += "01010";
  for (let i = 0; i < 6; i += 1) bits += EAN_R[Number(code[i + 7])];
  bits += "101";
  return { bits, human: code };
}

/**
 * 编成一个模块串。
 * @param {string} text
 * @param {"code128"|"ean13"} format
 * @returns {{format:string, bits:string, modules:number, human:string}}
 */
export function encodeBars(text, format = DEFAULT.format) {
  const fmt = format === "ean13" ? "ean13" : "code128";
  const { bits, human } = fmt === "ean13" ? encodeEan13(text) : encodeCode128(text);
  return { format: fmt, bits, modules: bits.length, human };
}

/** 码面的总模块宽度（含两侧静区）。EAN-13 的静区是 9 格，Code 128 习惯上给 10 格。 */
export function quietOf(code, quiet = DEFAULT.quiet) {
  const q = Math.max(0, Math.round(Number(quiet) || 0));
  return code.format === "ean13" ? Math.max(q, 9) : q;
}

/** 码面尺寸：宽度 = （模块数 + 两侧静区）× 模块宽，高度再留出人眼可读的那行字。 */
export function barcodeSize(code, opts = {}) {
  const o = { ...DEFAULT, ...opts };
  const quiet = quietOf(code, o.quiet);
  const module = Math.max(1, Number(o.module) || DEFAULT.module);
  const bar = Math.max(6, Number(o.height) || DEFAULT.height);
  const text = o.showText ? Math.max(8, Math.round(bar * 0.62)) : 0;
  return {
    width: (code.modules + quiet * 2) * module,
    height: bar + (text ? Math.round(text * 1.5) : 0),
    module,
    quiet,
    bar,
    text,
  };
}

/**
 * 把码画到画布上。
 * @param {CanvasRenderingContext2D} ctx
 * @param {{bits:string,modules:number,human:string,format:string}} code
 * @param {object} opts 同 DEFAULT，另加 x/y 落点
 */
export function paintBarcode(ctx, code, opts = {}) {
  const o = { ...DEFAULT, ...opts };
  const size = barcodeSize(code, o);
  const x = Math.round(Number(o.x) || 0);
  const y = Math.round(Number(o.y) || 0);

  if (o.light) {
    ctx.fillStyle = o.light;
    ctx.fillRect(x, y, size.width, size.height);
  }

  ctx.fillStyle = o.dark || "#000000";
  const top = y;
  for (let i = 0; i < code.bits.length; i += 1) {
    if (code.bits[i] !== "1") continue;
    // 同一串连续的黑格合成一个矩形，省掉逐格 fillRect
    let run = 1;
    while (i + run < code.bits.length && code.bits[i + run] === "1") run += 1;
    ctx.fillRect(x + (size.quiet + i) * size.module, top, run * size.module, size.bar);
    i += run - 1;
  }

  if (size.text > 0) {
    ctx.font = `600 ${size.text}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillStyle = o.dark || "#000000";
    ctx.fillText(code.human, x + size.width / 2, top + size.bar + Math.round(size.text * 0.18));
  }
  return size;
}

/** 供面板显示用的一句说明。 */
export function describe(code) {
  if (code.format === "ean13") return `EAN-13 · ${code.modules} 格 · ${code.human}`;
  return `Code 128 · ${code.modules} 格 · ${pad(code.human.length, 1)} 个字符`;
}

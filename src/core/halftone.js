// 半调网点：模拟印刷制版把连续调压成"每个网点占多大一块"。
// 和抖动减色的区别：抖动是在像素级别决定这一格黑还是白，看不出结构；
// 网点是真按角度旋转的格子，每个格子中间一团墨，放大能看见圆点。
// 零 DOM：只吃 ImageData 形状的对象。

export const DEFAULT = {
  cell: 0, // 网点点距（像素）。0 表示关掉 —— 默认不许动像素
  angle: 45, // 网角，周期 180°
  shape: "dot", // dot 圆点 / line 线条 / cross 十字
  color: false, // false 单色制版，true 青品黄三版叠印
  contrast: 1, // 上墨前先把灰阶拉一下，1 是不动
};

export const MIN_CELL = 2;
export const MAX_CELL = 24;

export const SHAPES = [
  ["dot", "圆点"],
  ["line", "线条"],
  ["cross", "十字"],
];

export const ANGLES = [
  [0, "0°"],
  [15, "15°"],
  [30, "30°"],
  [45, "45°"],
  [75, "75°"],
];

/**
 * 三块印版。offset 是相对基础角的偏移 ——
 * 实印刷青 15°、品 75°、黄 0°，互相差 60/45 度就是为了让三张网叠起来尽量少撞出龟纹。
 * 这里基准角已经由用户给，偏移保持同样的相对关系。
 */
const PLATES = [
  { ink: [0, 160, 200], offset: 0 }, // 青
  { ink: [230, 0, 130], offset: 30 }, // 品
  { ink: [255, 235, 0], offset: 15 }, // 黄
];

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * 规范化参数。点距小于 MIN_CELL 一律当"关掉"。
 */
export function normalize(opts = {}) {
  const cell = num(opts.cell, 0);
  return {
    cell: cell >= MIN_CELL ? Math.min(MAX_CELL, Math.round(cell)) : 0,
    angle: ((num(opts.angle, 45) % 180) + 180) % 180,
    shape: SHAPES.some(([key]) => key === opts.shape) ? opts.shape : "dot",
    color: opts.color === true,
    contrast: Math.min(2, Math.max(0.5, num(opts.contrast, 1))),
  };
}

export function isIdentity(h) {
  return !h || !(num(h.cell, 0) >= MIN_CELL);
}

/**
 * 格子内的阈值图：0 是"先上墨"（格心），1 是"最后上墨"（格角）。
 * 值域夹到 tmax 以下由调用方做 —— 这里只管形状，保证 v=1 时整格全墨。
 * @param {number} fx 格内横坐标 0..cell
 * @param {number} fy 格内纵坐标 0..cell
 * @param {number} cell 点距
 * @param {string} shape dot / line / cross
 * @returns {number} 0–1
 */
export function threshold(fx, fy, cell, shape = "dot") {
  const half = cell / 2;
  const tx = Math.min(1, Math.abs(fx - half) / half);
  const ty = Math.min(1, Math.abs(fy - half) / half);
  if (shape === "line") return ty;
  // 十字：取两条线阈值的较小者 —— 中心先上墨，慢慢长出四条臂，四角最后才黑
  if (shape === "cross") return Math.min(tx, ty);
  const dx = (fx - half) / half;
  const dy = (fy - half) / half;
  return Math.min(1, dx * dx + dy * dy);
}

/**
 * 主过程。原地改 data。
 * @param {Uint8ClampedArray} data
 * @param {number} width
 * @param {number} height
 * @param {object} opts
 * @returns {{touched:boolean, cellPx:number, angle:number, plates:number}}
 */
export function halftone(data, width, height, opts) {
  const o = normalize(opts);
  if (!width || !height || o.cell < MIN_CELL) {
    return { touched: false, cellPx: 0, angle: o.angle, plates: 0 };
  }
  const cell = o.cell;
  // 过渡带宽固定在阈值空间里，不跟着点距走。
  // 跟着点距走（比如 2/cell）会让"点距越大墨越多"：同样的中灰，格子大时
  // 过渡带占的阈值比例更小，墨点半径相对涨得快，墨量能从 24% 摊到 39%。
  // 固定下来，覆盖率就只由形状与亮度决定，换点距只是网点变大。
  const soft = 0.14;
  // 阈值压进 [soft/2, 1-soft/2]：两头各留半条过渡带，
  // 这样墨量 0 恰好算出覆盖 0（纯白纸面一点不上墨）、墨量 1 恰好算出覆盖 1（纯黑满版）。
  // 直接用 0–1 的阈值会在纯白图上于格心算出 50% 覆盖率，白纸上凭空多一圈灰点。
  const lo = soft * 0.5;
  const span = 1 - soft;
  const { contrast } = o;
  const plates = o.color ? PLATES : [{ ink: [0, 0, 0], offset: 0 }];
  // 每块版的角度不同 → 旋转矩阵各算一份，循环里不再调三角函数
  const setups = plates.map((p) => {
    const rad = (((o.angle + p.offset) % 180) * Math.PI) / 180;
    return { cos: Math.cos(rad), sin: Math.sin(rad), ink: p.ink };
  });

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (data[i + 3] === 0) continue;

      if (!o.color) {
        const lum = (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114) / 255;
        // 墨量是亮度的反相：越暗越吃墨。写成 lum 直接当墨量，整幅会正负颠倒 ——
        // 黑图被印成白纸、白纸被印成满版黑。
        let amt = (1 - lum - 0.5) * contrast + 0.5;
        amt = amt < 0 ? 0 : amt > 1 ? 1 : amt;
        const s = setups[0];
        const u = x * s.cos + y * s.sin;
        const w = -x * s.sin + y * s.cos;
        const fx = u - Math.floor(u / cell) * cell;
        const fy = w - Math.floor(w / cell) * cell;
        const t = lo + threshold(fx, fy, cell, o.shape) * span;
        let a = (amt - t) / soft + 0.5;
        a = a < 0 ? 0 : a > 1 ? 1 : a;
        const ink = Math.round(255 * (1 - a));
        data[i] = ink;
        data[i + 1] = ink;
        data[i + 2] = ink;
        continue;
      }

      // 三版叠印：从白纸开始，每块版按自己的覆盖率把颜色往墨色推（相乘，模拟透明油墨叠加）
      let r = 255;
      let g = 255;
      let b = 255;
      for (let k = 0; k < setups.length; k++) {
        const s = setups[k];
        const u = x * s.cos + y * s.sin;
        const w = -x * s.sin + y * s.cos;
        const fx = u - Math.floor(u / cell) * cell;
        const fy = w - Math.floor(w / cell) * cell;
        const t = lo + threshold(fx, fy, cell, o.shape) * span;
        // 青版看红通道的反相，品版看绿，黄版看蓝
        const src = 255 - data[i + k];
        let amt = (src / 255 - 0.5) * contrast + 0.5;
        amt = amt < 0 ? 0 : amt > 1 ? 1 : amt;
        let a = (amt - t) / soft + 0.5;
        a = a < 0 ? 0 : a > 1 ? 1 : a;
        if (a <= 0) continue;
        const ink = s.ink;
        r *= 1 - (a * (255 - ink[0])) / 255;
        g *= 1 - (a * (255 - ink[1])) / 255;
        b *= 1 - (a * (255 - ink[2])) / 255;
      }
      data[i] = Math.round(r);
      data[i + 1] = Math.round(g);
      data[i + 2] = Math.round(b);
    }
  }

  return { touched: true, cellPx: cell, angle: o.angle, plates: setups.length };
}

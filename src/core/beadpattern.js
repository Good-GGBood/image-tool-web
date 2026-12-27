// 拼豆图纸：把一张图变成可以照着摆的格子图 —— 一格格换成有限的几种豆子颜色，
// 每格写编号，边上标行列号，底下给配色清单和用量。
//
// 为什么单独一个模块：它的产物是"图纸"（一张新画出来的图），不是原图的像素。
// 前半段是纯算术（缩格子 → 数颜色 → 每格归到最近的一色），零 DOM、可以单独测；
// 后半段只是把算好的结果画成图纸，画布由调用方给。

import { extractPalette, textOn } from "./palette.js";

export const DEFAULT = { cols: 29, colors: 16, bead: "round", grid: true, codes: true, legend: true };
export const MIN_COLS = 8;
export const MAX_COLS = 120;
export const MIN_COLORS = 2;
export const MAX_COLORS = 32;
export const CELL = 16; // 图纸上一格多少像素
export const PAD = 18; // 四周留给行列号的地方
export const BEADS = [["round", "圆珠"], ["square", "方珠"], ["flat", "平铺"]];

const num = (v, fallback) => {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};
const clampInt = (v, lo, hi, fallback) => {
  const n = Math.round(num(v, fallback));
  return Math.max(lo, Math.min(hi, n));
};

/** 参数收敛：列数与颜色数夹进范围，豆形只认三种。 */
export function normalize(opts = {}) {
  const o = opts ?? {};
  const bead = BEADS.some(([k]) => k === o.bead) ? o.bead : DEFAULT.bead;
  return {
    cols: clampInt(o.cols, MIN_COLS, MAX_COLS, DEFAULT.cols),
    colors: clampInt(o.colors, MIN_COLORS, MAX_COLORS, DEFAULT.colors),
    bead,
    grid: o.grid === undefined ? DEFAULT.grid : Boolean(o.grid),
    codes: o.codes === undefined ? DEFAULT.codes : Boolean(o.codes),
    legend: o.legend === undefined ? DEFAULT.legend : Boolean(o.legend),
  };
}

/** 底板格数：列数定了，行数按原图比例算，至少一行。 */
export function boardSize(width, height, cols) {
  const c = clampInt(cols, MIN_COLS, MAX_COLS, DEFAULT.cols);
  if (!(width > 0) || !(height > 0)) return { cols: c, rows: 1 };
  return { cols: c, rows: Math.max(1, Math.round((height / width) * c)) };
}

/**
 * 把图压成格子：每格取格内不透明像素的平均色（不是取中心点 —— 取中心会让细线整条消失）。
 * @returns {{cols:number, rows:number, rgb:Float32Array, solid:Uint8Array}}
 */
export function cellsOf(data, width, height, cols, rows) {
  const rgb = new Float32Array(cols * rows * 3);
  const solid = new Uint8Array(cols * rows);
  for (let cy = 0; cy < rows; cy += 1) {
    const y0 = Math.floor((cy * height) / rows);
    const y1 = Math.max(y0 + 1, Math.floor(((cy + 1) * height) / rows));
    for (let cx = 0; cx < cols; cx += 1) {
      const x0 = Math.floor((cx * width) / cols);
      const x1 = Math.max(x0 + 1, Math.floor(((cx + 1) * width) / cols));
      let n = 0;
      let r = 0;
      let g = 0;
      let b = 0;
      for (let y = y0; y < y1 && y < height; y += 1) {
        for (let x = x0; x < x1 && x < width; x += 1) {
          const i = (y * width + x) << 2;
          if (data[i + 3] < 8) continue;
          r += data[i];
          g += data[i + 1];
          b += data[i + 2];
          n += 1;
        }
      }
      const k = cy * cols + cx;
      if (n > 0) {
        rgb[k * 3] = r / n;
        rgb[k * 3 + 1] = g / n;
        rgb[k * 3 + 2] = b / n;
        solid[k] = 1;
      }
    }
  }
  return { cols, rows, rgb, solid };
}

/** 按「人眼对绿最敏感」的红均值距离找最近的色。比直接算欧氏距离更贴近观感。 */
export function nearestOf(r, g, b, list) {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < list.length; i += 1) {
    const p = list[i];
    const rm = (r + p.rgb[0]) / 2;
    const dr = r - p.rgb[0];
    const dg = g - p.rgb[1];
    const db = b - p.rgb[2];
    const d = (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/**
 * 算出一张图纸的全部数据：格子、配色、每格用哪一色。
 * @returns {{cols:number, rows:number, palette:Array, index:Int16Array, counts:number[], beads:number, grid:{cols:number,rows:number}}}
 */
export function buildPlan(data, width, height, opts = {}) {
  const o = normalize(opts);
  const { cols, rows } = boardSize(width, height, o.cols);
  const cells = cellsOf(data, width, height, cols, rows);

  // 抽主色时喂的是「每格一像素」的小图：格子数本来就不多，等于先降噪再分色
  const packed = new Uint8ClampedArray(cols * rows * 4);
  let solidCells = 0;
  for (let k = 0; k < cols * rows; k += 1) {
    if (!cells.solid[k]) continue;
    packed[k * 4] = cells.rgb[k * 3];
    packed[k * 4 + 1] = cells.rgb[k * 3 + 1];
    packed[k * 4 + 2] = cells.rgb[k * 3 + 2];
    packed[k * 4 + 3] = 255;
    solidCells += 1;
  }

  const raw = solidCells ? extractPalette(packed, o.colors) : [];
  const index = new Int16Array(cols * rows).fill(-1);
  if (!raw.length) {
    return { cols, rows, palette: [], index, counts: [], beads: 0, solidCells: 0 };
  }

  const draft = raw.map((c) => ({ hex: c.hex, rgb: c.rgb, count: 0 }));
  for (let k = 0; k < cols * rows; k += 1) {
    if (!cells.solid[k]) continue;
    const hit = nearestOf(cells.rgb[k * 3], cells.rgb[k * 3 + 1], cells.rgb[k * 3 + 2], draft);
    index[k] = hit;
    draft[hit].count += 1;
  }

  // 编号按用量排：1 号是这颗图上用得最多的颜色，买豆子时最好先数它
  const order = draft
    .map((c, i) => ({ ...c, was: i }))
    .sort((a, b) => b.count - a.count || a.was - b.was);
  const remap = new Int16Array(draft.length);
  order.forEach((c, i) => { remap[c.was] = i; });
  for (let k = 0; k < index.length; k += 1) {
    if (index[k] >= 0) index[k] = remap[index[k]];
  }
  const palette = order.filter((c) => c.count > 0).map((c) => ({ hex: c.hex, rgb: c.rgb, count: c.count }));
  const keep = palette.length;
  for (let k = 0; k < index.length; k += 1) {
    if (index[k] >= keep) index[k] = -1;
  }
  let beads = 0;
  for (let k = 0; k < index.length; k += 1) if (index[k] >= 0) beads += 1;

  return { cols, rows, palette, index, counts: palette.map((c) => c.count), beads, solidCells };
}

/** 图纸的画布尺寸。 */
export function patternSize(plan, opts = {}) {
  const o = normalize(opts);
  const w = PAD * 2 + plan.cols * CELL;
  const rows = o.legend ? Math.ceil(plan.palette.length / legendColumns(w)) : 0;
  const h = PAD * 2 + plan.rows * CELL + (rows ? rows * 18 + 12 : 0);
  return { width: Math.max(1, w), height: Math.max(1, h) };
}

const LEGEND_ITEM = 96;
function legendColumns(width) {
  return Math.max(1, Math.floor((width - PAD * 2) / LEGEND_ITEM));
}

/**
 * 把图纸画到给定画布上。ctx 由调用方准备（DOM 里是 2D 上下文，测试里可以是记账的假对象）。
 * @returns {{width:number, height:number}}
 */
export function drawPattern(ctx, plan, opts = {}) {
  const o = normalize(opts);
  const size = patternSize(plan, o);
  const { width, height } = size;
  const mono = 'ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace';

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);

  const x0 = PAD;
  const y0 = PAD;
  const gridW = plan.cols * CELL;
  const gridH = plan.rows * CELL;

  // 每一格：填色 + 可选编号
  for (let cy = 0; cy < plan.rows; cy += 1) {
    for (let cx = 0; cx < plan.cols; cx += 1) {
      const i = plan.index[cy * plan.cols + cx];
      const px = x0 + cx * CELL;
      const py = y0 + cy * CELL;
      if (i < 0) {
        // 空着的格子画个浅叉：这块不用摆
        ctx.strokeStyle = "#e6e9ef";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(px + 4, py + 4);
        ctx.lineTo(px + CELL - 4, py + CELL - 4);
        ctx.moveTo(px + CELL - 4, py + 4);
        ctx.lineTo(px + 4, py + CELL - 4);
        ctx.stroke();
        continue;
      }
      const color = plan.palette[i];
      if (o.bead === "round") {
        ctx.fillStyle = color.hex;
        ctx.beginPath();
        ctx.arc(px + CELL / 2, py + CELL / 2, CELL * 0.44, 0, Math.PI * 2);
        ctx.fill();
        // 珠孔：一眼能看出这是颗珠子，不是贴纸
        ctx.strokeStyle = "rgba(0,0,0,.18)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(px + CELL / 2, py + CELL / 2, CELL * 0.16, 0, Math.PI * 2);
        ctx.stroke();
      } else if (o.bead === "square") {
        ctx.fillStyle = color.hex;
        ctx.fillRect(px + 1, py + 1, CELL - 2, CELL - 2);
      } else {
        ctx.fillStyle = color.hex;
        ctx.fillRect(px, py, CELL, CELL);
      }
      if (o.codes && CELL >= 14) {
        ctx.fillStyle = textOn(color.hex);
        ctx.font = `600 9px ${mono}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(i + 1), px + CELL / 2, py + CELL / 2 + 0.5);
      }
    }
  }

  // 格线：细线分隔，每五格加一条粗线（照着摆的时候靠它数格子）
  if (o.grid) {
    ctx.strokeStyle = "#c9ced8";
    ctx.lineWidth = 1;
    for (let cx = 0; cx <= plan.cols; cx += 1) {
      const px = x0 + cx * CELL + 0.5;
      const heavy = cx % 5 === 0;
      ctx.strokeStyle = heavy ? "#8b93a3" : "#dfe3ea";
      ctx.lineWidth = heavy ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(px, y0);
      ctx.lineTo(px, y0 + gridH);
      ctx.stroke();
    }
    for (let cy = 0; cy <= plan.rows; cy += 1) {
      const py = y0 + cy * CELL + 0.5;
      const heavy = cy % 5 === 0;
      ctx.strokeStyle = heavy ? "#8b93a3" : "#dfe3ea";
      ctx.lineWidth = heavy ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(x0, py);
      ctx.lineTo(x0 + gridW, py);
      ctx.stroke();
    }
  }

  // 行列号
  ctx.fillStyle = "#6b7280";
  ctx.font = `11px ${mono}`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  for (let cx = 0; cx < plan.cols; cx += 1) {
    if ((cx + 1) % 5 !== 0 && cx !== 0) continue;
    ctx.fillText(String(cx + 1), x0 + cx * CELL + CELL / 2, y0 / 2 + 1);
  }
  ctx.textAlign = "right";
  for (let cy = 0; cy < plan.rows; cy += 1) {
    if ((cy + 1) % 5 !== 0 && cy !== 0) continue;
    ctx.fillText(String(cy + 1), x0 - 4, y0 + cy * CELL + CELL / 2);
  }

  // 配色清单
  if (o.legend && plan.palette.length) {
    const cols = legendColumns(width);
    const top = y0 + gridH + 14;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    plan.palette.forEach((c, i) => {
      const gx = x0 + (i % cols) * LEGEND_ITEM;
      const gy = top + Math.floor(i / cols) * 18;
      ctx.fillStyle = c.hex;
      ctx.fillRect(gx, gy + 3, 11, 11);
      ctx.strokeStyle = "#c9ced8";
      ctx.lineWidth = 1;
      ctx.strokeRect(gx + 0.5, gy + 3.5, 11, 11);
      ctx.fillStyle = "#374151";
      ctx.font = `11px ${mono}`;
      ctx.fillText(`${i + 1} ${c.hex} ×${c.count}`, gx + 16, gy + 9);
    });
  }

  return size;
}

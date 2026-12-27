// 数字填色：把照片切成一块块色区，每块盖上「几号色」，印成一张能照着涂的线稿。
//
// 跟已有的几个「出一张图纸」的不是一回事：
//   拼豆图纸是规则的方格阵，一格一颗豆、编号是豆号，产物是摆件图纸；
//   字符画是按灰度挑一个字符，产物是文字；
//   转 SVG 是描边矢量化，产物是矢量路径；
//   这里是：先减到有限几罐颜色，再按「连通的一片」切块，一块只写一个号。
//
// 四条必须成立：
// 1. 号是「颜色」的号，不是「块」的号。同一罐色涂在画面三个地方，三处写同一个号 ——
//    按块编号的话一张图能排出几百个号，真要照着涂的人没法对上颜料。
// 2. 块必须是真的连通（四邻 BFS），不是按颜色查表：查表会把左上角和右下角那片天
//    算成同一块，号落在哪一边都不对，另一边就空着。
// 3. 太小的碎块要并进四周的主色。不并的话整张线稿全是几像素的小圈，
//    既写不下号，也没法用画笔涂 —— 那不是填色图，是把噪点画出来了。
// 4. 线只画「相邻两格颜色不一样」的那条边，不是每格都描一遍。
//    全描出来是棋盘格，不是色块轮廓。
//
// 纯数组运算（BFS 用显式栈，不递归），零 DOM 依赖。

import { extractPalette, textOn } from "./palette.js";

export const DEFAULT = { cols: 46, colors: 8, mode: "blank", numbers: true, legend: true };

export const MODES = [
  ["blank", "只留线（自己上色）"],
  ["tint", "淡底（给点提示）"],
  ["fill", "填满（看效果）"],
];

export const MIN_COLS = 12;
export const MAX_COLS = 96;
export const MIN_COLORS = 3;
export const MAX_COLORS = 18;

/** 一块至少要有这么多格，才值得单独留个号。 */
export const MIN_REGION = 4;

/** 图纸上一格多少像素：要能容下一个两三位数的号。 */
export const CELL = 26;
export const PAD = 22;
export const LINE = "#20242c";
export const PAPER = "#ffffff";

const clampInt = (v, lo, hi, fallback) => {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return fallback;
  return n < lo ? lo : n > hi ? hi : n;
};

function num(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/** 参数收敛：列数夹进范围，颜色数夹进范围，档位只认三种。 */
export function normalize(opts = {}) {
  const o = opts ?? {};
  const mode = MODES.some(([k]) => k === o.mode) ? o.mode : DEFAULT.mode;
  return {
    cols: clampInt(num(o.cols, DEFAULT.cols), MIN_COLS, MAX_COLS, DEFAULT.cols),
    colors: clampInt(num(o.colors, DEFAULT.colors), MIN_COLORS, MAX_COLORS, DEFAULT.colors),
    mode,
    numbers: o.numbers === undefined ? DEFAULT.numbers : Boolean(o.numbers),
    legend: o.legend === undefined ? DEFAULT.legend : Boolean(o.legend),
  };
}

/** 行数：按原图长宽比算，至少一行。 */
export function rowsOf(width, height, cols) {
  const c = Math.max(1, Math.round(cols) || DEFAULT.cols);
  const rows = Math.round((c * height) / Math.max(1, width));
  return Math.max(1, Math.min(MAX_COLS, rows || 1));
}

/** 每格在源图上占多少像素（可能小于 1，小图会被放大取样）。 */
export function cellPxOf(width, height, cols, rows) {
  return { x: width / cols, y: height / rows };
}

/** 最近色：色板里离得最近的那一档（按加权欧氏距离，绿通道权重低一点）。 */
export function nearestOf(r, g, b, list) {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < list.length; i += 1) {
    const c = list[i].rgb;
    const dr = r - c[0];
    const dg = g - c[1];
    const db = b - c[2];
    const d = dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** 四邻 BFS 标连通块。返回 labels（每格一个块号，-1 表示还没标）与块清单。 */
export function labelCells(index, cols, rows) {
  const total = cols * rows;
  const labels = new Int32Array(total).fill(-1);
  const stack = new Int32Array(total);
  const regions = [];
  for (let start = 0; start < total; start += 1) {
    if (labels[start] >= 0) continue;
    const color = index[start];
    const id = regions.length;
    let top = 0;
    let size = 0;
    let sx = 0;
    let sy = 0;
    let minX = cols;
    let maxX = -1;
    let minY = rows;
    let maxY = -1;
    stack[top++] = start;
    labels[start] = id;
    while (top > 0) {
      const cell = stack[--top];
      const cx = cell % cols;
      const cy = (cell - cx) / cols;
      size += 1;
      sx += cx;
      sy += cy;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;
      // 四邻：左右上下，越界跳过
      if (cx > 0) {
        const n = cell - 1;
        if (labels[n] < 0 && index[n] === color) {
          labels[n] = id;
          stack[top++] = n;
        }
      }
      if (cx < cols - 1) {
        const n = cell + 1;
        if (labels[n] < 0 && index[n] === color) {
          labels[n] = id;
          stack[top++] = n;
        }
      }
      if (cy > 0) {
        const n = cell - cols;
        if (labels[n] < 0 && index[n] === color) {
          labels[n] = id;
          stack[top++] = n;
        }
      }
      if (cy < rows - 1) {
        const n = cell + cols;
        if (labels[n] < 0 && index[n] === color) {
          labels[n] = id;
          stack[top++] = n;
        }
      }
    }
    regions.push({
      id,
      color,
      size,
      minX,
      maxX,
      minY,
      maxY,
      cx: sx / size,
      cy: sy / size,
    });
  }
  return { labels, regions };
}

/**
 * 把碎块并进四周的主色：只看一圈邻居里出现最多的那个色。
 * 就地改 index（不回改 labels，标号交给调用方重做一遍）。
 *
 * 判据是 canLabel：写不下号的块一律并掉。一块只剩两三格，号压上去就盖住整块，
 * 画笔也伸不进去；并进邻居之后它成了别人的一部分，那条边自然也不用画了。
 * 注意判据只能看格数，不能要求包围盒两个方向都够 —— 一条横向色带写不下号是
 * 因为它太窄，但一条竖着长、横着一格宽的色带完全写得下，一刀切会把后者也并掉。
 */
export function mergeSmall(index, cols, rows, labels, regions) {
  const total = cols * rows;
  let merged = 0;
  // 先记下哪些块要并：边改边判会把「刚并完又变小」的块反复处理
  const small = regions.filter((r) => r.size > 0 && !canLabel(r)).map((r) => r.id);
  if (!small.length) return 0;
  const isSmall = new Uint8Array(regions.length);
  for (const id of small) isSmall[id] = 1;
  const tally = new Int32Array(64);
  for (const id of small) {
    const r = regions[id];
    let best = -1;
    let bestN = 0;
    // 先只数「不是碎块」的邻居；一圈全是碎块时（一片孤立的小点丛）退一步，
    // 数全部邻居 —— 否则这种丛永远是 seen 0，谁都不肯先动，最后整片留在图上。
    for (let round = 0; round < 2 && best < 0; round += 1) {
      const loose = round === 1;
      tally.fill(0);
      let seen = 0;
      for (let y = Math.max(0, r.minY - 1); y <= Math.min(rows - 1, r.maxY + 1); y += 1) {
        for (let x = Math.max(0, r.minX - 1); x <= Math.min(cols - 1, r.maxX + 1); x += 1) {
          const cell = y * cols + x;
          if (labels[cell] === id) continue;
          // 拿另一块碎块的颜色当主色会把两团一起抹掉，所以第一轮先避开它们
          if (!loose && isSmall[labels[cell]]) continue;
          const color = index[cell];
          if (color < tally.length) {
            tally[color] += 1;
            seen += 1;
          }
        }
      }
      if (!seen) continue;
      for (let c = 0; c < tally.length; c += 1) {
        if (tally[c] > bestN) {
          bestN = tally[c];
          best = c;
        }
      }
    }
    if (best < 0 || best === r.color) continue;
    for (let y = r.minY; y <= r.maxY; y += 1) {
      for (let x = r.minX; x <= r.maxX; x += 1) {
        const cell = y * cols + x;
        if (labels[cell] === id) index[cell] = best;
      }
    }
    merged += 1;
  }
  // 改完 index 后 labels 已经对不上，重标一次
  if (merged) {
    const again = labelCells(index, cols, rows);
    labels.set(again.labels);
    regions.length = 0;
    for (const r of again.regions) regions.push(r);
  }
  return merged;
}

/**
 * 算一张填色图的方案。
 * @returns {null | {cols:number, rows:number, cellPx:{x:number,y:number}, palette:Array,
 *   index:Int16Array, labels:Int32Array, regions:Array, merged:number, numbers:number}}
 */
export function buildPlan(data, width, height, opts = {}) {
  const o = normalize(opts);
  if (!data || width < 1 || height < 1) return null;
  const rows = rowsOf(width, height, o.cols);
  const cols = o.cols;
  const cellPx = cellPxOf(width, height, cols, rows);
  const total = cols * rows;

  // 每格取均值：只取格心那一个像素会被边缘和噪声带走
  const grid = new Float32Array(total * 3);
  const hits = new Float32Array(total);
  const stepX = Math.max(1, Math.round(cellPx.x));
  const stepY = Math.max(1, Math.round(cellPx.y));
  for (let gy = 0; gy < rows; gy += 1) {
    const y0 = Math.min(height - 1, Math.floor(gy * cellPx.y));
    const y1 = Math.min(height, Math.max(y0 + 1, Math.floor((gy + 1) * cellPx.y)));
    for (let gx = 0; gx < cols; gx += 1) {
      const x0 = Math.min(width - 1, Math.floor(gx * cellPx.x));
      const x1 = Math.min(width, Math.max(x0 + 1, Math.floor((gx + 1) * cellPx.x)));
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let y = y0; y < y1; y += stepY) {
        for (let x = x0; x < x1; x += stepX) {
          const i = (y * width + x) * 4;
          r += data[i];
          g += data[i + 1];
          b += data[i + 2];
          n += 1;
        }
      }
      const k = gy * cols + gx;
      const div = n || 1;
      grid[k * 3] = r / div;
      grid[k * 3 + 1] = g / div;
      grid[k * 3 + 2] = b / div;
      hits[k] = n;
    }
  }

  const palette = extractPalette(data, o.colors);
  if (!palette.length) return null;

  const index = new Int16Array(total);
  for (let k = 0; k < total; k += 1) {
    index[k] = nearestOf(grid[k * 3], grid[k * 3 + 1], grid[k * 3 + 2], palette);
  }

  const first = labelCells(index, cols, rows);
  const labels = first.labels;
  const regions = first.regions;
  // 并碎块要跑几遍：「小碎块被另一个小碎块包着」时它一圈邻居全是碎块，
  // 第一遍跳过它，等外面那圈并完它才有主色可跟。
  let merged = 0;
  for (let pass = 0; pass < 3; pass += 1) {
    const done = mergeSmall(index, cols, rows, labels, regions);
    merged += done;
    if (!done) break;
  }

  // 用量按格数重算：extractPalette 数的是全图像素，图上要的是「这块颜色占多少格」
  const used = new Int32Array(palette.length);
  for (let k = 0; k < total; k += 1) used[index[k]] += 1;
  const colors = [];
  for (let i = 0; i < palette.length; i += 1) {
    if (!used[i]) continue;
    const p = palette[i];
    colors.push({
      hex: p.hex,
      rgb: p.rgb,
      cells: used[i],
      share: used[i] / total,
      regions: 0,
    });
  }
  // 号从 1 开始，按用量降序：买颜料先买用得多的那罐
  colors.sort((a, b) => b.cells - a.cells);
  const slot = new Int16Array(palette.length).fill(-1);
  // 对号靠 rgb 相等（extractPalette 的 rgb 互不相同），不靠对象身份
  for (let i = 0; i < colors.length; i += 1) {
    for (let j = 0; j < palette.length; j += 1) {
      if (palette[j].rgb === colors[i].rgb) slot[j] = i;
    }
  }
  for (let k = 0; k < total; k += 1) index[k] = slot[index[k]];
  for (const r of regions) r.color = slot[r.color];
  for (const r of regions) {
    if (colors[r.color]) colors[r.color].regions += 1;
  }

  return {
    cols,
    rows,
    cellPx,
    palette: colors,
    index,
    labels,
    regions,
    merged,
    numbers: colors.length,
  };
}

/** 图例一行放几项。 */
function legendColumns(width) {
  return Math.max(1, Math.floor((width - PAD * 2) / 118));
}

/** 图纸的画布尺寸。 */
export function sheetSize(plan, opts = {}) {
  const o = normalize(opts);
  const w = PAD * 2 + plan.cols * CELL;
  const rows = o.legend ? Math.ceil(plan.palette.length / legendColumns(w)) : 0;
  const h = PAD * 2 + plan.rows * CELL + (rows ? rows * 20 + 14 : 0);
  return { width: Math.max(1, w), height: Math.max(1, h) };
}

/** 这块区域够不够写下一个号：只看格数。 */
export function canLabel(region) {
  return region.size >= MIN_REGION;
}

/**
 * 把图纸画到给定画布上。ctx 由调用方准备（DOM 里是 2D 上下文，测试里可以是记账的假对象）。
 * @returns {{width:number, height:number, labels:number, lines:number}}
 */
export function drawSheet(ctx, plan, opts = {}) {
  const o = normalize(opts);
  const { width, height } = sheetSize(plan, o);
  const { cols, rows, index, palette, regions } = plan;
  const x0 = PAD;
  const y0 = PAD;
  const mono = 'ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace';

  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, width, height);

  // 底：淡底给一半透明度，填满给实色；只留线就什么都不铺
  if (o.mode !== "blank") {
    const alpha = o.mode === "tint" ? 0.22 : 1;
    ctx.globalAlpha = alpha;
    for (let cy = 0; cy < rows; cy += 1) {
      for (let cx = 0; cx < cols; cx += 1) {
        const i = index[cy * cols + cx];
        const p = palette[i];
        if (!p) continue;
        ctx.fillStyle = p.hex;
        ctx.fillRect(x0 + cx * CELL, y0 + cy * CELL, CELL, CELL);
      }
    }
    ctx.globalAlpha = 1;
  }

  // 线：只画「相邻两格颜色不一样」的那条边，外框也画
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 1;
  ctx.beginPath();
  let lines = 0;
  for (let cy = 0; cy < rows; cy += 1) {
    for (let cx = 0; cx < cols; cx += 1) {
      const i = index[cy * cols + cx];
      const left = x0 + cx * CELL;
      const top = y0 + cy * CELL;
      const right = left + CELL;
      const bottom = top + CELL;
      const same = (dx, dy) => {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) return false;
        return index[ny * cols + nx] === i;
      };
      if (!same(0, -1)) {
        ctx.moveTo(left, top);
        ctx.lineTo(right, top);
        lines += 1;
      }
      if (!same(-1, 0)) {
        ctx.moveTo(left, top);
        ctx.lineTo(left, bottom);
        lines += 1;
      }
      // 下边与右边只在最外一圈补：内部那条分界已经由对面那格的上边/左边画过了，
      // 两边各画一次是同一根线画两遍 —— 看着一样，但线宽会叠、导出的路径也多一倍。
      if (cy === rows - 1) {
        ctx.moveTo(left, bottom);
        ctx.lineTo(right, bottom);
        lines += 1;
      }
      if (cx === cols - 1) {
        ctx.moveTo(right, top);
        ctx.lineTo(right, bottom);
        lines += 1;
      }
    }
  }
  ctx.stroke();

  // 号：一块写一个，写在重心上（不是包围盒中心 —— 弯的一弯中心就跑到块外去了）
  let labels = 0;
  if (o.numbers) {
    const size = Math.round(CELL * 0.52);
    ctx.font = `${size}px ${mono}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const r of regions) {
      if (!canLabel(r)) continue;
      const p = palette[r.color];
      if (!p) continue;
      const tx = x0 + (r.cx + 0.5) * CELL;
      const ty = y0 + (r.cy + 0.5) * CELL;
      if (o.mode === "fill") {
        ctx.fillStyle = textOn(p.hex);
      } else {
        ctx.fillStyle = o.mode === "tint" ? "#3a3f4a" : LINE;
      }
      ctx.fillText(String(r.color + 1), tx, ty);
      labels += 1;
    }
  }

  // 图例：号 + 色块 + 用掉多少格
  if (o.legend) {
    let col = 0;
    let row = 0;
    const perRow = legendColumns(width);
    const baseY = y0 + rows * CELL + 12;
    for (let i = 0; i < palette.length; i += 1) {
      const p = palette[i];
      const left = x0 + col * 118;
      const top = baseY + row * 20;
      ctx.fillStyle = p.hex;
      ctx.fillRect(left, top, 14, 14);
      ctx.strokeStyle = LINE;
      ctx.lineWidth = 1;
      ctx.strokeRect(left + 0.5, top + 0.5, 13, 13);
      ctx.fillStyle = LINE;
      ctx.font = `11px ${mono}`;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(`${i + 1} · ${p.cells} 格`, left + 20, top + 7);
      col += 1;
      if (col >= perRow) {
        col = 0;
        row += 1;
      }
    }
  }

  return { width, height, labels, lines };
}

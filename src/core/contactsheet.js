/**
 * 联系表（contact sheet）：把多张图缩成小格，排在一张纸上，每格下面标文件名和编号。
 *
 * 跟已有几个多图工具的分工（这是它存在的理由）：
 *   stitch      把多张图**无缝**拼成一张大图，没有格位、没有文字，只有图；
 *   imposition  把图排成可对折装订的印张，为的是**打印成册**；
 *   idphoto     把**同一张**证件照排满相纸，为的是**省相纸**；
 *   socialsize  一张图按各平台尺寸各出一份，为的是**发到不同地方**；
 *   contactsheet 把**一批不同的图**缩成小格标上名字，为的是**挑片和归档** ——
 *                摄影师拍完一卷先出一张联系表，拿红笔在格子上圈，就是这个东西。
 *
 * 关键差别：**只有它会写字，也只有它的目的是「看小图 + 读文件名」。**
 * `stitch` 一行 `fillText` 都没有（见 test/contactsheet.test.js 的核对）。
 *
 * 零 DOM：版面计算、切格、页数全在这里；真正画到 canvas 的 `paintSheet` 收一个
 * 2D context，Node 里传假对象也能测。
 */

export const PAPERS = [
  ["a4", "A4", 210, 297],
  ["a5", "A5", 148, 210],
  ["a3", "A3", 297, 420],
  ["letter", "Letter", 215.9, 279.4],
];

export const ORDERS = [
  ["lrtb", "先横后竖"],
  ["tblr", "先竖后横"],
];

/** 编号格式。`none` 是不编号，只留文件名。 */
export const LABELS = [
  ["index", "编号 + 文件名"],
  ["name", "只有文件名"],
  ["indexOnly", "只有编号"],
  ["none", "不写字"],
];

export const DEFAULT = {
  paper: "a4",
  cols: 4,
  rows: 0, // 0 = 按栏宽和纸张自己算
  margin: 10, // 页边距，mm
  gutter: 4, // 格与格之间的间隙，mm
  caption: 5, // 每格下方留多高写字，mm。0 = 不留
  fontSize: 0, // 毫米，0 = 按 caption 高度自动定
  order: "lrtb",
  label: "index",
  dpi: 150,
  bg: "#ffffff",
  ink: "#111111",
  frame: true, // 每格图外面描一道细边
};

export const MIN_COLS = 1;
export const MAX_COLS = 12;
export const MIN_DPI = 72;
export const MAX_DPI = 600;
export const MIN_MARGIN = 0;
export const MAX_MARGIN = 40;
export const MIN_GUTTER = 0;
export const MAX_GUTTER = 20;

const MM_PER_INCH = 25.4;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const num = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

export function paperOf(key) {
  const hit = PAPERS.find(([k]) => k === key);
  return hit ?? PAPERS[0];
}

export function mmToPx(mm, dpi) {
  return Math.round((mm / MM_PER_INCH) * dpi);
}

export function normalize(opts) {
  const o = opts ?? {};
  const paper = PAPERS.some(([k]) => k === o.paper) ? o.paper : DEFAULT.paper;
  const order = ORDERS.some(([k]) => k === o.order) ? o.order : DEFAULT.order;
  const label = LABELS.some(([k]) => k === o.label) ? o.label : DEFAULT.label;
  return {
    paper,
    cols: clamp(Math.round(num(o.cols, DEFAULT.cols)), MIN_COLS, MAX_COLS),
    rows: clamp(Math.round(num(o.rows, DEFAULT.rows)), 0, MAX_COLS),
    margin: clamp(num(o.margin, DEFAULT.margin), MIN_MARGIN, MAX_MARGIN),
    gutter: clamp(num(o.gutter, DEFAULT.gutter), MIN_GUTTER, MAX_GUTTER),
    caption: clamp(num(o.caption, DEFAULT.caption), 0, 20),
    fontSize: clamp(num(o.fontSize, DEFAULT.fontSize), 0, 24),
    order,
    label,
    dpi: clamp(Math.round(num(o.dpi, DEFAULT.dpi)), MIN_DPI, MAX_DPI),
    bg: typeof o.bg === "string" && o.bg ? o.bg : DEFAULT.bg,
    ink: typeof o.ink === "string" && o.ink ? o.ink : DEFAULT.ink,
    frame: o.frame === undefined ? DEFAULT.frame : !!o.frame,
  };
}

/** 这一项永远不会改像素，但它照样有自己的「有没有意义」：不写字 + 没图 = 白纸。 */
export function isIdentity(opts, count) {
  const o = normalize(opts);
  return o.label === "none" && !(count > 0);
}

/**
 * 每格能分到多大。格高 = 图区高度 + caption 高度。
 * @returns {{cellW:number, cellH:number, imgH:number, fontSize:number, cols:number, rows:number, perPage:number}}
 */
export function cellPlan(opts, count) {
  const o = normalize(opts);
  const [, , pw, ph] = paperOf(o.paper);
  const innerW = Math.max(1, pw - o.margin * 2);
  const innerH = Math.max(1, ph - o.margin * 2);
  const cols = Math.max(1, o.cols);
  // 每格至少留 1 mm。间隔过宽时，格宽和每格起点必须一起改用可容纳的间距。
  const maxGap = (space, count) => count > 1 ? (space - count) / (count - 1) : Infinity;
  const gutter = Math.max(0, Math.min(o.gutter, maxGap(innerW, cols), maxGap(innerH, o.rows)));
  const cellW = Math.max(1, (innerW - gutter * (cols - 1)) / cols);
  // 每格至少要能放下 caption；caption 高度按毫米算，不随格宽缩
  const caption = Math.max(0, Math.min(o.caption, cellW * 0.6));
  // 一页最多能放几行（每格至少 16mm 高，再矮就认不出图了）
  const rowsFit = Math.max(1, Math.floor((innerH + gutter) / (16 + caption + gutter)));
  // rows 给 0 时按张数自动定：够用就好，不把格子压到最小。
  // 7 张图排 4 栏只该占 2 行 —— 排成 11 行会让每格只有 16mm 高，白瞎半张纸。
  const n = Math.max(0, Math.round(Number(count) || 0));
  const rowsAuto = n > 0 ? Math.min(rowsFit, Math.max(1, Math.ceil(n / cols))) : rowsFit;
  const rows = o.rows > 0 ? o.rows : rowsAuto;
  const cellH = Math.max(1, (innerH - gutter * (rows - 1)) / rows);
  const capH = Math.min(caption, cellH - 1);
  const imgH = Math.max(1, cellH - capH);
  // 字号：先用用户给的，没给就按 caption 高度的 68% 估，但不超过格宽的 1/8
  const auto = Math.min(capH * 0.68, cellW / 8);
  const fontSize = o.fontSize > 0 ? o.fontSize : Math.max(0, auto);
  const printFontSize = o.label === "none" ? 0 : Math.min(fontSize, capH * 0.8);
  return { cellW, cellH, gutter, imgH, capH, fontSize, printFontSize, cols, rows, innerW, innerH, perPage: cols * rows };
}

/**
 * 排好每一格。返回的坐标单位是**毫米**，原点在纸张左上角。
 *
 * @param {{width:number, height:number}[]} images 每张图的像素尺寸（只需要宽高，不需要图像）
 * @returns {{pages:object[][], cell:object, sheet:{w:number,h:number}, paper:string, count:number, perPage:number, pageCount:number}}
 *          pages[i] 是一页上的格子数组，每格 {index, x, y, w, h, imgX, imgY, imgW, imgH, captionY, captionH, text}
 */
export function planSheets(images, opts, names) {
  const o = normalize(opts);
  const list = Array.isArray(images) ? images : [];
  const cell = cellPlan(o, list.length);
  const [, , pw, ph] = paperOf(o.paper);
  const sheet = { w: pw, h: ph };

  const perPage = cell.perPage;
  const pages = [];
  for (let start = 0; start < list.length; start += perPage) {
    const slice = list.slice(start, start + perPage);
    const cells = slice.map((img, k) => {
      const i = start + k;
      // 顺序：先横后竖 或 先竖后横
      let col;
      let row;
      if (o.order === "tblr") {
        row = k % cell.rows;
        col = Math.floor(k / cell.rows);
      } else {
        col = k % cell.cols;
        row = Math.floor(k / cell.cols);
      }
      const x = o.margin + col * (cell.cellW + cell.gutter);
      const y = o.margin + row * (cell.cellH + cell.gutter);
      const box = { x: 0, y: 0, w: cell.cellW, h: cell.imgH };
      const iw = Math.max(1, Number(img?.width) || 1);
      const ih = Math.max(1, Number(img?.height) || 1);
      // contain：整张图完整放进去，不裁。联系表必须看得到全图，裁了就认不出片了。
      const scale = Math.min(box.w / iw, box.h / ih);
      const dW = iw * scale;
      const dH = ih * scale;
      const imgX = x + (cell.cellW - dW) / 2;
      const imgY = y + (cell.imgH - dH) / 2;
      return {
        index: i + 1,
        col,
        row,
        x,
        y,
        w: cell.cellW,
        h: cell.cellH,
        imgX,
        imgY,
        imgW: dW,
        imgH: dH,
        captionY: y + cell.imgH,
        captionH: cell.capH,
        text: captionFor(i, names?.[i], o.label),
      };
    });
    pages.push(cells);
  }
  return { pages, cell, sheet, paper: o.paper, count: list.length, perPage, pageCount: pages.length };
}

/** 编号从 1 开始，补零到跟总数一样宽 —— 100 张时 001，不是 1。 */
export function captionFor(index, name, label) {
  const n = index + 1;
  const idx = String(n).padStart(3, "0");
  const base = String(name ?? "").trim();
  if (label === "none") return "";
  if (label === "indexOnly") return idx;
  if (label === "name") return base;
  return base ? `${idx}  ${base}` : idx;
}

/**
 * 把一页画到 2D context 上。收 ctx 而不是创建 canvas —— Node 里传假对象就能测
 * 「画了几次、字号多少、文字内容对不对」。
 *
 * @param {object} ctx 2D context（需要 fillStyle / font / textAlign / textBaseline / fillRect / strokeRect / drawImage / fillText / save / restore）
 * @param {object} page planSheets().pages[i]
 * @param {object} plan planSheets() 的返回值
 * @param {object} opts 同 normalize
 * @param {{images:(any|null)[], dpi:number, drawImage?:Function}} paint
 */
export function paintSheet(ctx, page, plan, opts, paint) {
  const o = normalize(opts);
  const k = o.dpi / 25.4; // mm -> px
  const W = Math.round(plan.sheet.w * k);
  const H = Math.round(plan.sheet.h * k);

  ctx.save();
  ctx.fillStyle = o.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = "left";
  ctx.textBaseline = "top";

  const sources = paint?.images ?? [];
  const draw = paint?.drawImage;
  for (const c of page) {
    const src = sources[c.index - 1];
    const x = Math.round(c.imgX * k), y = Math.round(c.imgY * k);
    const w = Math.max(1, Math.round(c.imgW * k)), h = Math.max(1, Math.round(c.imgH * k));
    if (src && draw) {
      draw(ctx, src, x, y, w, h);
    }
    if (o.frame) {
      ctx.strokeStyle = o.ink;
      ctx.lineWidth = Math.max(1, k * 0.2);
      // 边框画出图的实际占位，不是格子 —— 留白和裁切一眼能分开
      if (Math.min(w, h) > ctx.lineWidth * 2) ctx.strokeRect(x, y, w, h);
    }
    if (c.text && plan.cell.printFontSize > 0) {
      ctx.fillStyle = o.ink;
      ctx.font = `${Math.max(1, Math.round(plan.cell.printFontSize * k))}px sans-serif`;
      ctx.fillText(c.text, Math.round(c.x * k), Math.round((c.captionY + c.captionH * 0.16) * k), Math.max(1, Math.floor(c.w * k)));
    }
  }
  ctx.restore();
  return { width: W, height: H, cells: page.length };
}

/** 整份联系表要几页。 */
export function pageCount(count, opts) {
  const per = cellPlan(opts, count).perPage;
  return per > 0 ? Math.ceil(Math.max(0, count) / per) : 0;
}

/**
 * 自动挑栏数：让每格尽量接近原图比例，同时用满纸张。
 * 只给「想要几列」的人用的辅助 —— 面板上一个「自动」按钮。
 */
export function autoCols(images, opts) {
  const o = normalize(opts);
  const list = Array.isArray(images) ? images : [];
  if (!list.length) return o.cols;
  // 取中位宽高比：整批图里最典型的那个比例
  const ratios = list
    .map((i) => (Number(i?.width) || 0) / (Number(i?.height) || 1))
    .filter((r) => Number.isFinite(r) && r > 0)
    .sort((a, b) => a - b);
  const ratio = ratios.length ? ratios[Math.floor(ratios.length / 2)] : 1;
  const [, , pw, ph] = paperOf(o.paper);
  const innerW = Math.max(1, pw - o.margin * 2);
  const innerH = Math.max(1, ph - o.margin * 2);
  let best = o.cols;
  let bestScore = -Infinity;
  for (let cols = MIN_COLS; cols <= MAX_COLS; cols++) {
    const cellW = (innerW - o.gutter * (cols - 1)) / cols;
    if (cellW <= 0) continue;
    const rows = Math.max(1, Math.floor((innerH + o.gutter) / (16 + o.caption + o.gutter)));
    const cellH = (innerH - o.gutter * (rows - 1)) / rows;
    const imgH = Math.max(1, cellH - o.caption);
    // 图区比例跟原图比例差多少（取对数，横竖两个方向对称）
    const err = Math.abs(Math.log(cellW / imgH / ratio));
    // 装得多再加一点分，但别为了装满把格子压得太扁
    const score = -err + Math.min(0.25, cols * rows * 0.004);
    if (score > bestScore) {
      bestScore = score;
      best = cols;
    }
  }
  return best;
}

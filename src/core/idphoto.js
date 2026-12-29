// 证件照排版：把一张照片按标准证件尺寸裁好，重复排满一张相纸。
// 纯计算，零 DOM —— 尺寸表、毫米换算、排布、裁切取源，全在这里算完，
// 面板只负责把算出来的格子画到画布上。
//
// 为什么单独做：证件照不是「缩放到某个像素」，是「毫米 + 冲印 DPI」这套物理尺寸。
// 一寸 25×35mm 在 300dpi 下是 295×413 像素，在 600dpi 下是 591×827 —— 拿像素当单位，
// 换一家冲印店就全错。所以这里所有尺寸都存毫米，只在最后一步换算成像素。

export const SIZES = [
  { key: "one", label: "一寸", w: 25, h: 35 },
  { key: "small1", label: "小一寸", w: 22, h: 32 },
  { key: "big1", label: "大一寸", w: 33, h: 48 },
  { key: "two", label: "二寸", w: 35, h: 49 },
  { key: "small2", label: "小二寸", w: 35, h: 45 },
  { key: "passport", label: "护照", w: 33, h: 48 },
];

export const PAPERS = [
  { key: "five", label: "5 寸相纸", w: 89, h: 127 },
  { key: "six", label: "6 寸相纸", w: 102, h: 152 },
];

export const MIN_DPI = 150;
export const MAX_DPI = 600;
export const MAX_GAP = 10; // mm
export const MAX_MARGIN = 20; // mm

export const DEFAULT = {
  size: "one",
  paper: "six",
  dpi: 300,
  gap: 2,
  margin: 3,
  anchorX: 50,
  anchor: 42, // 头顶留多少余地（%）：取 42 是因为证件照下巴以上要占大头
  guides: true,
};

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function pick(list, key, fallback) {
  return list.find((x) => x.key === key) ?? list.find((x) => x.key === fallback) ?? list[0];
}

/** 毫米换像素。四舍五入到整像素 —— 冲印机按整数像素摆，留小数会在格间挤出细缝。 */
export function mmToPx(mm, dpi) {
  const d = clamp(num(dpi, DEFAULT.dpi), MIN_DPI, MAX_DPI);
  return Math.max(1, Math.round((num(mm, 0) / 25.4) * d));
}

export function normalize(opts) {
  const o = opts ?? {};
  const size = pick(SIZES, o.size, DEFAULT.size);
  const paper = pick(PAPERS, o.paper, DEFAULT.paper);
  return {
    size: size.key,
    paper: paper.key,
    dpi: Math.round(clamp(num(o.dpi, DEFAULT.dpi), MIN_DPI, MAX_DPI)),
    gap: Math.round(clamp(num(o.gap, DEFAULT.gap), 0, MAX_GAP) * 10) / 10,
    margin: Math.round(clamp(num(o.margin, DEFAULT.margin), 0, MAX_MARGIN) * 10) / 10,
    anchorX: Math.round(clamp(num(o.anchorX, DEFAULT.anchorX), 0, 100)),
    anchor: Math.round(clamp(num(o.anchor, DEFAULT.anchor), 0, 100)),
    guides: o.guides === undefined ? DEFAULT.guides : Boolean(o.guides),
  };
}

/** 选中的证件尺寸（毫米）。 */
export function sizeOf(opts) {
  const o = normalize(opts);
  return pick(SIZES, o.size, DEFAULT.size);
}

/** 选中的相纸（毫米）。 */
export function paperOf(opts) {
  const o = normalize(opts);
  return pick(PAPERS, o.paper, DEFAULT.paper);
}

/** 单张证件照的像素尺寸。 */
export function photoPixels(opts) {
  const o = normalize(opts);
  const s = sizeOf(o);
  return { width: mmToPx(s.w, o.dpi), height: mmToPx(s.h, o.dpi) };
}

/** 整张相纸的像素尺寸。 */
export function sheetPixels(opts) {
  const o = normalize(opts);
  const p = paperOf(o);
  return { width: mmToPx(p.w, o.dpi), height: mmToPx(p.h, o.dpi) };
}

/**
 * 排布。
 * 完全铺满整张纸（不做「留一点白」这种含糊事）：能放几行几列先算出来，
 * 再把整体在纸里居中 —— 偏移只影响观感，不影响冲印裁切。
 * @returns {{width:number, height:number, perRow:number, perCol:number, count:number, photo:{width:number,height:number}, cells:{x:number,y:number,width:number,height:number,index:number}[]}}
 */
export function sheetLayout(opts) {
  const o = normalize(opts);
  const photo = photoPixels(o);
  const sheet = sheetPixels(o);
  // 图像边长至少 1 像素，留白和间距允许真正为零。
  const gap = o.gap === 0 ? 0 : mmToPx(o.gap, o.dpi);
  const margin = o.margin === 0 ? 0 : mmToPx(o.margin, o.dpi);

  // 可用宽度里能塞下几张：n 张要 n*w + (n-1)*gap，加一个 gap 是为了让 (n-1)*gap 变成 n*gap 的直接整除
  const room = (total) => Math.max(1, Math.floor((total - 2 * margin + gap) / (photo.width + gap)));
  const roomY = (total) => Math.max(1, Math.floor((total - 2 * margin + gap) / (photo.height + gap)));

  let perRow = room(sheet.width);
  let perCol = roomY(sheet.height);
  // 纸比一张证件照还小的时候强行放一张，让它超出纸边 —— 比算出 0 张无事可做要好，
  // 面板会拿「超出纸面」提示，用户自己换大纸或降 DPI。
  perRow = Math.max(1, perRow);
  perCol = Math.max(1, perCol);

  const blockW = perRow * photo.width + (perRow - 1) * gap;
  const blockH = perCol * photo.height + (perCol - 1) * gap;
  const startX = Math.round((sheet.width - blockW) / 2);
  const startY = Math.round((sheet.height - blockH) / 2);

  const cells = [];
  let index = 0;
  for (let row = 0; row < perCol; row += 1) {
    for (let col = 0; col < perRow; col += 1) {
      cells.push({
        x: startX + col * (photo.width + gap),
        y: startY + row * (photo.height + gap),
        width: photo.width,
        height: photo.height,
        index,
      });
      index += 1;
    }
  }

  return {
    width: sheet.width,
    height: sheet.height,
    perRow,
    perCol,
    count: cells.length,
    photo,
    block: { x: startX, y: startY, width: blockW, height: blockH },
    overflow: blockW > sheet.width || blockH > sheet.height,
    cells,
  };
}

/**
 * 从源图里取一块正好是目标比例的区域（等价 CSS 的 cover）。
 * anchor 是竖向着眼点：0 贴着上边、50 居中、100 贴下边。
 * 证件照的取景习惯是头顶留一点、下巴以上占大头，所以默认取 42（偏上）。
 * @returns {{sx:number, sy:number, sw:number, sh:number}}
 */
export function coverRect(sourceWidth, sourceHeight, targetWidth, targetHeight, anchor = 50, anchorX = 50) {
  const sw = Math.max(1, Math.floor(num(sourceWidth, 1)));
  const sh = Math.max(1, Math.floor(num(sourceHeight, 1)));
  const tw = Math.max(1, num(targetWidth, 1));
  const th = Math.max(1, num(targetHeight, 1));
  const a = clamp(num(anchor, 50), 0, 100) / 100;

  // 目标更「瘦」就按高对齐、裁左右；更「扁」就按宽对齐、裁上下
  if (tw / th <= sw / sh) {
    const takeW = Math.max(1, Math.round((sh * tw) / th));
    const sx = Math.round((sw - takeW) * clamp(num(anchorX, 50), 0, 100) / 100);
    return { sx: clamp(sx, 0, sw - takeW), sy: 0, sw: Math.min(takeW, sw), sh };
  }
  const takeH = Math.max(1, Math.round((sw * th) / tw));
  const sy = Math.round((sh - takeH) * a);
  return { sx: 0, sy: clamp(sy, 0, sh - takeH), sw, sh: Math.min(takeH, sh) };
}

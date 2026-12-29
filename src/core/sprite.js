// 雪碧图：把一批图排进一张画布，同时生成 CSS —— 前端拿走的是一张图 + 一段样式。
//
// 为什么不复用别的多图工具：
//   stitch / collage / contactsheet 都在"做一张给人看的图"，它们不管类名、不管 background-position、
//   也不管 1x/2x 的换算。这里是**给代码用的**，输出必须以类名为单位对齐像素。
//
// 三条规矩：
//   1. 每张图先按 maxHeight 等比缩到同一个高度，所以每行高度一样，行内只累加宽度 —— 布局能口算。
//   2. 画布尺寸可选补齐到 2 的幂（老 GPU 与某些引擎对非 2 次幂纹理不友好）。
//   3. CSS 里的宽高与坐标都按 dpr 折算：图是 2 倍大，写法是 1 倍小，`background-size` 兜住。

export const DEFAULT = { maxHeight: 128, gap: 0, columns: 0, dpr: 2, pot: true, prefix: "spr" };
export const MIN_HEIGHT = 16;
export const MAX_HEIGHT = 512;
export const MAX_GAP = 32;
export const MAX_SIDE = 4096;
export const DPRS = [
  [1, "1x"],
  [2, "2x"],
];

const clampInt = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(v) || 0)));

export function normalize(opts = {}) {
  const prefix = String(opts.prefix ?? DEFAULT.prefix).replace(/[^a-zA-Z0-9_-]/g, "") || DEFAULT.prefix;
  return {
    maxHeight: clampInt(opts.maxHeight ?? DEFAULT.maxHeight, MIN_HEIGHT, MAX_HEIGHT),
    gap: clampInt(opts.gap ?? DEFAULT.gap, 0, MAX_GAP),
    columns: clampInt(opts.columns ?? DEFAULT.columns, 0, 16),
    dpr: opts.dpr === 1 ? 1 : 2,
    pot: opts.pot !== false,
    prefix: /^-?\d/.test(prefix) ? "spr-" + prefix : prefix,
  };
}

/** 文件名 → 能当类名的片段。中文名会清空，所以清空了就用 img<n>。 */
export function keyOf(name, index = 0) {
  const base = String(name ?? "")
    .replace(/\.[^.]+$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base || `img${index + 1}`;
}

/** 重名加序号，保证每个类名唯一。 */
export function uniqueKeys(names) {
  const used = new Set();
  const next = new Map();
  return names.map((name, i) => {
    const base = keyOf(name, i);
    let key = base;
    let n = next.get(base) ?? 2;
    while (used.has(key)) key = base + "-" + n++;
    used.add(key);
    next.set(base, n);
    return key;
  });
}

/**
 * 每张图缩到同一高度（CSS 像素），返回 CSS 尺寸与设备像素尺寸。
 * 高度取 maxHeight，宽度按比例，最小 1px。
 */
export function fitSizes(list, opts = {}) {
  const o = normalize(opts);
  return list.map((it) => {
    const ratio = it.width > 0 && it.height > 0 ? it.width / it.height : 1;
    const cssH = o.maxHeight;
    const cssW = Math.max(1, Math.round(cssH * ratio));
    return { cssW, cssH, w: cssW * o.dpr, h: cssH * o.dpr };
  });
}

/** 默认限制为自动换行的目标边长。实际排版先算足需要的尺寸，再由面板校验像素预算。 */
export function nextPow2(n, limit = MAX_SIDE) {
  let p = 1;
  while (p < n && p < limit) p *= 2;
  return Math.min(limit, p);
}

/**
 * 排布。行优先填充：每行最多 columns 张（0 = 自动按 sqrt(n) 取整），
 * 行高统一（因为都缩到了同一高度），行内宽度累加。
 * @param {{w:number,h:number}[]} sizes 设备像素尺寸
 */
export function pack(sizes, opts = {}) {
  const o = normalize(opts);
  const n = sizes.length;
  if (!n) return { width: 0, height: 0, cells: [], rows: 0, cols: 0, fill: 0, cssWidth: 0, cssHeight: 0 };
  const targetCols = o.columns || Math.ceil(Math.sqrt(n));
  const cells = [];
  let x = 0, y = 0, rowHeight = 0;
  let inRow = 0, rows = 1, cols = 0;
  let maxW = 0, used = 0;
  for (const { w, h } of sizes) {
    // 自动排列允许提前折行。固定列数尊重用户选择，超宽图片也不能被画布截断。
    if (inRow === targetCols || (!o.columns && inRow && x + w > MAX_SIDE)) {
      x = 0;
      y += rowHeight + o.gap;
      inRow = rowHeight = 0;
      rows++;
    }
    cells.push({ x, y, w, h });
    maxW = Math.max(maxW, x + w);
    rowHeight = Math.max(rowHeight, h);
    cols = Math.max(cols, ++inRow);
    x += w + o.gap;
    used += w * h;
  }
  const maxH = y + rowHeight;
  const width = o.pot ? nextPow2(maxW, Infinity) : maxW;
  const height = o.pot ? nextPow2(maxH, Infinity) : maxH;
  return {
    width,
    height,
    cells,
    rows,
    cols,
    fill: width && height ? used / (width * height) : 0,
    cssWidth: width / o.dpr,
    cssHeight: height / o.dpr,
  };
}

const num = (v) => {
  const r = Math.round(v * 100) / 100;
  return String(r === 0 ? 0 : r);
};

/**
 * 生成 CSS。一条规则一个类，自带 width/height/background ——
 * 复制过去就能用，不依赖外面的容器类。
 */
export function cssText(entries, atlas, opts = {}) {
  const o = normalize(opts);
  const image = opts.imageName || "sprite.png";
  const lines = ["/* 雪碧图：由 image-tool-web 生成 */"];
  entries.forEach((e, i) => {
    const at = atlas.cells[i];
    if (!at) return;
    const w = at.w / o.dpr;
    const h = at.h / o.dpr;
    const x = at.x / o.dpr;
    const y = at.y / o.dpr;
    lines.push(
      `.${o.prefix}-${e.key}{display:inline-block;width:${w}px;height:${h}px;` +
        `background:url("${image}") -${num(x)}px -${num(y)}px / ${atlas.cssWidth}px ${atlas.cssHeight}px no-repeat}`,
    );
  });
  return lines.join("\n") + "\n";
}

/** 给打包用的清单：坐标都给了两套（设备像素 / CSS 像素），省得再算。 */
export function manifest(entries, atlas, opts = {}) {
  const o = normalize(opts);
  return entries.map((e, i) => {
    const at = atlas.cells[i] || { x: 0, y: 0, w: 0, h: 0 };
    return {
      key: e.key,
      name: e.name,
      x: at.x,
      y: at.y,
      w: at.w,
      h: at.h,
      cssX: at.x / o.dpr,
      cssY: at.y / o.dpr,
      cssW: at.w / o.dpr,
      cssH: at.h / o.dpr,
    };
  });
}

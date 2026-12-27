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
  return {
    maxHeight: clampInt(opts.maxHeight ?? DEFAULT.maxHeight, MIN_HEIGHT, MAX_HEIGHT),
    gap: clampInt(opts.gap ?? DEFAULT.gap, 0, MAX_GAP),
    columns: clampInt(opts.columns ?? DEFAULT.columns, 0, 16),
    dpr: opts.dpr === 1 ? 1 : 2,
    pot: opts.pot !== false,
    prefix: String(opts.prefix ?? DEFAULT.prefix).replace(/[^a-zA-Z0-9_-]/g, "") || DEFAULT.prefix,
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
  const used = new Map();
  return names.map((name, i) => {
    const base = keyOf(name, i);
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    return n === 1 ? base : `${base}-${n}`;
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

/** 把边长补到下一个 2 的幂（已经有上限，不会无限涨）。 */
export function nextPow2(n) {
  let p = 1;
  while (p < n && p < MAX_SIDE) p *= 2;
  return Math.min(MAX_SIDE, Math.max(1, p));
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
  const cols = o.columns || Math.max(1, Math.ceil(Math.sqrt(n)));
  const rows = Math.ceil(n / cols);

  const cells = [];
  let maxW = 0;
  let maxH = 0;
  for (let i = 0; i < n; i += 1) {
    const row = Math.floor(i / cols);
    const col = i % cols;
    let x = 0;
    for (let k = 0; k < col; k += 1) {
      const prev = cells[row * cols + k];
      if (prev) x += prev.w + o.gap;
    }
    let y = 0;
    for (let r = 0; r < row; r += 1) {
      const first = cells[r * cols];
      y += (first?.h ?? 0) + o.gap;
    }
    const s = sizes[i];
    cells.push({ x, y, w: s.w, h: s.h });
    maxW = Math.max(maxW, x + s.w);
    maxH = Math.max(maxH, y + s.h);
  }

  const width = o.pot ? nextPow2(maxW) : maxW;
  const height = o.pot ? nextPow2(maxH) : maxH;
  const used = cells.reduce((sum, c) => sum + c.w * c.h, 0);
  return {
    width,
    height,
    cells,
    rows,
    cols,
    fill: width && height ? used / (width * height) : 0,
    cssWidth: Math.max(1, Math.round(width / o.dpr)),
    cssHeight: Math.max(1, Math.round(height / o.dpr)),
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
    const w = Math.round(at.w / o.dpr);
    const h = Math.round(at.h / o.dpr);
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
      cssW: Math.round(at.w / o.dpr),
      cssH: Math.round(at.h / o.dpr),
    };
  });
}

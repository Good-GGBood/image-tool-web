// 拼接几何：把多张图按竖排 / 横排 / 网格摆到一个大画布上。纯计算，零 DOM。
// 每个 cell 同时给出"画到哪"（x/y/w/h）和"取源的哪一块"（sx/sy/sw/sh），
// 这样 grid 的 cover 裁剪和 contain 留白都不需要额外参数。

import { HARD_MAX_PIXELS } from "./decode.js";
import { fitPreview } from "./transform.js";

// 沿用解码时的总像素上限。长边或面积较大时额外提供一个可选的省内存尺寸。
export function stitchSize(layout, maxEdge = Infinity) {
  const { width, height } = layout;
  const size = fitPreview(width, height, maxEdge);
  const pixels = size.width * size.height;
  const edge = Math.max(size.width, size.height);
  const blocked = pixels > HARD_MAX_PIXELS;
  const maxSuggestedEdge = 16383;
  const maxSuggestedPixels = 40e6;
  if (pixels <= maxSuggestedPixels && edge <= maxSuggestedEdge) {
    return { ...size, blocked, suggested: null };
  }
  // 与最终绘制共用取整算法。特别细的图，短边取整后可能会多出一整行。
  let lo = 1;
  let hi = Math.min(edge, maxSuggestedEdge);
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const trial = fitPreview(width, height, mid);
    if (trial.width * trial.height <= maxSuggestedPixels) lo = mid;
    else hi = mid - 1;
  }
  return { ...size, blocked, suggested: fitPreview(width, height, lo) };
}

export const MODES = [
  { key: "vertical", label: "竖着拼" },
  { key: "horizontal", label: "横着拼" },
  { key: "grid", label: "网格" },
];

export const ALIGNS = [
  { key: "start", label: "靠左" },
  { key: "center", label: "居中" },
  { key: "end", label: "靠右" },
];

export const FITS = [
  { key: "cover", label: "填满裁剪" },
  { key: "contain", label: "完整留白" },
];

export const DEFAULT = {
  mode: "vertical",
  gap: 0,
  padding: 0,
  cellW: 0,
  cellH: 0,
  cols: 2,
  align: "center",
  fit: "cover",
};

function int(v, fallback = 0) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? n : fallback;
}

function alignOffset(outer, inner, align) {
  if (align === "start") return 0;
  if (align === "end") return Math.max(0, outer - inner);
  return Math.max(0, Math.round((outer - inner) / 2));
}

// 把一张 sw×sh 的源放进 tw×th 的格子里，返回取源区域与绘制位置（都是格子内坐标）
export function fitBox(sw, sh, tw, th, fit = "cover") {
  if (fit === "contain") {
    const k = Math.min(tw / sw, th / sh);
    const dw = Math.max(1, Math.round(sw * k));
    const dh = Math.max(1, Math.round(sh * k));
    return {
      dx: Math.round((tw - dw) / 2),
      dy: Math.round((th - dh) / 2),
      dw,
      dh,
      sx: 0,
      sy: 0,
      sw,
      sh,
    };
  }
  // cover：先算要取源里多大的中心块，正好能填满目标
  const k = Math.max(tw / sw, th / sh);
  const cw = Math.min(sw, Math.max(1, Math.round(tw / k)));
  const ch = Math.min(sh, Math.max(1, Math.round(th / k)));
  return {
    dx: 0,
    dy: 0,
    dw: tw,
    dh: th,
    sx: Math.round((sw - cw) / 2),
    sy: Math.round((sh - ch) / 2),
    sw: cw,
    sh: ch,
  };
}

export function computeLayout(sizes, opts = {}) {
  const o = { ...DEFAULT, ...opts };
  const gap = Math.max(0, int(o.gap));
  const pad = Math.max(0, int(o.padding));
  const list = (Array.isArray(sizes) ? sizes : []).filter((s) => s && s.width > 0 && s.height > 0);
  if (!list.length) return { width: 0, height: 0, cells: [] };

  if (o.mode === "grid") {
    // 图片比列数少时收窄，免得右边空一列
    const cols = Math.max(1, Math.min(12, Math.min(int(o.cols, 2) || 2, list.length)));
    const rows = Math.ceil(list.length / cols);
    const auto = Math.max(...list.map((s) => s.width));
    const cellW = Math.max(1, int(o.cellW) || auto);
    const cellH = Math.max(1, int(o.cellH) || cellW);
    const width = cols * cellW + gap * (cols - 1) + pad * 2;
    const height = rows * cellH + gap * (rows - 1) + pad * 2;
    const cells = list.map((s, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const ox = pad + col * (cellW + gap);
      const oy = pad + row * (cellH + gap);
      const b = fitBox(s.width, s.height, cellW, cellH, o.fit);
      return { x: ox + b.dx, y: oy + b.dy, w: b.dw, h: b.dh, sx: b.sx, sy: b.sy, sw: b.sw, sh: b.sh };
    });
    return { width, height, cells };
  }

  const targetW = int(o.cellW);
  const targetH = int(o.cellH);
  const vertical = o.mode !== "horizontal";

  // 统一的横截面尺寸：给了就按它等比缩放，没给就各图保持原样
  const boxes = list.map((s) => {
    if (vertical) {
      const w = targetW > 0 ? targetW : s.width;
      const h = targetW > 0 ? Math.max(1, Math.round((s.height * targetW) / s.width)) : s.height;
      return { w, h };
    }
    const h = targetH > 0 ? targetH : s.height;
    const w = targetH > 0 ? Math.max(1, Math.round((s.width * targetH) / s.height)) : s.width;
    return { w, h };
  });

  const span = vertical
    ? Math.max(...boxes.map((b) => b.w))
    : Math.max(...boxes.map((b) => b.h));
  const sum = boxes.reduce((a, b) => a + (vertical ? b.h : b.w), 0) + gap * (boxes.length - 1);

  const width = (vertical ? span : sum) + pad * 2;
  const height = (vertical ? sum : span) + pad * 2;

  let cursor = pad;
  const cells = boxes.map((b, i) => {
    const s = list[i];
    const off = alignOffset(span, vertical ? b.w : b.h, o.align);
    const x = vertical ? pad + off : cursor;
    const y = vertical ? cursor : pad + off;
    cursor += (vertical ? b.h : b.w) + gap;
    return { x, y, w: b.w, h: b.h, sx: 0, sy: 0, sw: s.width, sh: s.height };
  });

  return { width, height, cells };
}

// items 也可按格子准备临时图像。预览取整后宽高的缩放率可能不同，必须分别换算。
export function drawStitch(ctx, items, layout, scale = 1, background = "#ffffff") {
  ctx.save();
  try {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, layout.width * scale, layout.height * scale);
    layout.cells.forEach((c, i) => {
      const it = typeof items === "function" ? items(i, c) : items[i];
      if (!it?.image) return;
      const sx = it.ratioX ?? it.ratio ?? 1;
      const sy = it.ratioY ?? it.ratio ?? 1;
      try {
        ctx.drawImage(
          it.image, c.sx * sx, c.sy * sy, c.sw * sx, c.sh * sy,
          c.x * scale, c.y * scale, c.w * scale, c.h * scale,
        );
      } finally {
        it.release?.();
      }
    });
  } finally {
    ctx.restore();
  }
}

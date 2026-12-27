// 装订排版：把一排图排成「打印后对折、能订成一本」的印张。
//
// 跟已有几个多图工具的分工（这是它存在的理由）：
//   stitch  把多张图摆到**一张**大画布上，按阅读顺序从左到右排；
//   topdf   一张图一页，页序就是列表顺序；
//   idphoto 把**一张**证件照重复排满相纸；
//   split   把**一张**图切成若干块。
// 这里换的是「页序」：小册子模式下一张纸的正反面各放两页，而且第 1 页跟最后 1 页
// 印在同一面 —— 对折以后它们才挨着。8 页的本子是 8,1 / 2,7 / 6,3 / 4,5，
// 不是 1,2 / 3,4。排错了订出来是乱页，所以这套嵌套页序值得单独一个工具。
//
// 页序算法移植自 npm 包 `@lp-labs/document-print-layout` 0.1.0 的 `planPrint`：
// MIT，Copyright (c) 2026 Libin Prasanth。搬的是它的三条规则 ——
//   1. 补到 4 的倍数（空白页填 null，不把缺的页硬塞成最后一页的副本）；
//   2. 每张纸正面 [count-2i, 1+2i]、背面 [2+2i, count-1-2i] 的嵌套顺序；
//   3. signature 分批：每叠独立补齐，多叠的时候各自从头编号。
// 不照搬的是它的输入校验风格（它 throw，这里夹住并返回可用结果 ——
// 面板上的滑杆是活的，中途夹到非法值不该让整个面板抛异常）。
// 另外它输出的是「点」为单位的 PDF 槽位，这里输出毫米 + 像素两套，
// 因为冲印/打印是按毫米算的，屏幕上画预览是按像素算的。

const MM_PER_INCH = 25.4;

// 纸张按**印张**算：小册子模式下一张纸横放，对折后每页是它的一半。
export const PAPERS = [
  ["a4", "A4", 210, 297],
  ["a5", "A5", 148, 210],
  ["a3", "A3", 297, 420],
  ["letter", "Letter", 215.9, 279.4],
];

export const MODES = [
  ["booklet", "小册子"],
  ["duplex", "双面"],
  ["simplex", "单面"],
];

export const BINDINGS = [
  ["left", "左装订"],
  ["right", "右装订"],
];

export const FLIPS = [
  ["long-edge", "长边翻转"],
  ["short-edge", "短边翻转"],
];

export const MIN_SIGNATURE = 4;
export const MAX_SIGNATURE = 64;
export const MIN_DPI = 72;
export const MAX_DPI = 600;
export const MAX_PAGES = 200;

export const DEFAULT = {
  mode: "booklet",
  paper: "a4",
  signature: 16,
  binding: "left",
  flip: "long-edge",
  margin: 8, // 印张四边的留白（mm）
  gap: 0, // 对折处两页之间的缝（mm），给小册子留装订位
  dpi: 150,
  rotate: false, // 竖图是不是要转 90° 塞进横槽
  back: "#ffffff",
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const num = (v, fallback) => (Number.isFinite(v) ? v : fallback);

function pick(list, key, fallback) {
  return list.some(([k]) => k === key) ? key : fallback;
}

export function normalize(opts) {
  const o = opts ?? {};
  return {
    mode: pick(MODES, o.mode, DEFAULT.mode),
    paper: pick(PAPERS, o.paper, DEFAULT.paper),
    signature: Math.round(clamp(num(o.signature, DEFAULT.signature), MIN_SIGNATURE, MAX_SIGNATURE)),
    binding: pick(BINDINGS, o.binding, DEFAULT.binding),
    flip: pick(FLIPS, o.flip, DEFAULT.flip),
    margin: clamp(num(o.margin, DEFAULT.margin), 0, 40),
    gap: clamp(num(o.gap, DEFAULT.gap), 0, 30),
    dpi: Math.round(clamp(num(o.dpi, DEFAULT.dpi), MIN_DPI, MAX_DPI)),
    rotate: Boolean(o.rotate ?? DEFAULT.rotate),
    back: typeof o.back === "string" && /^#[0-9a-f]{3,8}$/i.test(o.back) ? o.back : DEFAULT.back,
  };
}

export function paperOf(key) {
  const hit = PAPERS.find(([k]) => k === key);
  if (!hit) return PAPERS[0];
  return hit;
}

export function mmToPx(mm, dpi) {
  return Math.round((mm / MM_PER_INCH) * dpi);
}

/**
 * 印张的物理尺寸（mm）。小册子/双面模式横放 —— 两页并排才需要宽边。
 */
export function sheetSize(o) {
  const [, , w, h] = paperOf(o.paper);
  const wide = o.mode !== "simplex";
  return wide ? { w: Math.max(w, h), h: Math.min(w, h) } : { w: Math.min(w, h), h: Math.max(w, h) };
}

/**
 * 算出所有印张的页序。
 *
 * @param {number} pages 图片张数
 * @param {object} opts
 * @returns {{sheet:number, signature:number, side:string, slots:{page:number|null, x:number, y:number, w:number, h:number, rotation:number}[]}[]}
 *         坐标单位是毫米，原点在印张左上角。
 */
export function planPrint(pages, opts) {
  const o = normalize(opts);
  const total = Math.round(clamp(num(pages, 0), 0, MAX_PAGES));
  if (total < 1) return [];

  const { w: sheetW, h: sheetH } = sheetSize(o);
  const m = Math.min(o.margin, Math.min(sheetW, sheetH) / 3);
  const innerW = sheetW - m * 2;
  const innerH = sheetH - m * 2;
  if (innerW <= 0 || innerH <= 0) return [];

  // 只有对折小册子在同一面排两页。普通双面打印的正面和背面各占整个版心。
  const perSide = o.mode === "booklet" ? 2 : 1;
  const gap = perSide === 2 ? Math.min(o.gap, innerW / 4) : 0;
  const slotW = perSide === 2 ? (innerW - gap) / 2 : innerW;

  // slot 是这一面上的第几个槽（0 左 / 1 右）
  const slot = (page, index, back) => ({
    page,
    x: m + index * (slotW + gap),
    y: m,
    w: slotW,
    h: innerH,
    // 短边翻转时背面整体转 180°：纸翻过来以后内容才不会倒着。
    rotation: back && o.flip === "short-edge" ? 180 : 0,
  });

  const out = [];

  if (o.mode !== "booklet") {
    if (o.mode === "simplex") {
      for (let p = 1; p <= total; p++) {
        out.push({ sheet: p, signature: 1, side: "front", slots: [slot(p, 0, false)] });
      }
      return out;
    }
    // 双面：一页正面、一页背面；页数是奇数时背面是空白（不能拿最后一张图重复顶上）
    for (let p = 1; p <= total; p += 2) {
      const sheet = (p + 1) / 2;
      out.push({ sheet, signature: 1, side: "front", slots: [slot(p, 0, false)] });
      out.push({ sheet, signature: 1, side: "back", slots: [slot(p + 1 <= total ? p + 1 : null, 0, true)] });
    }
    return out;
  }

  // 小册子：每叠独立补到 4 的倍数，叠内从外往内嵌套
  let sheet = 0;
  for (let offset = 0, sig = 1; offset < total; offset += o.signature, sig++) {
    const actual = Math.min(o.signature, total - offset);
    const count = Math.ceil(actual / 4) * 4;
    const logical = n => n <= actual ? offset + n : null;
    for (let i = 0; i < count / 4; i++) {
      sheet += 1;
      let front = [logical(count - 2 * i), logical(1 + 2 * i)];
      let back = [logical(2 + 2 * i), logical(count - 1 - 2 * i)];
      // 右装订：整条页序左右互换，折起来以后翻页方向才对
      if (o.binding === "right") {
        front = front.slice().reverse();
        back = back.slice().reverse();
      }
      out.push({ sheet, signature: sig, side: "front", slots: front.map((p, j) => slot(p, j, false)) });
      out.push({ sheet, signature: sig, side: "back", slots: back.map((p, j) => slot(p, j, true)) });
    }
  }
  return out;
}

/**
 * 把一张图按 contain 塞进槽里，返回它实际占的矩形（毫米，相对槽左上角）。
 * 只在需要画预览/合成时用，纯几何。
 */
export function fitInto(imgW, imgH, box, rotate = false) {
  if (!(imgW > 0) || !(imgH > 0) || !(box.w > 0) || !(box.h > 0)) return null;
  const iw = rotate ? imgH : imgW;
  const ih = rotate ? imgW : imgH;
  const k = Math.min(box.w / iw, box.h / ih);
  const w = iw * k;
  const h = ih * k;
  return { x: (box.w - w) / 2, y: (box.h - h) / 2, w, h, rotated: rotate };
}

/** 整份排版用掉多少张纸（正反面算同一张）。 */
export function sheetCount(plan) {
  if (!plan.length) return 0;
  return new Set(plan.map((s) => s.sheet)).size;
}

/** 一共多少面（打印的「页」数，PDF 里就是一页）。 */
export function sideCount(plan) {
  return plan.length;
}

/** 有没有补白页。 */
export function blankCount(plan) {
  let n = 0;
  for (const side of plan) for (const s of side.slots) if (s.page === null) n += 1;
  return n;
}

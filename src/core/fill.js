// 留白填充：把图塞进另一个比例的画布里，空出来的地方用"自己放大模糊"或纯色补上。
// 零 DOM 依赖（只依赖 Canvas2D 接口），预览与导出共用同一套代码。
//
// 不用 ctx.filter = "blur(..)"：Safari 长期没有这个属性，而且预览与导出必须一致。
// 这里的模糊是「缩到很小再逐级放大」—— 每次双线性插值都是一次低通，
// 五六级叠下来和真高斯几乎看不出差别，还比卷积快一个数量级。

import { makeCanvas, ctx2d } from "./encode.js";

export const RATIOS = [
  { key: "source", label: "原比例" },
  { key: "1:1", label: "1:1", w: 1, h: 1 },
  { key: "4:5", label: "4:5", w: 4, h: 5 },
  { key: "9:16", label: "9:16", w: 9, h: 16 },
  { key: "16:9", label: "16:9", w: 16, h: 9 },
];

export const BGS = [
  ["blur", "模糊"],
  ["color", "纯色"],
];

export const DEFAULT = { ratio: "1:1", bg: "blur", color: "#101319", blur: 24, pad: 0 };

/** 目标画布尺寸：面积不变，长宽比换成 ratio。ratio 为 "source" 时原样返回。 */
export function fillSize(width, height, ratio) {
  const spec = RATIOS.find((r) => r.key === ratio);
  if (!spec || !spec.w) return { width, height };
  // 面积守恒：目标宽高比是 rw:rh，缩放系数取 sqrt(原面积 / 目标面积)
  const k = Math.sqrt((width * height) / (spec.w * spec.h));
  return {
    width: Math.max(1, Math.round(spec.w * k)),
    height: Math.max(1, Math.round(spec.h * k)),
  };
}

/** 把 source 按 cover 裁好，然后模糊着铺满 target × target。 */
function drawBlurred(ctx, source, sw, sh, tw, th, amount) {
  // cover：先按目标比例裁出源图中间那块
  const k = Math.max(tw / sw, th / sh);
  const cw = Math.min(sw, Math.round(tw / k));
  const ch = Math.min(sh, Math.round(th / k));
  const sx = Math.round((sw - cw) / 2);
  const sy = Math.round((sh - ch) / 2);

  // amount 越大糊得越狠：24 大约是"完全看不出内容"的档
  const edge = Math.max(tw, th);
  const small = Math.max(4, Math.round(edge / Math.max(4, amount)));
  const w0 = Math.max(1, Math.round((tw * small) / edge));
  const h0 = Math.max(1, Math.round((th * small) / edge));

  const tiny = makeCanvas(w0, h0);
  const tctx = ctx2d(tiny);
  tctx.imageSmoothingEnabled = true;
  tctx.imageSmoothingQuality = "high";
  tctx.drawImage(source, sx, sy, cw, ch, 0, 0, w0, h0);

  // 逐级翻倍放大回去。一次放到目标是块状，分几级就柔了。
  let cur = tiny;
  let cw2 = w0;
  let ch2 = h0;
  while (cw2 < tw || ch2 < th) {
    const nw = Math.min(tw, Math.max(cw2 + 1, Math.round(cw2 * 2)));
    const nh = Math.min(th, Math.max(ch2 + 1, Math.round(ch2 * 2)));
    const next = makeCanvas(nw, nh);
    const nx = ctx2d(next);
    nx.imageSmoothingEnabled = true;
    nx.imageSmoothingQuality = "high";
    nx.drawImage(cur, 0, 0, nw, nh);
    cur = next;
    cw2 = nw;
    ch2 = nh;
  }
  ctx.drawImage(cur, 0, 0, tw, th);
}

/**
 * 把 source 画进 targetW × targetH：背景按 opts.bg 补，前景完整放下、居中、留 pad 边距。
 * @param {{bg?:string, color?:string, blur?:number, pad?:number}} opts
 */
export function paintFill(ctx, source, sw, sh, targetW, targetH, opts = {}) {
  const pad = Math.min(0.4, Math.max(0, opts.pad ?? 0));

  if (opts.bg === "color") {
    ctx.fillStyle = opts.color || "#101319";
    ctx.fillRect(0, 0, targetW, targetH);
  } else {
    drawBlurred(ctx, source, sw, sh, targetW, targetH, opts.blur ?? 24);
  }

  // 前景：完整放下（contain），居中
  const boxW = targetW * (1 - pad * 2);
  const boxH = targetH * (1 - pad * 2);
  const k = Math.min(boxW / sw, boxH / sh);
  const dw = Math.max(1, Math.round(sw * k));
  const dh = Math.max(1, Math.round(sh * k));
  const dx = Math.round((targetW - dw) / 2);
  const dy = Math.round((targetH - dh) / 2);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, sw, sh, dx, dy, dw, dh);
}

/** 一步到位：源画布 → 填充后的新画布。 */
export function fillCanvas(source, opts = {}) {
  const target = fillSize(source.width, source.height, opts.ratio);
  const out = makeCanvas(target.width, target.height);
  paintFill(ctx2d(out), source, source.width, source.height, target.width, target.height, opts);
  return out;
}

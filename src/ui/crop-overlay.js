// 交互式裁剪框。内部一律用"视图像素"坐标（调用方传入的 dims），渲染时按画布实际显示比例换算。
// 只负责框选，不碰像素数据。支持锁定长宽比。

import { el } from "./dom.js";

const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

/**
 * @param {HTMLElement} host 与预览画布同尺寸的相对定位容器
 * @param {HTMLCanvasElement} canvas
 * @param {(rect:{x:number,y:number,w:number,h:number}|null)=>void} onchange
 */
export function createCropOverlay(host, canvas, onchange) {
  const layer = el("div.crop-layer", { hidden: true });
  const shade = el("div.crop-shade");
  const rect = el("div.crop-rect");
  const grid = el("div.crop-grid");
  rect.append(grid);
  for (const h of HANDLES) rect.append(el("div.crop-handle", { dataset: { h } }));
  layer.append(shade, rect);
  host.append(layer);

  let source = { width: 1, height: 1 };
  /** 当前裁剪框，视图像素 */
  let crop = { x: 0, y: 0, w: 1, h: 1 };
  /** 锁定比例，null = 自由 */
  let aspect = null;

  // 预览像素和 CSS 盒子分别取整，极细图的横纵缩放率可能相差数倍。
  const displayScale = (r = canvas.getBoundingClientRect()) => ({
    x: (r.width || canvas.width || 1) / source.width,
    y: (r.height || canvas.height || 1) / source.height,
  });

  const minSize = () => {
    const s = displayScale();
    return {
      w: Math.min(source.width, Math.max(1, 16 / s.x)),
      h: Math.min(source.height, Math.max(1, 16 / s.y)),
    };
  };

  /** 等比后缩到画面内（只整体位移，不改比例） */
  const clampBox = (box) => {
    const min = minSize();
    let w, h;
    if (aspect) {
      // 能容纳的最大等比框可能小于手柄的最小显示尺寸。
      const maxH = Math.min(source.height, source.width / aspect);
      h = Math.min(maxH, Math.max(min.h, min.w / aspect, Math.min(box.h, box.w / aspect)));
      w = h * aspect;
    } else {
      w = Math.min(source.width, Math.max(min.w, box.w));
      h = Math.min(source.height, Math.max(min.h, box.h));
    }
    const x = Math.max(0, Math.min(box.x, source.width - w));
    const y = Math.max(0, Math.min(box.y, source.height - h));
    return { x, y, w, h };
  };

  /** 按比例压缩 box，并保持 anchorX/anchorY 指定的边不动 */
  const lockAspect = (box, anchorX, anchorY) => {
    if (!aspect) return box;
    const { x, y, w, h } = box;
    const nw = w / h > aspect ? h * aspect : w;
    const nh = nw / aspect;
    return {
      x: anchorX === 1 ? x + (w - nw) / 2 : anchorX === 2 ? x + w - nw : x,
      y: anchorY === 1 ? y + (h - nh) / 2 : anchorY === 2 ? y + h - nh : y,
      w: nw,
      h: nh,
    };
  };

  const paint = () => {
    if (!crop) {
      layer.hidden = true;
      return;
    }
    layer.hidden = false;
    const s = displayScale();
    const x1 = crop.x * s.x;
    const y1 = crop.y * s.y;
    const x2 = (crop.x + crop.w) * s.x;
    const y2 = (crop.y + crop.h) * s.y;

    rect.style.left = `${x1}px`;
    rect.style.top = `${y1}px`;
    rect.style.width = `${x2 - x1}px`;
    rect.style.height = `${y2 - y1}px`;

    // 单一遮罩挖洞，缩放时不会露缝
    shade.style.clipPath =
      `polygon(0 0,0 100%,${x1}px 100%,${x1}px ${y1}px,${x2}px ${y1}px,${x2}px ${y2}px,` +
      `${x1}px ${y2}px,${x1}px 100%,100% 100%,100% 0)`;
  };

  const commit = () => {
    paint();
    onchange?.(crop ? { ...crop } : null);
  };

  let drag = null;

  const toView = (e) => {
    const r = canvas.getBoundingClientRect();
    const s = displayScale(r);
    return { x: (e.clientX - r.left) / s.x, y: (e.clientY - r.top) / s.y };
  };

  const inside = (p) =>
    crop && p.x >= crop.x && p.x <= crop.x + crop.w && p.y >= crop.y && p.y <= crop.y + crop.h;

  layer.addEventListener("pointerdown", (e) => {
    if (drag || e.button !== 0) return;
    const handle = e.target?.dataset?.h;
    const p = toView(e);
    e.preventDefault();
    try { layer.setPointerCapture(e.pointerId); } catch { /* 合成事件没有真指针 */ }

    if (handle) {
      drag = { mode: "resize", handle, start: p, box: { ...crop } };
    } else if (inside(p)) {
      drag = { mode: "move", start: p, box: { ...crop } };
    } else {
      drag = { mode: "create", start: p };
      crop = clampBox({ x: p.x, y: p.y, w: 1, h: 1 });
      commit();
    }
    drag.pointerId = e.pointerId;
  });

  layer.addEventListener("pointermove", (e) => {
    if (!drag || drag.pointerId !== e.pointerId) return;
    const p = toView(e);
    const b = drag.box;

    if (drag.mode === "move") {
      crop = {
        ...b,
        x: Math.max(0, Math.min(b.x + p.x - drag.start.x, source.width - b.w)),
        y: Math.max(0, Math.min(b.y + p.y - drag.start.y, source.height - b.h)),
      };
    } else if (drag.mode === "resize") {
      const h = drag.handle;
      let x1 = b.x;
      let y1 = b.y;
      let x2 = b.x + b.w;
      let y2 = b.y + b.h;
      if (h.includes("w")) x1 = p.x;
      if (h.includes("e")) x2 = p.x;
      if (h.includes("n")) y1 = p.y;
      if (h.includes("s")) y2 = p.y;

      const box = {
        x: Math.min(x1, x2),
        y: Math.min(y1, y2),
        w: Math.abs(x2 - x1),
        h: Math.abs(y2 - y1),
      };

      // 锚点：被拖手柄的对侧保持不变
      const ax = h.includes("w") ? 2 : h.includes("e") ? 0 : 1;
      const ay = h.includes("n") ? 2 : h.includes("s") ? 0 : 1;
      crop = clampBox(lockAspect(box, ax, ay));
    } else {
      const box = {
        x: Math.min(drag.start.x, p.x),
        y: Math.min(drag.start.y, p.y),
        w: Math.abs(p.x - drag.start.x),
        h: Math.abs(p.y - drag.start.y),
      };
      // 新框以起点为左上角
      crop = clampBox(lockAspect(box, 0, 0));
    }
    commit();
  });

  const stop = (e) => {
    if (drag?.pointerId === e.pointerId) drag = null;
  };
  layer.addEventListener("pointerup", stop);
  layer.addEventListener("pointercancel", stop);
  layer.addEventListener("dblclick", () => {
    crop = { x: 0, y: 0, w: source.width, h: source.height };
    if (aspect) crop = centerBox(aspect);
    commit();
  });

  /** 画面内最大的、居中、指定比例的框 */
  function centerBox(ratio) {
    let w = source.width;
    let h = w / ratio;
    if (h > source.height) {
      h = source.height;
      w = h * ratio;
    }
    return { x: (source.width - w) / 2, y: (source.height - h) / 2, w, h };
  }

  return {
    layer,
    get crop() {
      return crop ? { ...crop } : null;
    },
    get aspect() {
      return aspect;
    },
    /** 视图尺寸变化时重建整图框 */
    sync(dims, nextRect = null) {
      drag = null;
      source = dims;
      // 已保存的裁剪可能小于当前显示下的拖动阈值，恢复时必须保持原样。
      crop = nextRect ? { ...nextRect } : aspect ? centerBox(aspect) : { x: 0, y: 0, w: dims.width, h: dims.height };
      paint();
    },
    /** 画布尺寸变化后重绘（不改框） */
    repaint: paint,
    hide() {
      layer.hidden = true;
    },
    show() {
      layer.hidden = false;
      paint();
    },
    /** 设为指定框（调用方已换算好），可选同时改比例 */
    set(newRect, nextAspect = aspect) {
      aspect = nextAspect;
      if (!newRect) return;
      crop = clampBox(newRect);
      commit();
    },
    /** 只改比例并按当前框中心重排 */
    setAspect(ratio) {
      aspect = ratio;
      if (!crop) return;
      const cx = crop.x + crop.w / 2;
      const cy = crop.y + crop.h / 2;
      const box = ratio ? centerBox(ratio) : { x: crop.x, y: crop.y, w: crop.w, h: crop.h };
      if (ratio) {
        // 尽量保留原中心
        box.x = Math.max(0, Math.min(cx - box.w / 2, source.width - box.w));
        box.y = Math.max(0, Math.min(cy - box.h / 2, source.height - box.h));
      }
      crop = clampBox(box);
      commit();
    },
  };
}

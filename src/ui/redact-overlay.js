// 遮蔽框浮层：在画布上拖出新框、拖动已有框、Delete 删除。
// 坐标一律用画布像素；显示靠百分比，画布缩放后不用重算。

import { el } from "./dom.js";

export function createRedactOverlay(host, canvas, onChange) {
  const layer = el("div.redact-layer");
  host.append(layer);

  /** @type {{x:number,y:number,w:number,h:number,mode:string,node:HTMLElement}[]} */
  const regions = [];
  let selected = -1;
  let drag = null;
  let currentMode = "mosaic";
  let currentStrength = 1;

  const snapshot = () => regions.map(({ x, y, w, h, mode, strength }) => ({ x, y, w, h, mode, strength }));
  const emit = () => onChange(snapshot(), selected);

  function toCanvas(e) {
    const r = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - r.left) * canvas.width / (r.width || 1),
      y: (e.clientY - r.top) * canvas.height / (r.height || 1),
    };
  }

  function span(a, b, limit) {
    if (limit < 6) return [0, limit];
    const start = Math.max(0, Math.min(Math.floor(Math.min(a, b)), limit - 1));
    const end = Math.min(limit, Math.ceil(Math.max(a, b)));
    return [start, Math.max(1, end - start)];
  }

  function paint() {
    const W = canvas.width || 1;
    const H = canvas.height || 1;
    for (let i = 0; i < regions.length; i++) {
      const r = regions[i];
      const s = r.node.style;
      s.left = `${(r.x / W) * 100}%`;
      s.top = `${(r.y / H) * 100}%`;
      s.width = `${(r.w / W) * 100}%`;
      s.height = `${(r.h / H) * 100}%`;
      r.node.dataset.selected = String(i === selected);
    }
  }

  function select(i) {
    selected = i;
    paint();
    emit();
  }

  function makeNode(reg) {
    const node = el("div.redact-box", { title: "拖动移动位置" });
    node.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      if (drag || e.button !== 0) return;
      const i = regions.indexOf(reg);
      if (i < 0) return;
      select(i);
      try { node.setPointerCapture(e.pointerId); } catch { /* 合成事件没有真指针 */ }
      const p = toCanvas(e);
      drag = { kind: "move", pointerId: e.pointerId, i, from: p, orig: { x: reg.x, y: reg.y } };
    });
    return node;
  }

  layer.addEventListener("pointerdown", (e) => {
    if (drag || e.button !== 0 || !canvas.width || !canvas.height) return;
    try { layer.setPointerCapture(e.pointerId); } catch { /* 合成事件没有真指针 */ }
    const p = toCanvas(e);
    const reg = { x: p.x, y: p.y, w: 0, h: 0, mode: currentMode, strength: currentStrength, node: null };
    reg.node = makeNode(reg);
    layer.append(reg.node);
    regions.push(reg);
    select(regions.length - 1);
    drag = { kind: "new", pointerId: e.pointerId, i: regions.length - 1, from: p };
  });

  layer.addEventListener("pointermove", (e) => {
    if (!drag || drag.pointerId !== e.pointerId) return;
    const p = toCanvas(e);
    const reg = regions[drag.i];
    if (drag.kind === "new") {
      [reg.x, reg.w] = span(drag.from.x, p.x, canvas.width);
      [reg.y, reg.h] = span(drag.from.y, p.y, canvas.height);
    } else {
      reg.x = Math.max(0, Math.min(Math.round(drag.orig.x + p.x - drag.from.x), canvas.width - reg.w));
      reg.y = Math.max(0, Math.min(Math.round(drag.orig.y + p.y - drag.from.y), canvas.height - reg.h));
    }
    paint();
    emit();
  });

  function endDrag(e) {
    if (!drag || drag.pointerId !== e.pointerId) return;
    const reg = regions[drag.i];
    // 拖太小 = 误触，直接丢掉
    if (drag.kind === "new" && (reg.w < Math.min(6, canvas.width) || reg.h < Math.min(6, canvas.height))) {
      reg.node.remove();
      regions.splice(drag.i, 1);
      selected = regions.length - 1;
    }
    drag = null;
    paint();
    emit();
  }
  layer.addEventListener("pointerup", endDrag);
  layer.addEventListener("pointercancel", endDrag);

  document.addEventListener("keydown", (e) => {
    if (drag || layer.hidden || layer.closest(".is-comparing") || e.defaultPrevented || e.target?.isContentEditable ||
        document.querySelector("dialog[open], .fz-backdrop:not([hidden])") ||
        /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName)) return;
    if ((e.key === "Delete" || e.key === "Backspace") && selected >= 0 && regions[selected]) {
      e.preventDefault();
      regions[selected].node.remove();
      regions.splice(selected, 1);
      selected = regions.length - 1;
      paint();
      emit();
    }
  });

  return {
    layer,
    /** 统一改所有框的强度 */
    setDefaults(mode, strength) {
      currentMode = mode;
      currentStrength = strength;
    },
    setStrength(v) {
      currentStrength = v;
      for (const r of regions) r.strength = v;
      emit();
    },
    /** 新拖出的框用这种遮蔽方式 */
    setDefaultMode(mode) {
      currentMode = mode;
      if (selected >= 0 && regions[selected]) {
        regions[selected].mode = mode;
        paint();
        emit();
      }
    },
    get regions() {
      return snapshot();
    },
    get selected() {
      return selected;
    },
    get currentMode() {
      return currentMode;
    },
    /** 改当前选中框的遮蔽方式 */
    setMode(mode) {
      if (selected >= 0 && regions[selected]) {
        regions[selected].mode = mode;
        emit();
      }
    },
    remove(i) {
      if (!regions[i]) return;
      regions[i].node.remove();
      regions.splice(i, 1);
      selected = regions.length - 1;
      paint();
      emit();
    },
    clear() {
      drag = null;
      for (const r of regions) r.node.remove();
      regions.length = 0;
      selected = -1;
      paint();
      emit();
    },
    /** 整批换掉所有框：撤销/重做要把框连位置一起还原 */
    setRegions(list = []) {
      for (const r of regions) r.node.remove();
      regions.length = 0;
      drag = null;
      for (const raw of list) {
        const reg = {
          x: raw.x, y: raw.y, w: raw.w, h: raw.h,
          mode: raw.mode ?? currentMode,
          strength: raw.strength ?? currentStrength,
          node: null,
        };
        reg.node = makeNode(reg);
        layer.append(reg.node);
        regions.push(reg);
      }
      selected = regions.length - 1;
      paint(); // 只同步视图，不能覆盖刚还原的源图坐标
    },
    paint,
    hide() {
      layer.hidden = true;
    },
    show() {
      layer.hidden = false;
    },
  };
}

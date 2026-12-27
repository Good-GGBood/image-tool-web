// 切图预览层：只画切分线，不做交互。DOM 位置全用百分比，跟画布实际像素无关。

import { el } from "./dom.js";

export function createSplitOverlay(host) {
  const layer = el("div.split-layer");
  const shade = el("div.split-shade", { hidden: true });
  layer.append(shade);
  host.append(layer);

  let last = { vertical: [], horizontal: [] };

  function paint(lines) {
    if (lines) last = lines;
    const { vertical, horizontal } = last;
    layer.replaceChildren(
      shade,
      ...vertical.map((t) =>
        el("div.split-line.split-v", { style: { left: `${t * 100}%` } }),
      ),
      ...horizontal.map((t) =>
        el("div.split-line.split-h", { style: { top: `${t * 100}%` } }),
      ),
    );
  }

  return {
    layer,
    paint,
    show() {
      layer.hidden = false;
    },
    hide() {
      layer.hidden = true;
    },
    clear() {
      last = { vertical: [], horizontal: [] };
      paint();
    },
  };
}

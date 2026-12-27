import { el } from "./dom.js";

/** 只遮住预览，主画布仍可安全用于取色和历史缩略图。 */
export function createComparison(inner, button, paintOriginal) {
  const original = el("canvas.preview-grid", { width: 0, height: 0, "aria-hidden": "true" });
  const before = el("span.before", { text: "原图", "aria-hidden": "true" });
  const after = el("span.after", { text: "处理后", "aria-hidden": "true" });
  const slider = el("div.comparison", {
    role: "slider", tabindex: 0, hidden: true, "aria-label": "原图显示比例",
    "aria-valuemin": 0, "aria-valuemax": 100,
    title: "拖动或用方向键调整，双击回到中间，Esc 退出对比",
  }, original, before, after, el("div.compare-line", { "aria-hidden": "true" }));
  inner.append(slider);

  let position = 50;
  let pointer = null;
  let geometry = null;

  function move(value) {
    position = Math.min(100, Math.max(0, Math.round(value * 10) / 10));
    slider.style.setProperty("--cut", position + "%");
    slider.setAttribute("aria-valuenow", position);
    slider.setAttribute("aria-valuetext", `原图 ${position}%，处理后 ${Math.round(1000 - position * 10) / 10}%`);
    before.hidden = position < 25;
    after.hidden = position > 75;
  }

  // 滤镜参数变化时几何位置不变，沿用原图。切图前由工作台关闭对比。
  function refresh(state, size) {
    if (slider.hidden) return;
    const { crop, rotate, flipH, flipV } = state;
    const key = [size.width, size.height, crop?.x, crop?.y, crop?.w, crop?.h, rotate, flipH, flipV].join("/");
    if (geometry === key) return;
    original.width = size.width;
    original.height = size.height;
    paintOriginal(original.getContext("2d"), state, size);
    geometry = key;
  }

  function endDrag() {
    if (pointer !== null && slider.hasPointerCapture(pointer)) slider.releasePointerCapture(pointer);
    pointer = null;
  }
  function close() {
    if (slider.hidden) return;
    endDrag();
    slider.hidden = true;
    inner.classList.remove("is-comparing");
    button.setAttribute("aria-pressed", "false");
    button.classList.remove("is-on");
    geometry = null;
    original.width = original.height = 0;
  }
  function open(state, size) {
    slider.hidden = false;
    refresh(state, size);
    inner.classList.add("is-comparing");
    button.setAttribute("aria-pressed", "true");
    button.classList.add("is-on");
    move(50);
    slider.focus({ preventScroll: true });
  }

  function follow(event) {
    if (pointer !== event.pointerId) return;
    const rect = slider.getBoundingClientRect();
    if (rect.width) move(100 * (event.clientX - rect.left) / rect.width);
  }
  slider.addEventListener("pointerdown", event => {
    if (pointer !== null || event.button !== 0 || !event.isPrimary) return;
    pointer = event.pointerId;
    slider.setPointerCapture(pointer);
    follow(event);
  });
  slider.addEventListener("pointermove", follow);
  for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) {
    slider.addEventListener(name, event => { if (pointer === event.pointerId) endDrag(); });
  }
  slider.addEventListener("dblclick", () => move(50));
  slider.addEventListener("keydown", event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const values = {
      ArrowLeft: position - 1, ArrowDown: position - 1, PageDown: position - 10, Home: 0,
      ArrowRight: position + 1, ArrowUp: position + 1, PageUp: position + 10, End: 100,
    };
    if (event.key === "Escape") {
      close();
      button.focus({ preventScroll: true });
    } else if (Object.hasOwn(values, event.key)) move(values[event.key]);
    else return;
    event.preventDefault();
    event.stopPropagation();
  });

  button.setAttribute("aria-pressed", "false");
  return { open, close, refresh, get active() { return !slider.hidden; } };
}

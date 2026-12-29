import { el } from "../ui/dom.js";
import { field, ghostBtn, group, hint, slider } from "./controls.js";
import { drawFrame, frameSize } from "./animation-task.js";

/** 点播放才计时。逐帧直接更新当前画布，避免把播放过程写入历史、存档或底部选图。 */
export function framePreview(ws, source, opts, valid) {
  let items = [];
  let index = 0;
  let timer = null;
  let started = 0;
  let size = null;
  const play = ghostBtn("播放预览", toggle);
  const caption = hint("");
  const step = slider({
    min: 1, max: 1, value: 1,
    format: v => items.length ? v + " / " + items.length : "—",
    onInput(value) { stop(); show(value - 1); },
  });
  const previous = ghostBtn("上一帧", () => { stop(); show((index + items.length - 1) % items.length); });
  const next = ghostBtn("下一帧", () => { stop(); show((index + 1) % items.length); });
  const node = group("预览", field("当前帧", step.input, step.out),
    el("div.btn-row", {}, previous, play, next), caption,
    hint("预览显示编码前的画面，颜色和透明度以导出文件为准。"));

  function draw() {
    const c = ws.canvas;
    if (!items.length) {
      c.width = c.height = 0;
      return;
    }
    const { width, height } = size;
    const k = Math.min(1, Math.max(80, ws.stage.clientWidth - 40) / width,
      Math.max(80, ws.stage.clientHeight - 40) / height);
    if (c.width !== width) c.width = width;
    if (c.height !== height) c.height = height;
    c.style.width = Math.max(1, Math.round(width * k)) + "px";
    c.style.height = Math.max(1, Math.round(height * k)) + "px";
    c.classList.add("preview-grid");
    paint();
    ws.preview = { width, height, out: size, scale: k };
  }
  function paint() {
    const item = items[index];
    const { width, height } = size;
    drawFrame(ws.canvas.getContext("2d"), item, width, height, source.paint(index).drawImage);
    step.set(index + 1);
    caption.textContent = item.doc.file.name;
  }
  function show(i) {
    if (!items[i]) return;
    index = i;
    paint();
  }
  function stop() {
    clearTimeout(timer);
    timer = null;
    play.textContent = "播放预览";
  }
  function tick() {
    const n = Math.floor((performance.now() - started) / opts.delay);
    if (opts.plays && n >= opts.plays * items.length) {
      stop();
      show(items.length - 1);
      return;
    }
    const current = n % items.length;
    if (current !== index) show(current);
    // 遇到慢帧时按实际经过时间追上进度，不用补画所有过期帧。
    timer = setTimeout(tick, Math.max(8, started + (n + 1) * opts.delay - performance.now()));
  }
  function toggle() {
    if (timer !== null) { stop(); return; }
    if (items.length < 2 || !valid()) return;
    if (index === items.length - 1) show(0);
    play.textContent = "暂停预览";
    started = performance.now() - index * opts.delay;
    tick();
  }
  function sync(list, selected = 0) {
    stop();
    items = list;
    index = Math.max(0, Math.min(selected, items.length - 1));
    size = frameSize(items, opts.maxEdge);
    step.input.max = String(Math.max(1, items.length));
    previous.disabled = next.disabled = play.disabled = step.input.disabled = items.length < 2;
    step.set(index + 1);
    caption.textContent = "";
    ws.drawCustom = draw;
    ws.render();
  }
  const visibility = () => { if (document.hidden) stop(); };
  document.addEventListener("visibilitychange", visibility);
  return {
    node, sync, stop, get index() { return index; },
    dispose() {
      stop();
      document.removeEventListener("visibilitychange", visibility);
      ws.drawCustom = null;
      ws.render();
    },
  };
}

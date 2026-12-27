// 专色工艺：只把画面里某一段换成专色墨 —— 金、银、荧光、局部上光，其余原样不动。
//
// 跟「烫金」面板的分工（这是它存在的理由）：
//   烫金（foil）把**整张图**压成金属，是「这张图就是金箔」；
//   这里是「这张图上的**某一块**是金箔」，其余还是照片。
//   做 logo 烫金、标题烫银、局部 UV 上光，用的都是这一项。
//
// 跟「分色预览」的分工：
//   分色预览算每块版上的浓度，是给印前查版用的；
//   这里算成品长什么样，是给客户看的工艺效果图。

import {
  DEFAULT,
  RANGES,
  SPOTS,
  coverage,
  describe,
  isIdentity,
  normalize,
  spotFinish,
  spotOf,
  weightMap,
} from "../../core/spotfinish.js";
import { currentCanvas, download } from "../workspace.js";
import { ctx2d, encodeCanvas } from "../../core/encode.js";
import { formatBytes } from "../../core/format.js";
import { chips, field, group, ghostBtn, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";

const CHIP_SPOT = SPOTS.map((s) => [s.key, s.label]);
const CHIP_RANGE = RANGES.map((r) => [r.key, r.label]);
const PREVIEW_EDGE = 1200;

export function spotFinishPanel(ws) {
  return {
    title: "专色工艺",
    desc: "只把画面里某一段换成专色墨 —— 金、银、荧光、局部上光，其余原样不动。跟「烫金」差在这：烫金是整幅，这个是局部。",
    build() {
      const opts = { ...DEFAULT };
      const stats = el("div.stats");
      const descEl = el("div.hint");

      const spotBox = chips(CHIP_SPOT, opts.spot, (k) => {
        opts.spot = k;
        syncFields();
        draw();
      });
      const rangeBox = chips(CHIP_RANGE, opts.range, (k) => {
        opts.range = k;
        syncFields();
        draw();
      });

      const amount = slider({
        min: 0, max: 100, value: opts.amount,
        format: (v) => (v ? `${v}%` : "关"),
        onInput: (v) => { opts.amount = v; draw(); },
      });
      const lumFrom = slider({
        min: 0, max: 100, value: opts.lumFrom,
        format: (v) => `${v}`,
        onInput: (v) => { opts.lumFrom = v; draw(); },
      });
      const lumTo = slider({
        min: 0, max: 100, value: opts.lumTo,
        format: (v) => `${v}`,
        onInput: (v) => { opts.lumTo = v; draw(); },
      });
      const hueFrom = slider({
        min: 0, max: 360, value: opts.hueFrom,
        format: (v) => `${v}°`,
        onInput: (v) => { opts.hueFrom = v; draw(); },
      });
      const hueTo = slider({
        min: 0, max: 360, value: opts.hueTo,
        format: (v) => `${v}°`,
        onInput: (v) => { opts.hueTo = v; draw(); },
      });
      const satMin = slider({
        min: 0, max: 100, value: opts.satMin,
        format: (v) => (v ? `${v}%` : "不限"),
        onInput: (v) => { opts.satMin = v; draw(); },
      });
      const smooth = slider({
        min: 0, max: 40, value: opts.smooth,
        format: (v) => (v ? `羽化 ${v}` : "硬边"),
        onInput: (v) => { opts.smooth = v; draw(); },
      });
      const ink = slider({
        min: 0, max: 100, value: opts.ink,
        format: (v) => `${v}%`,
        onInput: (v) => { opts.ink = v; draw(); },
      });
      const gloss = slider({
        min: 0, max: 100, value: opts.gloss,
        format: (v) => (v ? `${v}%` : "无光泽"),
        onInput: (v) => { opts.gloss = v; draw(); },
      });
      const grain = slider({
        min: 0, max: 100, value: opts.grain,
        format: (v) => (v ? `${v}%` : "无颗粒"),
        onInput: (v) => { opts.grain = v; draw(); },
      });
      const angle = slider({
        min: 0, max: 360, value: opts.angle,
        format: (v) => `${v}°`,
        onInput: (v) => { opts.angle = v; draw(); },
      });

      const lumFromField = field("亮从这起", lumFrom.input, lumFrom.out);
      const lumToField = field("亮到这止", lumTo.input, lumTo.out);
      const hueFromField = field("色相从", hueFrom.input, hueFrom.out);
      const hueToField = field("色相到", hueTo.input, hueTo.out);
      const satField = field("最少饱和度", satMin.input, satMin.out);
      const glossField = field("金属光泽", gloss.input, gloss.out);
      const grainField = field("表面颗粒", grain.input, grain.out);
      const angleField = field("反光方向", angle.input, angle.out);

      /** 只在用得到的参数上显示对应的滑杆 —— 五个滑杆全摆出来太吵。 */
      function syncFields() {
        const useLum = opts.range === "lum" || opts.range === "both";
        const useHue = opts.range === "hue" || opts.range === "both";
        lumFromField.hidden = !useLum;
        lumToField.hidden = !useLum;
        hueFromField.hidden = !useHue;
        hueToField.hidden = !useHue;
        satField.hidden = !useHue;
        const metal = spotOf(opts.spot).metal;
        glossField.hidden = !metal;
        grainField.hidden = !metal;
        angleField.hidden = !metal;
      }

      const presetBtn = primaryBtn("常用：深色烫金", () => {
        Object.assign(opts, { ...DEFAULT, amount: 100, spot: "gold", range: "lum", lumFrom: 0, lumTo: 30 });
        syncAll();
        draw();
      });

      /** 把 opts 的变化同步回所有控件（预设按钮用了）。 */
      function syncAll() {
        amount.set(opts.amount);
        lumFrom.set(opts.lumFrom);
        lumTo.set(opts.lumTo);
        hueFrom.set(opts.hueFrom);
        hueTo.set(opts.hueTo);
        satMin.set(opts.satMin);
        ink.set(opts.ink);
        gloss.set(opts.gloss);
        grain.set(opts.grain);
        angle.set(opts.angle);
        spotBox.set?.(opts.spot);
        rangeBox.set?.(opts.range);
        syncFields();
      }

      const exportBtn = ghostBtn("导出效果图 PNG", async () => {
        if (!ws.doc) { ws.toast("先选一张图片"); return; }
        if (isIdentity(opts)) { ws.toast("强度还是 0，先把「上墨强度」拉起来"); return; }
        ws.status.show("正在出工艺效果图…");
        try {
          const canvas = currentCanvas(ws);
          const img = ctx2d(canvas).getImageData(0, 0, canvas.width, canvas.height);
          const r = spotFinish(img.data, canvas.width, canvas.height, opts);
          const c2 = document.createElement("canvas");
          c2.width = canvas.width;
          c2.height = canvas.height;
          c2.getContext("2d").putImageData(new ImageData(r.data, canvas.width, canvas.height), 0, 0);
          const blob = await encodeCanvas(c2, { format: "png" });
          const base = (ws.doc.file?.name ?? "image").replace(/\.[^.]+$/, "");
          download(blob, `${base}-spot.png`);
          ws.status.done(`已导出 ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.status.error(String(err.message || err));
        }
      });

      function draw() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          descEl.textContent = "";
          ws.drawCustom = null;
          ws.render();
          return;
        }
        const canvas0 = currentCanvas(ws, PREVIEW_EDGE);
        const src = ctx2d(canvas0).getImageData(0, 0, canvas0.width, canvas0.height);
        // 权重只算一次 —— 拖滑杆时它要跟着变，但预览每一帧不该重算两遍
        const w = weightMap(src.data, src.width, src.height, opts);
        const cover = coverage(w);
        const spot = spotOf(opts.spot);

        stats.replaceChildren(
          statRow("像素", `${src.width} × ${src.height}`),
          statRow("选中范围", `${(cover * 100).toFixed(1)}%`),
          statRow("专色", spot.label),
          statRow("强度", opts.amount ? `${opts.amount}%` : "关"),
          statRow("上墨", `${opts.ink}%`),
        );
        descEl.textContent = describe(opts);
        if (cover <= 0 && opts.amount > 0) {
          descEl.textContent = `${describe(opts)} —— 但这一块一个像素都没选中，调一下范围`;
        }

        ws.drawCustom = () => {
          const out = spotFinish(src.data, src.width, src.height, opts).data;
          const boxW = Math.max(80, ws.stage.clientWidth - 40);
          const boxH = Math.max(80, ws.stage.clientHeight - 40);
          const k = Math.min(1, boxW / src.width, boxH / src.height);
          const c = ws.canvas;
          c.width = Math.max(1, Math.round(src.width * k));
          c.height = Math.max(1, Math.round(src.height * k));
          c.style.width = `${c.width}px`;
          c.style.height = `${c.height}px`;
          const ctx = c.getContext("2d");
          ctx.clearRect(0, 0, c.width, c.height);
          const tmp = document.createElement("canvas");
          tmp.width = src.width;
          tmp.height = src.height;
          tmp.getContext("2d").putImageData(new ImageData(out, src.width, src.height), 0, 0);
          ctx.drawImage(tmp, 0, 0, c.width, c.height);
          ws.preview = { width: c.width, height: c.height, out: { width: src.width, height: src.height }, scale: k };
        };
        ws.render();
      }

      const refresh = () => draw();
      const offSelect = ws.on("select", refresh);
      const offLoad = ws.on("load", refresh);
      const offDocs = ws.on("docs", refresh);
      syncFields();
      draw();

      return {
        nodes: [
          group("上什么", spotBox, field("强度", amount.input, amount.out), presetBtn,
            hint("强度是 0 的时候整张图保持原样 —— 这个工具默认不动像素。")),
          group("选哪一块", rangeBox, lumFromField, lumToField, hueFromField, hueToField, satField,
            hint("按颜色选的时候要注意饱和度下限：灰色没有色相，不限的话整片灰都会被当成红色。")),
          group("怎么上", field("上墨浓度", ink.input, ink.out), glossField, grainField, angleField),
          group("边缘", field("羽化", smooth.input, smooth.out),
            hint("硬边会让专色看起来像贴上去的贴纸，留一点羽化更像真的印在纸上。")),
          group("结果", stats, descEl),
          group("导出", exportBtn),
        ],
        dispose() {
          offSelect();
          offLoad();
          offDocs();
          ws.drawCustom = null;
        },
      };
    },
  };
}

export { DEFAULT, RANGES, SPOTS, isIdentity, normalize, spotOf };

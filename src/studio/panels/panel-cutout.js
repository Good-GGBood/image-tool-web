// 抠图：点一下要抠掉的背景，按容差往外长，抠完的透明图直接进后续所有工具。
//
// 做法是"换掉 doc.source"：把选区烘焙成一张带 alpha 的源画布，
// 之后预览、导出、批量、拼接全都不用改——它们读的都是 doc.source。
// 点的位置记在 doc.cut 上，换面板回来还认得出，容差也能接着调。

import { el, debounce } from "../../ui/dom.js";
import { formatPct } from "../../core/format.js";
import { makeCanvas, ctx2d } from "../../core/encode.js";
import { releaseSource } from "../../core/decode.js";
import { outputToSource } from "../../core/transform.js";
import {
  DEFAULT, growMask, maskAlpha, applyMaskAlpha, maskRatio,
} from "../../core/cutout.js";
import {
  field, group, slider, primaryBtn, ghostBtn, statRow, hint,
} from "../controls.js";

const NOTE = "在图上点一下要抠掉的地方。点错或多抠了，按「清空选区」重来。";

/** 原图固化到一张画布上。容差反复重算都对着它，不会把上一次的抠图结果叠上去 */
function base(doc) {
  if (!doc.cutBase) {
    const c = makeCanvas(doc.width, doc.height);
    ctx2d(c).drawImage(doc.source, 0, 0);
    doc.cutBase = c;
    // 解码出来的原图（ImageBitmap）留着只是白白占显存，画布已经接住像素了
    releaseSource(doc.source);
    doc.source = c;
  }
  return doc.cutBase;
}

/** 把蒙版烘焙进 doc.source。返回是否真的抠出了东西。 */
function bake(doc, mask, feather) {
  const src = base(doc);
  if (!mask || !maskRatio(mask)) {
    doc.source = src;
    return false;
  }

  if (!doc.cutCanvas) doc.cutCanvas = makeCanvas(doc.width, doc.height);
  const c = doc.cutCanvas;
  if (c.width !== doc.width) c.width = doc.width;
  if (c.height !== doc.height) c.height = doc.height;

  const ctx = ctx2d(c);
  ctx.clearRect(0, 0, doc.width, doc.height);
  ctx.drawImage(src, 0, 0);
  const img = ctx.getImageData(0, 0, doc.width, doc.height);
  applyMaskAlpha(img.data, maskAlpha(mask, doc.width, doc.height, { feather }));
  ctx.putImageData(img, 0, 0);
  doc.source = c;
  return true;
}

export function cutoutPanel(ws) {
  return {
    title: "抠图",
    desc: "点掉不要的背景，留下主体。抠完是透明的 PNG，后面的工具都认它。",
    build() {
      const stats = el("div.stats");
      let mask = null;
      let busy = false;

      // 选的哪儿、多松、边多软，都记在图上：换面板回来还能接着调
      const cut = (d) => (d.cut ??= {
        seeds: [], tolerance: DEFAULT.tolerance, feather: DEFAULT.feather,
      });

      /** 抠图要读像素，得自己拿 willReadFrequently 的上下文 */
      function readback(doc) {
        const c = makeCanvas(doc.width, doc.height);
        const ctx = c.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(base(doc), 0, 0);
        return ctx.getImageData(0, 0, doc.width, doc.height);
      }

      const rebuild = debounce(() => {
        const d = ws.doc;
        if (!d) return;
        const on = bake(d, mask, cut(d).feather);
        ws.render();
        paint(on);
      }, 60);

      function paint(on = Boolean(mask && maskRatio(mask))) {
        const d = ws.doc;
        if (!d) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          exportBtn.disabled = true;
          clearBtn.disabled = true;
          return;
        }
        const ratio = mask ? maskRatio(mask) : 0;
        stats.replaceChildren(
          statRow("选中", ratio ? formatPct(ratio) : "还没选"),
          statRow("点击", `${cut(d).seeds.length} 处`),
          statRow("羽化", cut(d).feather ? `${cut(d).feather}px` : "硬边"),
          statRow("结果", on ? "透明已生效" : "原图"),
        );
        exportBtn.disabled = busy || !ratio;
        clearBtn.disabled = !cut(d).seeds.length;
      }

      async function reselect(seed = null) {
        const d = ws.doc;
        if (!d || busy) return;
        const st = cut(d);
        if (seed) st.seeds.push(seed);
        busy = true;
        paint();
        try {
          const img = readback(d);
          const res = await growMask(img.data, d.width, d.height, st.seeds, {
            tolerance: st.tolerance,
          });
          mask = res.mask;
          if (!res.added) ws.toast("这一处和已选的颜色一样，没有新增");
        } catch (err) {
          ws.toast(`选不出来：${err.message || err}`, { type: "error" });
          mask = null;
        } finally {
          busy = false;
        }
        rebuild();
      }

      function onPointer(e) {
        const d = ws.doc;
        if (!d || busy || !ws.preview.width) return;
        const rect = ws.canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        // 画布上的一点 → 预览像素 → 输出像素 → 源图像素
        const px = (e.clientX - rect.left) * (ws.preview.width / rect.width);
        const py = (e.clientY - rect.top) * (ws.preview.height / rect.height);
        const k = ws.preview.out.width / Math.max(1, ws.preview.width);
        const at = outputToSource(px * k, py * k, ws.state, ws.preview.out);
        reselect({ x: at.x, y: at.y });
      }

      const tolSlider = slider({
        min: 0, max: 120, value: DEFAULT.tolerance,
        format: (v) => (v === 0 ? "只认同色" : `±${v}`),
        onInput: (v) => {
          const d = ws.doc;
          if (!d) return;
          cut(d).tolerance = v;
          if (cut(d).seeds.length) reselect();
          else paint();
        },
      });
      const featherSlider = slider({
        min: 0, max: 8, value: DEFAULT.feather,
        format: (v) => (v ? `${v}px` : "不羽化"),
        onInput: (v) => {
          const d = ws.doc;
          if (!d) return;
          cut(d).feather = v;
          rebuild();
        },
      });

      const clearBtn = ghostBtn("清空选区", () => {
        const d = ws.doc;
        if (!d) return;
        cut(d).seeds = [];
        mask = null;
        rebuild();
      });
      const exportBtn = primaryBtn("抠图并下载 PNG", () => ws.export({
        format: "png", quality: 1, suffix: "cutout",
      }));

      /** 换图或切回来：把这张图上次抠的还原出来 */
      async function sync() {
        const d = ws.doc;
        mask = null;
        if (!d) { paint(false); return; }
        const st = cut(d);
        tolSlider.set(st.tolerance);
        featherSlider.set(st.feather);
        // 没点过就别动它：固化原图要占一份全尺寸画布，用不上就白占
        if (!st.seeds.length) {
          if (d.cutBase) d.source = d.cutBase;
          paint(false);
          return;
        }
        busy = true;
        paint();
        try {
          const img = readback(d);
          const res = await growMask(img.data, d.width, d.height, st.seeds, {
            tolerance: st.tolerance,
          });
          mask = res.mask;
        } catch {
          mask = null;
        } finally {
          busy = false;
        }
        rebuild();
      }

      const offLoad = ws.on("load", sync);
      const offSelect = ws.on("select", sync);
      ws.canvas.addEventListener("pointerdown", onPointer);
      ws.canvas.style.cursor = "crosshair";

      sync();

      return {
        nodes: [
          group("选区", hint(NOTE), stats),
          group("颜色",
            field("容差", tolSlider.input, tolSlider.out),
            hint("调大能吃掉渐变和噪点，调小只认同一种颜色。改完按刚才点的位置重算。")),
          group("边缘",
            field("羽化", featherSlider.input, featherSlider.out),
            hint("羽化让边不发毛刺，代价是边缘半透明。")),
          group("带走", clearBtn, exportBtn,
            hint("导出是透明 PNG。要 JPG 就在「格式转换」里转，它会自动铺白底。")),
        ],
        dispose() {
          offLoad();
          offSelect();
          ws.canvas.removeEventListener("pointerdown", onPointer);
          ws.canvas.style.cursor = "";
        },
      };
    },
  };
}

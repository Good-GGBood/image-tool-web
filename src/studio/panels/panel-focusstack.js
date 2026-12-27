// 景深合成：同一机位拍了一串不同对焦位置的图，每处挑最实的那帧，拼成一张全清晰的。
//
// 为什么不在像素管线里：它要另外几张图的像素，而管线只认当前画布。跟「多帧合成」一样，
// 面板自己完成「取画布 → 合成 → 编码 → 下载」，工作区状态和撤销栈都不掺和。
//
// 小窗里画的是真结果（缩到 236 宽真算一遍）：这个操作的差别全在「哪块地方实」，示意图看不出。

import { el } from "../../ui/dom.js";
import { baseName, formatBytes, stripExt } from "../../core/format.js";
import { makeCanvas, ctx2d, encodeCanvas } from "../../core/encode.js";
import { decodeImage, releaseSource } from "../../core/decode.js";
import { DEFAULT, focusStack } from "../../core/focusstack.js";
import { currentCanvas, download } from "../workspace.js";
import { field, group, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const FORMATS = ["jpeg", "png", "webp"];
const PREVIEW_W = 236;
const PREVIEW_H = 140;
const MAX_BYTES = 30 * 1024 * 1024;
const MAX_FRAMES = 12;

/** 按 cover 铺满：串拍的图比例一般一样，但换过镜头就不一样了。 */
function drawCover(ctx, src, sw, sh, w, h) {
  const k = Math.max(w / sw, h / sh);
  const dw = sw * k;
  const dh = sh * k;
  ctx.drawImage(src, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

function pixelsOf(src, sw, sh, w, h) {
  const ctx = ctx2d(makeCanvas(w, h));
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, w, h);
  drawCover(ctx, src, sw, sh, w, h);
  return { data: ctx.getImageData(0, 0, w, h).data, width: w, height: h };
}

export function focusStackPanel(ws) {
  const state = { sharpness: DEFAULT.sharpness, smooth: DEFAULT.smooth, strength: DEFAULT.strength };
  let extras = []; // { source, width, height, name, owns }
  let fmt = "jpeg";
  let quality = 92;

  const pick = el("input", { type: "file", accept: "image/*", multiple: true, hidden: true });
  const pickBtn = ghostBtn("加几张图", () => pick.click());
  const list = el("div", { class: "hint", text: "只加上当前这一张的时候，合成等于不做。" });
  const preview = el("canvas", { class: "mf-pic", width: PREVIEW_W, height: PREVIEW_H });
  const stats = el("div", { class: "stats" });

  const sharpSlider = slider({
    min: 0, max: 100, step: 1, value: state.sharpness,
    format: (v) => (v < 34 ? `${v}% 柔和混合` : v > 66 ? `${v}% 近乎硬挑` : `${v}%`),
    onInput: (v) => {
      state.sharpness = v;
      paint();
    },
  });
  const smoothSlider = slider({
    min: 0, max: 100, step: 1, value: state.smooth,
    format: (v) => `${v}%`,
    onInput: (v) => {
      state.smooth = v;
      paint();
    },
  });
  const strengthSlider = slider({
    min: 0, max: 100, step: 1, value: state.strength,
    format: (v) => `${v}%`,
    onInput: (v) => {
      state.strength = v;
      paint();
    },
  });

  let qualityField = null;
  const fmtSeg = formatSeg(FORMATS, fmt, (v) => {
    fmt = v;
    if (qualityField) qualityField.hidden = v === "png";
    sync();
  });
  const qualitySlider = slider({
    min: 40, max: 95, step: 1, value: quality,
    format: (v) => String(v),
    onInput: (v) => {
      quality = v;
    },
  });
  qualityField = field("质量", qualitySlider.input, qualitySlider.out);

  const saveBtn = primaryBtn("合成并导出", () => save());

  /** 当前图 + 加进来的，按输出尺寸铺好。 */
  function framesAt(w, h) {
    const out = [];
    if (ws.doc) out.push(pixelsOf(ws.doc.source, ws.doc.width, ws.doc.height, w, h));
    for (const f of extras) out.push(pixelsOf(f.source, f.width, f.height, w, h));
    return out;
  }

  function paint() {
    const ctx = ctx2d(preview);
    const w = PREVIEW_W;
    const h = PREVIEW_H;
    ctx.fillStyle = "#0e1218";
    ctx.fillRect(0, 0, w, h);
    if (!ws.doc) {
      ctx.fillStyle = "#7a8496";
      ctx.font = "12px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("先选一张图片", w / 2, h / 2);
      sync();
      return;
    }
    const frames = framesAt(w, h);
    const res = focusStack(frames, state);
    if (res) ctx.putImageData(new ImageData(res.data, w, h), 0, 0);
    sync();
  }

  function sync() {
    const total = (ws.doc ? 1 : 0) + extras.length;
    stats.replaceChildren(
      statRow("帧数", `${total} 张`),
      statRow("挑选", state.sharpness > 66 ? "近乎硬挑" : state.sharpness < 34 ? "柔和混合" : "平衡"),
      statRow("过渡", `${state.smooth}%`),
      statRow("强度", `${state.strength}%`),
      statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "—"),
    );
    saveBtn.disabled = !ws.doc || total < 2;
    list.textContent = extras.length
      ? `再加了 ${extras.length} 张：${extras.map((f) => f.name).join("、")}`
      : "只加上当前这一张的时候，合成等于不做。";
  }

  function dropExtras() {
    for (const f of extras) if (f.owns) releaseSource(f.source);
    extras = [];
  }

  pick.onchange = async () => {
    const files = [...(pick.files ?? [])];
    pick.value = "";
    if (!files.length) return;
    ws.status.show("正在读这几帧…");
    let added = 0;
    for (const file of files) {
      if (extras.length + 1 >= MAX_FRAMES) {
        ws.status.error(`最多 ${MAX_FRAMES} 帧，多的先别加`);
        break;
      }
      if (file.size > MAX_BYTES) continue;
      try {
        const img = await decodeImage(file);
        extras.push({ source: img.source, width: img.width, height: img.height, name: file.name, owns: true });
        added++;
      } catch {
        // 读不了就跳过，别因为这文件把整批废掉
      }
    }
    ws.status.done(added ? `已加入 ${added} 帧` : "这几张都读不了");
    paint();
  };

  async function save() {
    if (!ws.doc || extras.length < 1) return;
    saveBtn.disabled = true;
    const label = saveBtn.textContent;
    saveBtn.textContent = "正在合成…";
    ws.status.show("正在合成…");
    try {
      const canvas = currentCanvas(ws);
      const w = canvas.width;
      const h = canvas.height;
      const res = focusStack(framesAt(w, h), state);
      // 强度是 0 时 focusStack 返回第一帧，这里先挡掉，别白编一张图
      if (!res || !(state.strength > 0.5)) {
        ws.status.error("强度是 0，合成等于不做");
        return;
      }
      ctx2d(canvas).putImageData(new ImageData(res.data, w, h), 0, 0);
      const blob = await encodeCanvas(canvas, { format: fmt, quality: quality / 100 });
      const ext = fmt === "jpeg" ? "jpg" : fmt;
      const stem = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
      download(blob, `${stem}-stack.${ext}`);
      ws.status.done(`已合成 ${formatBytes(blob.size)} · ${extras.length + 1} 帧`);
    } catch (err) {
      ws.status.error(`合成失败：${err?.message ?? err}`);
    } finally {
      saveBtn.textContent = label;
      sync();
    }
  }

  const onImage = () => paint();

  return {
    title: "景深合成",
    desc: "微距或静物常要拍一串不同对焦位置的图：这里按局部清晰度逐块挑，拼出一张全清晰的。挑选太硬会有虫咬边，所以给了过渡。",
    build() {
      paint();
      const offs = [ws.on("load", onImage), ws.on("select", onImage)];
      return {
        nodes: [
          group(
            "补几帧",
            list,
            pickBtn,
            pick,
            hint("当前这张算第一帧，再加进对焦更近或更远的几张。机位不能动 —— 这里不做配准，错开了会糊。"),
          ),
          group(
            "怎么挑",
            field("挑选", sharpSlider.input, sharpSlider.out),
            hint("挑选越高越接近「每块地方直接取最实的那帧」，接缝会硬；越低越像几张等权平均。"),
            field("过渡", smoothSlider.input, smoothSlider.out),
            hint("清晰度先糊开再比：一处实就是一片都实，糊得太少挑选会碎成一片虫咬边。"),
            field("强度", strengthSlider.input, strengthSlider.out),
          ),
          group("输出", fmtSeg, qualityField),
          group("结果", preview, stats),
          group(
            "带走",
            saveBtn,
            ghostBtn("清空补的帧", () => {
              dropExtras();
              paint();
            }),
            hint("导出按当前画布的全分辨率算，帧数越多越慢。小窗只是缩图预览。"),
          ),
        ],
        dispose() {
          offs.forEach((off) => off());
          dropExtras();
        },
      };
    },
  };
}

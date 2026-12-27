// 取色：从当前图抠出主色板。
// 为什么要它：做封面、做水印、做拼接背景时，人总想知道"这张图的主色是什么"，
// 现在的做法是截屏丢进别的网站 —— 那正好违背这个工作台的前提。
//
// 取色只看当前裁剪/旋转后的结果（跟预览一致），但缩到 360px 内再统计，
// 120MP 的图也只是一次小 drawImage，不会卡。

import { el } from "../../ui/dom.js";
import { makeCanvas, ctx2d, encodeCanvas } from "../../core/encode.js";
import { extractPalette, luma } from "../../core/palette.js";
import { download, currentCanvas } from "../workspace.js";
import { group, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const SAMPLE_EDGE = 360;
const COUNTS = [[4, "4 色"], [6, "6 色"], [8, "8 色"], [12, "12 色"]];

/** 当前图缩到 ≤360px 后的像素（含裁剪、旋转、打码、调色、水印，与导出同一套顺序） */
function samplePixels(ws) {
  const canvas = currentCanvas(ws, SAMPLE_EDGE);
  return ctx2d(canvas).getImageData(0, 0, canvas.width, canvas.height).data;
}

/** 色板条：等宽竖条 + 底部 hex 标签，长边不超过 1600 */
function paletteCanvas(colors) {
  const w = 176;
  const swatchH = 176;
  const labelH = 46;
  const width = w * colors.length;
  const height = swatchH + labelH;
  const canvas = makeCanvas(width, height);
  const ctx = ctx2d(canvas);

  colors.forEach((c, i) => {
    const x = i * w;
    ctx.fillStyle = c.hex;
    ctx.fillRect(x, 0, w, swatchH);
    ctx.fillStyle = "#11141b";
    ctx.fillRect(x, swatchH, w, labelH);

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    // 标签永远在深色条上，白字最稳
    ctx.fillStyle = "rgba(255,255,255,.92)";
    ctx.font = "600 22px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText(c.hex.toUpperCase(), x + w / 2, swatchH + labelH / 2);
    // 占比印在色块里，文字色跟着色块亮度走
    ctx.fillStyle = luma(c.hex) > 0.45 ? "rgba(0,0,0,.72)" : "rgba(255,255,255,.85)";
    ctx.font = "500 15px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText(`${Math.round(c.ratio * 100)}%`, x + w / 2, swatchH - 22);
  });

  return canvas;
}

export function palettePanel(ws) {
  return {
    title: "取色",
    desc: "这张图的主色是哪几个。点色块复制色值，也可以导出色板图。",
    build() {
      const opts = { count: 6 };
      const swatches = el("div.swatches");
      const stats = el("div.stats");
      const countBox = el("div.chips");

      let colors = [];

      function render() {
        if (!ws.doc) {
          swatches.replaceChildren();
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        let data;
        try {
          data = samplePixels(ws);
        } catch (err) {
          stats.replaceChildren(statRow("取色失败", String(err.message || err)));
          return;
        }
        colors = extractPalette(data, opts.count);
        swatches.replaceChildren(...colors.map((c) => {
          const sw = el("button.swatch", {
            type: "button",
            title: `点击复制 ${c.hex.toUpperCase()}`,
            style: { background: c.hex },
            "aria-label": `色值 ${c.hex}，占比 ${Math.round(c.ratio * 100)}%`,
          }, el("span", { text: c.hex.toUpperCase() }));
          // 浅色块配深字，深色块配白字，不然标签看不见
          if (luma(c.hex) > 0.45) sw.classList.add("is-light");
          sw.addEventListener("click", async () => {
            try {
              await navigator.clipboard.writeText(c.hex.toUpperCase());
              ws.status.done(`已复制 ${c.hex.toUpperCase()}`);
            } catch {
              ws.toast(`复制不了，色值是 ${c.hex.toUpperCase()}`, { type: "error" });
            }
          });
          return sw;
        }));
        stats.replaceChildren(
          statRow("颜色数", `${colors.length} 个`),
          statRow("主色", colors[0] ? colors[0].hex.toUpperCase() : "—"),
          statRow("主色占比", colors[0] ? `${Math.round(colors[0].ratio * 100)}%` : "—"),
        );
      }

      for (const [n, label] of COUNTS) {
        const b = el("button.chip", { type: "button", text: label, "aria-pressed": String(n === opts.count) });
        b.addEventListener("click", () => {
          opts.count = n;
          for (const node of countBox.children) node.setAttribute("aria-pressed", String(node === b));
          render();
        });
        countBox.append(b);
      }

      const copyAll = ghostBtn("复制全部色值", async () => {
        if (!colors.length) return;
        try {
          await navigator.clipboard.writeText(colors.map((c) => c.hex.toUpperCase()).join(", "));
          ws.status.done(`已复制 ${colors.length} 个色值`);
        } catch {
          ws.toast("复制不了，换个浏览器试试", { type: "error" });
        }
      });

      const saveBtn = primaryBtn("导出色板 PNG", async () => {
        if (!colors.length) return;
        const canvas = paletteCanvas(colors);
        const blob = await encodeCanvas(canvas, { format: "png" });
        const base = (ws.doc.file?.name || "image").replace(/\.[^.]+$/, "");
        download(blob, `${base}-palette.png`);
        ws.status.done(`已导出 ${colors.length} 色色板`);
      });

      // 不在 "preview" 上重算：拖一个滑杆会打出几十次全图统计
      const offLoad = ws.on("load", render);
      const offSelect = ws.on("select", render);
      render();

      return {
        nodes: [
          group("色板", swatches, countBox),
          group("统计", stats),
          group("带走", saveBtn, copyAll, hint("点任意色块复制单个色值。色板图是 4:1 的横条，直接能当配色卡用。")),
        ],
        dispose() {
          offLoad();
          offSelect();
        },
      };
    },
  };
}

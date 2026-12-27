// 出血与裁切标记：把图整理成一份能交印厂的文件。
// 预览走 drawCustom —— 输出比原图大一圈（出血 + 标记圈 + 色标带），走不了通用预览。

import { outputSize } from "../../core/transform.js";
import { BAR, DEFAULT, DPIS, MAX_BLEED, MAX_GAP, MAX_MARK, MIN_MARK, STANDARD, isIdentity, normalize, paintPrepress, prepressSize } from "../../core/prepress.js";
import { makeCanvas, encodeCanvas } from "../../core/encode.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { chips, field, group, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";
import { download, currentCanvas } from "../workspace.js";

/** 预览只用这么大的源图 —— 大图按原尺寸铺一遍要几百兆内存 */
const PREVIEW_EDGE = 1000;

/** 一英寸多少毫米 —— 面板要把像素折回「成品纸多大」给人看 */
const INCH_MM = 25.4;

const EXT = { png: "png", jpeg: "jpg", webp: "webp" };

export function prepressPanel(ws) {
  return {
    title: "出血与裁切标记",
    desc: "按毫米加出血，画出裁切线、规矩线和色标。印厂要的就是这份能对刀的文件。",
    build() {
      let pp = { ...ws.prepress };
      let fmt = "png";
      let quality = 0.92;

      const stats = el("div.stats");

      const bleed = slider({
        min: 0,
        max: MAX_BLEED,
        value: pp.bleed,
        format: (v) => (v === 0 ? "不出血" : `${v} mm`),
        onInput: (v) => {
          pp.bleed = v;
          apply();
        },
      });

      const markLen = slider({
        min: MIN_MARK,
        max: MAX_MARK,
        value: pp.markLen,
        format: (v) => `${v} mm`,
        onInput: (v) => {
          pp.markLen = v;
          apply();
        },
      });

      const markGap = slider({
        min: 0,
        max: MAX_GAP,
        value: pp.markGap,
        format: (v) => (v === 0 ? "贴着成品框" : `离框 ${v} mm`),
        onInput: (v) => {
          pp.markGap = v;
          apply();
        },
      });

      const qualitySlider = slider({
        min: 60,
        max: 95,
        value: Math.round(quality * 100),
        format: (v) => `${v}%`,
        onInput: (v) => {
          quality = v / 100;
        },
      });

      const dpiSeg = chips(DPIS, pp.dpi, (v) => {
        pp.dpi = v;
        apply();
      });

      const marksBox = chips(
        [
          [0, "不画"],
          [1, "裁切线"],
        ],
        pp.marks,
        (v) => {
          pp.marks = v;
          apply();
        },
      );

      const regBox = chips(
        [
          [0, "不画"],
          [1, "规矩线"],
        ],
        pp.reg,
        (v) => {
          pp.reg = v;
          apply();
        },
      );

      const barBox = chips(
        [
          [0, "不画"],
          [1, "色标"],
        ],
        pp.bar,
        (v) => {
          pp.bar = v;
          apply();
        },
      );

      const backInput = el("input.color-input", {
        type: "color",
        value: pp.back,
        oninput: () => {
          pp.back = backInput.value;
          apply();
        },
      });

      const inkInput = el("input.color-input", {
        type: "color",
        value: pp.ink,
        oninput: () => {
          pp.ink = inkInput.value;
          apply();
        },
      });

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);
      const fmtSeg = formatSeg(["png", "jpeg", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = fmt === "png";

      // 关掉标记线时，线长和缝都没意义 —— 直接藏起来，省得以为调了没反应
      const markLenField = field("线长", markLen.input, markLen.out);
      const markGapField = field("离框", markGap.input, markGap.out);

      function syncMarks() {
        const on = pp.marks || pp.reg || pp.bar;
        markLenField.hidden = !on;
        markGapField.hidden = !on;
      }

      function refresh() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          ws.render();
          return;
        }
        const src = outputSize(ws.state);
        const out = prepressSize(src.width, src.height, pp);
        const rows = [
          statRow("原尺寸", `${src.width} × ${src.height} 像素`),
          statRow("输出尺寸", `${out.width} × ${out.height} 像素`),
          statRow("出血", out.bleed > 0 ? `四周 ${out.bleed} 像素（${pp.bleed} mm）` : "没有"),
          statRow("留白", `左右 ${out.padX} · 上 ${out.padTop} · 下 ${out.padBottom}`),
          statRow(
            "画了什么",
            [
              pp.marks ? "裁切线" : "",
              pp.reg ? "规矩线" : "",
              pp.bar ? `色标 ${BAR.length} 块` : "",
            ]
              .filter(Boolean)
              .join(" · ") || "什么也没画",
          ),
          statRow(
            "成品纸",
            `${((src.width / pp.dpi) * INCH_MM).toFixed(1)} × ${((src.height / pp.dpi) * INCH_MM).toFixed(1)} mm`,
          ),
        ];
        stats.replaceChildren(...rows);
        ws.render();
      }

      function apply() {
        ws.prepress = { ...pp };
        syncMarks();
        refresh();
      }

      // 预览：源图缩到 1000px，几何量按缩放比一起缩，观感与导出一致。
      ws.drawCustom = () => {
        if (!ws.doc) return;
        const src = currentCanvas(ws, PREVIEW_EDGE);
        const out = prepressSize(src.width, src.height, pp);
        const boxW = Math.max(80, ws.stage.clientWidth - 40);
        const boxH = Math.max(80, ws.stage.clientHeight - 40);
        const k = Math.min(1, boxW / out.width, boxH / out.height);

        const c = ws.canvas;
        c.width = Math.max(1, Math.round(out.width * k));
        c.height = Math.max(1, Math.round(out.height * k));
        c.style.width = `${c.width}px`;
        c.style.height = `${c.height}px`;

        const ctx = c.getContext("2d");
        ctx.clearRect(0, 0, c.width, c.height);
        ctx.save();
        ctx.scale(k, k);
        paintPrepress(ctx, src, src.width, src.height, pp);
        ctx.restore();
        ws.preview = {
          width: c.width,
          height: c.height,
          out: { width: out.width, height: out.height },
          scale: k,
        };
      };

      // 这两个按钮要先把状态写回去再 pull —— 反过来的话 pull 会拿旧的 ws.prepress 把刚设的 pp 盖掉
      const stdBtn = ghostBtn("套印厂标配", () => {
        pp = { ...STANDARD, dpi: pp.dpi, back: pp.back, ink: pp.ink };
        apply();
        pull();
        refresh();
      });

      const resetBtn = ghostBtn("全部关掉", () => {
        pp = { ...DEFAULT, dpi: pp.dpi };
        apply();
        pull();
        refresh();
      });

      const saveBtn = primaryBtn("导出印前文件", async () => {
        if (!ws.doc) return;
        if (isIdentity(pp)) {
          ws.toast("什么都没开，导出来跟原图一样");
          return;
        }
        saveBtn.disabled = true;
        ws.status.show("正在排印前…");
        try {
          const src = currentCanvas(ws);
          const out = prepressSize(src.width, src.height, pp);
          const canvas = makeCanvas(out.width, out.height);
          paintPrepress(canvas.getContext("2d"), src, src.width, src.height, pp);
          const blob = await encodeCanvas(canvas, { format: fmt, quality });
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          download(blob, `${base}-print.${EXT[fmt]}`);
          ws.status.done(`已导出 ${out.width} × ${out.height} · ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.toast(`导出失败：${err.message}`, { type: "error" });
          ws.status.error("导出失败");
        } finally {
          saveBtn.disabled = false;
        }
      });

      // 撤销 / 换图 / 换素材都要重读状态：撤销后整个对象会换掉，不能继续拿旧的
      function pull() {
        pp = normalize(ws.prepress);
        bleed.set(pp.bleed);
        markLen.set(pp.markLen);
        markGap.set(pp.markGap);
        dpiSeg.set(pp.dpi);
        marksBox.set(pp.marks);
        regBox.set(pp.reg);
        barBox.set(pp.bar);
        backInput.value = pp.back;
        inkInput.value = pp.ink;
        syncMarks();
      }

      const onImage = () => {
        pull();
        refresh();
      };
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", onImage);

      syncMarks();
      refresh();

      return {
        nodes: [
          group("出血", field("四周多出", bleed.input, bleed.out), hint("裁刀总会有零点几毫米的偏差。画面多出来的这一圈就是给它垫的 — 拉出去的是边缘那一列的颜色，不是补白。")),
          group("标记", marksBox, regBox, barBox, markLenField, markGapField),
          group("纸与墨", field("底色", backInput), field("标记色", inkInput), dpiSeg, hint("DPI 决定「一毫米是多少像素」：同一份毫米数，300dpi 出来的文件比 150dpi 大一倍。")),
          group("输出", fmtSeg, qualityField),
          group("尺寸", stats),
          group("带走", stdBtn, resetBtn, saveBtn),
        ],
        dispose() {
          off1();
          off2();
          off3();
          ws.drawCustom = null;
          ws.render();
        },
      };
    },
  };
}

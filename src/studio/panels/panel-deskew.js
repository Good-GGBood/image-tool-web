// 拉直：把拍歪的图转回来。裁剪面板的旋转只有 90° 的整数倍，歪三五度救不了。
// 预览走 drawCustom —— 输出要么缩了、要么角上有留白，走不了通用预览。

import { outputSize } from "../../core/transform.js";
import { DEFAULT, MAX_ANGLE, clampAngle, deskewSize, drawDeskew } from "../../core/deskew.js";
import { makeCanvas, encodeCanvas } from "../../core/encode.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { field, group, seg, slider, formatSeg, primaryBtn, ghostBtn, hint, statRow } from "../controls.js";
import { download, currentCanvas } from "../workspace.js";

/** 预览只用这么大的源图 —— 长边再大就没必要了 */
const PREVIEW_EDGE = 1000;

const EXT = { png: "png", jpeg: "jpg", webp: "webp" };

export function deskewPanel(ws) {
  return {
    title: "拉直",
    desc: "把拍歪的图转回来。转动角度和裁剪一起控制 —— 裁掉空白角就得到一张干净的原比例图。",
    build() {
      const opts = { ...DEFAULT, format: "jpeg", quality: 0.92 };
      const stats = el("div.stats");

      const angle = slider({
        min: -MAX_ANGLE,
        max: MAX_ANGLE,
        step: 0.5,
        value: opts.angle,
        format: (v) => `${v}°`,
        onInput: (v) => {
          opts.angle = clampAngle(v);
          refresh();
        },
      });

      const cropSeg = seg(
        [
          [true, "裁掉空白角"],
          [false, "保留原尺寸"],
        ],
        opts.crop,
        (v) => {
          opts.crop = v;
          refresh();
        },
      );

      const fillInput = el("input.color-input", {
        type: "color",
        value: opts.fill,
        oninput: () => {
          opts.fill = fillInput.value;
          refresh();
        },
      });
      const fillField = field("空白处颜色", fillInput);

      const quality = slider({
        min: 60,
        max: 95,
        value: Math.round(opts.quality * 100),
        format: (v) => `${v}%`,
        onInput: (v) => {
          opts.quality = v / 100;
        },
      });
      const qualityField = field("质量", quality.input, quality.out);
      const fmtSeg = formatSeg(["jpeg", "png", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
        // PNG 有透明通道，"空白处颜色"就没意义了
        refresh();
      });
      qualityField.hidden = opts.format === "png";

      function refresh() {
        fillField.hidden = opts.crop || opts.format === "png";
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          ws.render();
          return;
        }
        const src = outputSize(ws.state);
        const out = deskewSize(src.width, src.height, opts.angle, opts.crop);
        const lost = 1 - (out.width * out.height) / (src.width * src.height);
        stats.replaceChildren(
          statRow("原尺寸", `${src.width} × ${src.height}`),
          statRow("输出尺寸", `${out.width} × ${out.height}`),
          statRow("转的角度", `${opts.angle}°`),
          statRow("裁掉的面积", opts.crop && Math.abs(opts.angle) > 0.001 ? `${(lost * 100).toFixed(1)}%` : "不裁"),
        );
        ws.render();
      }

      // 预览与导出用同一套参数，只是源图先缩到 PREVIEW_EDGE
      ws.drawCustom = () => {
        if (!ws.doc) return;
        const src = currentCanvas(ws, PREVIEW_EDGE);
        const out = deskewSize(src.width, src.height, opts.angle, opts.crop);
        const boxW = Math.max(80, ws.stage.clientWidth - 40);
        const boxH = Math.max(80, ws.stage.clientHeight - 40);
        const k = Math.min(1, boxW / out.width, boxH / out.height);

        const c = ws.canvas;
        c.width = Math.max(1, Math.round(out.width * k));
        c.height = Math.max(1, Math.round(out.height * k));
        c.style.width = `${c.width}px`;
        c.style.height = `${c.height}px`;

        const ctx = c.getContext("2d");
        drawDeskew(ctx, src, src.width, src.height, opts.angle, {
          width: c.width,
          height: c.height,
          // 不裁的时候角上会露底：PNG 留透明，其余铺用户选的颜色
          fill: opts.crop || opts.format === "png" ? null : opts.fill,
        });
        ws.preview = {
          width: c.width,
          height: c.height,
          out: { width: out.width, height: out.height },
          scale: k,
        };
      };

      const saveBtn = primaryBtn("拉直并下载", async () => {
        if (!ws.doc) return;
        saveBtn.disabled = true;
        ws.status.show("正在拉直…");
        try {
          const src = currentCanvas(ws);
          const out = deskewSize(src.width, src.height, opts.angle, opts.crop);
          const canvas = makeCanvas(out.width, out.height);
          drawDeskew(canvas.getContext("2d"), src, src.width, src.height, opts.angle, {
            width: out.width,
            height: out.height,
            fill: opts.crop || opts.format === "png" ? null : opts.fill,
          });
          const blob = await encodeCanvas(canvas, { format: opts.format, quality: opts.quality });
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          download(blob, `${base}-deskew.${EXT[opts.format]}`);
          ws.status.done(`已导出 ${out.width} × ${out.height} · ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.toast(`拉直失败：${err.message}`, { type: "error" });
          ws.status.error("拉直失败");
        } finally {
          saveBtn.disabled = false;
        }
      });

      const resetBtn = ghostBtn("回正", () => {
        opts.angle = 0;
        angle.input.value = "0";
        angle.out.textContent = "0°";
        refresh();
      });

      const onImage = () => refresh();
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);

      refresh();

      return {
        nodes: [
          group(
            "角度",
            field("旋转", angle.input, angle.out),
            hint(`正数顺时针。最多 ${MAX_ANGLE}° —— 再歪就该先去裁剪面板转 90°。`),
          ),
          group("留白", cropSeg, fillField),
          group("输出", fmtSeg, qualityField),
          group("尺寸", stats),
          group("带走", saveBtn, resetBtn, hint("角度是相对原图的绝对角度，不是累加：同一个角度点两次不会转两倍。")),
        ],
        dispose() {
          off1();
          off2();
          ws.drawCustom = null;
          ws.render();
        },
      };
    },
  };
}

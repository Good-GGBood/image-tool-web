// 透视校正：斜着拍的门窗、白板会变成梯形（近大远小）。裁剪只有 90° 整数倍旋转，
// 拉直只是绕中心转 —— 都改不了"四条边各自不等长"。这里让人把四个角拖到实际内容的角上，
// 做单应变换拉正。
//
// 主画布画的是**原图 + 四角手柄**：手柄必须落在原图上才有意义，画在结果图上是没法对齐的。
// 校正结果放在下面那个小窗里看，导出时才按全分辨率算一遍。

import { outputSize } from "../../core/transform.js";
import { DEFAULT, orderQuad, clampQuad, isIdentityQuad, quadSize, applyPerspective } from "../../core/perspective.js";
import { makeCanvas, encodeCanvas } from "../../core/encode.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { field, group, slider, formatSeg, primaryBtn, ghostBtn, hint, statRow } from "../controls.js";
import { download, currentCanvas } from "../workspace.js";

/** 主画布用的源图长边上限 */
const PREVIEW_EDGE = 1400;
/** 结果小窗的显示宽度 */
const RESULT_W = 280;
/** 抓角的命中半径（显示像素） */
const HIT = 22;
const EXT = { png: "png", jpeg: "jpg", webp: "webp" };
const UNIT = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

const fresh = () => UNIT.map((p) => ({ ...p }));

/** 归一化四角 → 源图像素四角（用 w-1 / h-1：四角正好落在首末像素中心，与 isIdentityQuad 的判据一致） */
function toPixels(quad, width, height) {
  return quad.map((p) => ({ x: p.x * (width - 1), y: p.y * (height - 1) }));
}

export function perspectivePanel(ws) {
  return {
    title: "透视校正",
    desc: "斜着拍的门窗、白板是梯形，裁剪和拉直都改不了。把四个角拖到实际的角上，得到一张正对的图。",
    build() {
      const opts = { ...DEFAULT, format: "jpeg", quality: 0.92, quad: fresh() };
      const stats = el("div.stats");
      const result = el("canvas.result-pic");
      let src = null; // 预览用源图（长边不超过 PREVIEW_EDGE）
      let drag = -1;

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
      });
      qualityField.hidden = opts.format === "png";

      /** 四角是否还是整图 —— 整图就没必要走单应 */
      function identity() {
        if (!src) return true;
        const px = clampQuad(toPixels(opts.quad, src.width, src.height), src.width, src.height);
        return isIdentityQuad(px, src.width, src.height);
      }

      /** 结果小窗：只在这里才真的跑一遍单应（拖手柄时跑不起） */
      function paintResult() {
        if (!src) {
          result.width = 0;
          result.height = 0;
          return;
        }
        const px = clampQuad(toPixels(opts.quad, src.width, src.height), src.width, src.height);
        const flat = isIdentityQuad(px, src.width, src.height);
        const size = flat ? { width: src.width, height: src.height } : quadSize(px);
        const k = Math.min(1, RESULT_W / size.width);
        result.width = Math.max(1, Math.round(size.width * k));
        result.height = Math.max(1, Math.round(size.height * k));
        result.style.width = `${result.width}px`;
        const ctx = result.getContext("2d");
        ctx.clearRect(0, 0, result.width, result.height);
        if (flat) {
          // 没动四角就照原样画：省一遍全图重采样，也省得用户以为"按一下就已经改过了"
          ctx.drawImage(src, 0, 0, result.width, result.height);
          return;
        }
        const img = src.getContext("2d").getImageData(0, 0, src.width, src.height);
        const data = applyPerspective(img.data, src.width, src.height, px, size.width, size.height);
        const tmp = makeCanvas(size.width, size.height);
        tmp.getContext("2d").putImageData(new ImageData(data, size.width, size.height), 0, 0);
        ctx.drawImage(tmp, 0, 0, result.width, result.height);
      }

      function refresh() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          paintResult();
          ws.render();
          return;
        }
        const out = outputSize(ws.state);
        const px = clampQuad(toPixels(opts.quad, out.width, out.height), out.width, out.height);
        // 四角没动就别报 799 × 599：单应四角落在首末像素中心，边长天然少 1
        const size = identity() ? { width: out.width, height: out.height } : quadSize(px);
        stats.replaceChildren(
          statRow("原尺寸", `${out.width} × ${out.height}`),
          statRow("校正后", `${size.width} × ${size.height}`),
          statRow("四角", identity() ? "还是整图" : "已拖动"),
          statRow("画面变化", identity() ? "—" : `少了 ${Math.round((1 - (size.width * size.height) / (out.width * out.height)) * 100)}%`),
        );
        ws.render();
        paintResult();
      }

      // 主画布：原图缩进舞台 + 四个角的手柄
      ws.drawCustom = () => {
        if (!ws.doc) return;
        src = currentCanvas(ws, PREVIEW_EDGE);
        const boxW = Math.max(80, ws.stage.clientWidth - 40);
        const boxH = Math.max(80, ws.stage.clientHeight - 40);
        const k = Math.min(1, boxW / src.width, boxH / src.height);
        const c = ws.canvas;
        c.width = Math.max(1, Math.round(src.width * k));
        c.height = Math.max(1, Math.round(src.height * k));
        c.style.width = `${c.width}px`;
        c.style.height = `${c.height}px`;

        const ctx = c.getContext("2d");
        ctx.drawImage(src, 0, 0, c.width, c.height);

        const pts = opts.quad.map((p) => ({ x: p.x * c.width, y: p.y * c.height }));
        // 四边形外压一层暗罩：拖小了以后一眼能看出哪块要扔掉
        if (!identity()) {
          ctx.save();
          ctx.fillStyle = "rgba(8, 11, 18, 0.55)";
          ctx.beginPath();
          ctx.rect(0, 0, c.width, c.height);
          ctx.moveTo(pts[0].x, pts[0].y);
          for (let i = 3; i >= 0; i -= 1) ctx.lineTo(pts[i].x, pts[i].y);
          ctx.closePath();
          ctx.fill("evenodd");
          ctx.restore();
        }
        ctx.save();
        ctx.strokeStyle = "rgba(91, 140, 255, 0.95)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < 4; i += 1) ctx.lineTo(pts[i].x, pts[i].y);
        ctx.closePath();
        ctx.stroke();
        for (const p of pts) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
          ctx.fillStyle = "#ffffff";
          ctx.strokeStyle = "rgba(91, 140, 255, 0.95)";
          ctx.lineWidth = 2.5;
          ctx.fill();
          ctx.stroke();
        }
        ctx.restore();

        ws.preview = { width: c.width, height: c.height, out: { width: src.width, height: src.height }, scale: k };
      };

      const normalize = (e) => {
        const r = ws.canvas.getBoundingClientRect();
        return {
          x: r.width ? Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) : 0,
          y: r.height ? Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) : 0,
          w: r.width,
          h: r.height,
        };
      };

      const onDown = (e) => {
        if (!ws.doc) return;
        const v = normalize(e);
        let best = -1;
        let dist = HIT;
        opts.quad.forEach((p, i) => {
          const d = Math.hypot((p.x - v.x) * v.w, (p.y - v.y) * v.h);
          if (d < dist) {
            dist = d;
            best = i;
          }
        });
        if (best < 0) return;
        drag = best;
        try {
          ws.canvas.setPointerCapture(e.pointerId);
        } catch {
          /* 合成事件没有真指针 */
        }
        e.preventDefault();
      };
      const onMove = (e) => {
        if (drag < 0) return;
        const v = normalize(e);
        opts.quad[drag] = { x: v.x, y: v.y };
        ws.drawCustom();
        e.preventDefault();
      };
      const onUp = (e) => {
        if (drag < 0) return;
        drag = -1;
        if (ws.canvas.hasPointerCapture(e.pointerId)) ws.canvas.releasePointerCapture(e.pointerId);
        // 拖的时候只保证能拖，松手才按"上两个 / 下两个"重新排序：
        // 拖过头时顺序会乱，乱着导出就会把图翻过来
        opts.quad = orderQuad(opts.quad) ?? fresh();
        refresh();
      };
      ws.canvas.addEventListener("pointerdown", onDown);
      ws.canvas.addEventListener("pointermove", onMove);
      ws.canvas.addEventListener("pointerup", onUp);
      ws.canvas.addEventListener("pointercancel", onUp);

      const saveBtn = primaryBtn("校正并下载", async () => {
        if (!ws.doc) return;
        saveBtn.disabled = true;
        ws.status.show("正在校正…");
        try {
          const full = currentCanvas(ws);
          const px = clampQuad(toPixels(opts.quad, full.width, full.height), full.width, full.height);
          const size = quadSize(px);
          let canvas = full;
          if (!isIdentityQuad(px, full.width, full.height)) {
            const img = full.getContext("2d").getImageData(0, 0, full.width, full.height);
            const data = applyPerspective(img.data, full.width, full.height, px, size.width, size.height);
            canvas = makeCanvas(size.width, size.height);
            canvas.getContext("2d").putImageData(new ImageData(data, size.width, size.height), 0, 0);
          }
          const blob = await encodeCanvas(canvas, { format: opts.format, quality: opts.quality });
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          download(blob, `${base}-perspective.${EXT[opts.format]}`);
          ws.status.done(`已导出 ${canvas.width} × ${canvas.height} · ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.toast(`透视校正失败：${err.message}`, { type: "error" });
          ws.status.error("透视校正失败");
        } finally {
          saveBtn.disabled = false;
        }
      });

      const resetBtn = ghostBtn("四角归位", () => {
        opts.quad = fresh();
        refresh();
      });

      const onImage = () => {
        // 换图就把四角清掉：上一张的坐标套到新图上没有意义
        opts.quad = fresh();
        src = null;
        refresh();
      };
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);

      refresh();

      return {
        nodes: [
          group(
            "四角",
            el("div", {},
              result,
              hint(`把四个圆点拖到实际内容的四个角上。图上压暗的部分会被裁掉，所以尽量别拖得比内容还小。`),
            ),
          ),
          group("结果", stats),
          group("输出", fmtSeg, qualityField),
          group("带走", saveBtn, resetBtn, hint("校正用的是单应变换：四条边各自拉直到矩形，近大远小一起修正。")),
        ],
        dispose() {
          off1();
          off2();
          ws.canvas.removeEventListener("pointerdown", onDown);
          ws.canvas.removeEventListener("pointermove", onMove);
          ws.canvas.removeEventListener("pointerup", onUp);
          ws.canvas.removeEventListener("pointercancel", onUp);
          ws.drawCustom = null;
          ws.render();
        },
      };
    },
  };
}

// 局部蒙版：把整幅效果限制在刷过的地方。
// 别的效果都是"整张图一起改"，这一页负责回答"只改这一块行不行"。
// 预览走 drawCustom：要在结果上叠一层半透明的遮罩指示，通用预览画不了这层。

import { outputSize } from "../../core/transform.js";
import { MAX_STROKES, MAX_RADIUS, MIN_RADIUS, clampStroke, isIdentity, maskCoverage, rasterizeMask } from "../../core/mask.js";
import { currentCanvas } from "../workspace.js";
import { el } from "../../ui/dom.js";
import { field, group, seg, slider, formatSeg, primaryBtn, ghostBtn, hint, statRow } from "../controls.js";

const PREVIEW_EDGE = 1200;
const OVERLAY = [91, 140, 255];

export function maskPanel(ws) {
  return {
    title: "局部蒙版",
    desc: "先在别的面板把效果调出来，再回到这里刷：刷过的地方才有效果，没刷的地方保持原样。换成橡皮能擦掉。",
    build() {
      // 不能 const：撤销会把 ws.mask 整个换成快照里的新对象，缓存住就一直在改旧对象
      let mask = ws.mask;
      // One drag yields many sampled segments. Never evict earlier work to make room.
      let warned = false;
      const canAppend = () => {
        if (mask.strokes.length < MAX_STROKES) return true;
        if (!warned) {
          warned = true;
          ws.toast("已达到笔段上限，已保留之前的编辑。请撤销部分操作，或导出后重新打开继续。", { ttl: 5000 });
        }
        return false;
      };
      let painting = null; // 正在拖的那一笔
      let cursor = null; // 笔刷指示圆的位置（画布坐标）
      let fmt = "jpeg";
      let quality = 0.92;
      let erase = false;

      const stats = el("div.stats");

      const sizeSlider = slider({
        min: 1,
        max: 50,
        step: 1,
        value: Math.round(mask.strokes[0]?.r * 100) || 8,
        format: (v) => `${v}%（按短边）`,
        onInput: (v) => {
          brush = v / 100;
          syncInfo();
          ws.render();
        },
      });
      let brush = sizeSlider.input.value / 100;

      const featherSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: 20,
        format: (v) => (v ? `${v}%` : "硬边"),
        onInput: (v) => {
          feather = v / 100;
          syncInfo();
          ws.render();
        },
      });
      let feather = 0.2;

      const modeSeg = seg(
        [
          [false, "画笔"],
          [true, "橡皮"],
        ],
        erase,
        (v) => {
          erase = v;
        },
      );

      const invertSeg = seg(
        [
          [false, "刷过的地方"],
          [true, "反过来"],
        ],
        mask.invert,
        (v) => {
          mask.invert = v;
          syncInfo();
          ws.render();
        },
      );

      const qualitySlider = slider({
        min: 60,
        max: 95,
        step: 1,
        value: Math.round(quality * 100),
        format: (v) => `${v}%`,
        onInput: (v) => {
          quality = v / 100;
        },
      });
      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);
      const fmtSeg = formatSeg(["jpeg", "png", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });

      const saveBtn = primaryBtn("按蒙版导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(mask)) {
          ws.toast("一笔都没刷，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        saveBtn.disabled = true;
        const was = saveBtn.textContent;
        saveBtn.textContent = "正在导出…";
        try {
          await ws.export({ format: fmt, quality, suffix: "mask" });
        } finally {
          saveBtn.disabled = false;
          saveBtn.textContent = was;
        }
      });

      const clearBtn = ghostBtn("清空蒙版", () => {
        if (!mask.strokes.length) return;
        mask.strokes = [];
        mask.invert = false;
        invertSeg.set(false);
        syncInfo();
        ws.render();
      });

      // ---- 画布交互：拖笔画、画笔刷指示圆 ----
      const toNorm = (e) => {
        const rect = ws.canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        return { x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height };
      };

      const onDown = (e) => {
        warned = false;
        if (!ws.doc || e.button !== 0) return;
        const p = toNorm(e);
        if (!p) return;
        const stroke = clampStroke({ x0: p.x, y0: p.y, x1: p.x, y1: p.y, r: brush, feather, erase });
        if (!stroke) return;
        if (!canAppend()) return;
        mask.strokes.push(stroke);
        painting = stroke;
        cursor = p;
        try {
          ws.canvas.setPointerCapture(e.pointerId);
        } catch {
          // 合成事件没有真指针
        }
        syncInfo();
        ws.renderSoon();
      };

      const onMove = (e) => {
        if (!ws.doc) return;
        const p = toNorm(e);
        if (!p) return;
        cursor = p;
        if (!painting) {
          ws.renderSoon();
          return;
        }
        // 每一步都记一小段：只把终点往后拖的话，快速画圈会变成几条直线
        const dx = p.x - painting.x1;
        const dy = p.y - painting.y1;
        if (Math.hypot(dx, dy) < Math.max(0.004, brush * 0.35)) return;
        const next = clampStroke({ x0: painting.x1, y0: painting.y1, x1: p.x, y1: p.y, r: brush, feather, erase });
        if (next && !canAppend()) return;
        painting = next;
        if (next) mask.strokes.push(next);
        ws.renderSoon();
      };

      const endStroke = (e) => {
        if (!painting) return;
        painting = null;
        try {
          if (ws.canvas.hasPointerCapture(e.pointerId)) ws.canvas.releasePointerCapture(e.pointerId);
        } catch {
          // 没捕获就没什么可放的
        }
        syncInfo();
        ws.renderSoon();
      };

      const onLeave = () => {
        cursor = null;
        ws.renderSoon();
      };

      ws.canvas.addEventListener("pointerdown", onDown);
      ws.canvas.addEventListener("pointermove", onMove);
      ws.canvas.addEventListener("pointerup", endStroke);
      ws.canvas.addEventListener("pointercancel", endStroke);
      ws.canvas.addEventListener("pointerleave", onLeave);
      ws.canvas.style.cursor = "crosshair";

      // 遮罩指示层：把蒙版画成半透明的蓝色，越白的地方效果越满
      function paintOverlay(ctx, width, height) {
        if (isIdentity(mask)) return;
        const bytes = rasterizeMask(mask, width, height);
        const img = ctx.getImageData(0, 0, width, height);
        const d = img.data;
        for (let i = 0, p = 0; i < bytes.length; i += 1, p += 4) {
          const a = bytes[i];
          if (!a) continue;
          const k = (a / 255) * 0.42;
          d[p] = d[p] * (1 - k) + OVERLAY[0] * k;
          d[p + 1] = d[p + 1] * (1 - k) + OVERLAY[1] * k;
          d[p + 2] = d[p + 2] * (1 - k) + OVERLAY[2] * k;
        }
        ctx.putImageData(img, 0, 0);
      }

      function paintCursor(ctx, width, height) {
        if (!cursor) return;
        const rp = Math.max(0.5, brush * Math.min(width, height));
        ctx.save();
        ctx.beginPath();
        ctx.arc(cursor.x * width, cursor.y * height, rp, 0, Math.PI * 2);
        ctx.strokeStyle = erase ? "rgba(255,120,120,.95)" : "rgba(255,255,255,.95)";
        ctx.lineWidth = Math.max(1, Math.min(width, height) / 400);
        ctx.stroke();
        ctx.strokeStyle = "rgba(0,0,0,.35)";
        ctx.lineWidth = Math.max(1, Math.min(width, height) / 800);
        ctx.stroke();
        ctx.restore();
      }

      ws.drawCustom = () => {
        if (!ws.doc) return;
        const src = currentCanvas(ws, PREVIEW_EDGE);
        const out = outputSize(ws.state);
        const boxW = Math.max(80, ws.stage.clientWidth - 40);
        const boxH = Math.max(80, ws.stage.clientHeight - 40);
        const k = Math.min(1, boxW / src.width, boxH / src.height);
        const c = ws.canvas;
        c.width = Math.max(1, Math.round(src.width * k));
        c.height = Math.max(1, Math.round(src.height * k));
        c.style.width = `${c.width}px`;
        c.style.height = `${c.height}px`;
        const ctx = c.getContext("2d");
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(src, 0, 0, c.width, c.height);
        paintOverlay(ctx, c.width, c.height);
        paintCursor(ctx, c.width, c.height);
        ws.preview = { width: c.width, height: c.height, out, scale: c.width / out.width };
      };

      function syncInfo() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const out = outputSize(ws.state);
        // maskCoverage 返回的就是 0–1 的比例，别再除一次像素总数
        const cover = mask.strokes.length
          ? Math.round(maskCoverage(rasterizeMask(mask, Math.min(320, out.width), Math.min(320, out.height))) * 100)
          : 0;
        stats.replaceChildren(
          statRow("笔段", `${mask.strokes.length} 段（上限 ${MAX_STROKES}）${mask.strokes.length >= MAX_STROKES ? " · 已满" : ""}`),
          statRow("作用范围", isIdentity(mask) ? "全都不作用" : `约 ${cover}% 的像素`),
          statRow("边界", mask.invert ? "反过来：只保留没刷的" : "刷过的地方"),
          statRow("输出尺寸", `${out.width} × ${out.height}`),
        );
      }

      function refresh() {
        let live = ws.mask;
        if (live !== mask) {
          // 撤销会把工作区的对象换掉，滑杆和开关都得跟着回去
          mask = live;
          sizeSlider.set(Math.round((mask.strokes[0]?.r ?? brush) * 100));
          brush = clampBrush(sizeSlider.input.value);
          invertSeg.set(mask.invert);
        }
        syncInfo();
        ws.render();
      }

      const clampBrush = (pct) => Math.min(MAX_RADIUS, Math.max(MIN_RADIUS, pct / 100));

      const onImage = () => {
        cursor = null;
        refresh();
      };
      const onHistory = () => {
        mask = ws.mask;
        sizeSlider.set(Math.round((mask.strokes[0]?.r ?? brush) * 100));
        brush = clampBrush(sizeSlider.input.value);
        invertSeg.set(mask.invert);
        syncInfo();
        ws.render();
      };

      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", onHistory);

      refresh();

      return {
        nodes: [
          group(
            "笔刷",
            field("粗细", sizeSlider.input, sizeSlider.out),
            field("羽化", featherSlider.input, featherSlider.out),
            modeSeg,
            hint("在图上按住拖就行。粗一点铺大片，细一点修边；羽化拉高边缘就软了。"),
          ),
          group("范围", invertSeg, hint("反过来的意思是：只保留没刷过的地方有效果，适合先整块刷满再擦出要留的部分。")),
          group("输出", fmtSeg, qualityField),
          group("结果", stats),
          group(
            "带走",
            saveBtn,
            clearBtn,
            hint("蒙版只管范围，不管效果。先用调色、曲线、颗粒这些面板调出想要的样子，再回到这里刷。"),
          ),
        ],
        dispose() {
          off1();
          off2();
          off3();
          ws.canvas.removeEventListener("pointerdown", onDown);
          ws.canvas.removeEventListener("pointermove", onMove);
          ws.canvas.removeEventListener("pointerup", endStroke);
          ws.canvas.removeEventListener("pointercancel", endStroke);
          ws.canvas.removeEventListener("pointerleave", onLeave);
          ws.canvas.style.cursor = "";
          ws.drawCustom = null;
          ws.render();
        },
      };
    },
  };
}

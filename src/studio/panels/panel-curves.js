// 色调曲线：一条能随便拽的映射曲线。横轴原亮度，纵轴改后亮度。
// 画布是面板自己的小图，不是 ws.canvas —— 所以不用 drawCustom，改完 ws.render() 就行。

import { DEFAULT, PRESETS, MAX_POINTS, sanitizePoints, sampleCurve } from "../../core/curves.js";
import { outputSize } from "../../core/transform.js";
import { encodeCanvas } from "../../core/encode.js";
import { stripExt, baseName, formatBytes } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";
import { download, currentCanvas } from "../workspace.js";

const SIZE = 256; // 曲线画布的坐标就是 0-255，省一层换算
const HIT = 9; // 命中半径（值域单位）
const EXT = { jpeg: "jpg", png: "png", webp: "webp", avif: "avif" };

export function curvesPanel(ws) {
  return {
    title: "色调曲线",
    desc: "拽那条线：往上提变亮、往下压变暗。拽两头定点的是黑白场，中间的点管中间调。",
    build() {
      // 面板来回切时，曲线得留着：工作区存的是最终事实，面板只是编辑它
      const opts = {
        ...DEFAULT,
        points: sanitizePoints(ws.curves?.points ?? DEFAULT.points),
        format: "png",
        quality: 0.92,
      };
      const stats = el("div.stats");
      const pic = el("canvas.curve-pic", { width: SIZE, height: SIZE, role: "img", "aria-label": "色调曲线编辑器" });
      const ctx = pic.getContext("2d");

      let active = -1; // 正在拖的点

      const initial = PRESETS.find(
        (p) =>
          p.points.length === opts.points.length &&
          p.points.every((q, i) => q.x === opts.points[i].x && q.y === opts.points[i].y),
      );

      const presetBox = chips(PRESETS.map((p) => [p.key, p.label]), initial?.key ?? null, (key) => {
        const hit = PRESETS.find((p) => p.key === key);
        if (!hit) return;
        opts.points = hit.points.map((p) => ({ ...p }));
        active = -1;
        commit();
      });

      const fmtSeg = formatSeg(["png", "jpeg", "webp", "avif"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
        refresh();
      });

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
      qualityField.hidden = opts.format === "png";

      /** 客户端坐标 -> 曲线值域（0-255，y 已经翻过来） */
      function toValue(e) {
        const r = pic.getBoundingClientRect();
        const x = ((e.clientX - r.left) / Math.max(1, r.width)) * 255;
        const y = 255 - ((e.clientY - r.top) / Math.max(1, r.height)) * 255;
        return { x: Math.min(255, Math.max(0, x)), y: Math.min(255, Math.max(0, y)) };
      }

      function hitPoint(v) {
        for (let i = 0; i < opts.points.length; i++) {
          const p = opts.points[i];
          if (Math.hypot(p.x - v.x, p.y - v.y) <= HIT) return i;
        }
        return -1;
      }

      function paint() {
        const w = pic.width;
        const h = pic.height;
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = "#0e1118";
        ctx.fillRect(0, 0, w, h);

        // 四分之一格线 + 对角线：没有对角线就看不出哪里被抬了、哪里被压了
        ctx.strokeStyle = "rgba(255,255,255,.08)";
        ctx.lineWidth = 1;
        for (let i = 1; i < 4; i++) {
          const t = Math.round((w * i) / 4) + 0.5;
          ctx.beginPath();
          ctx.moveTo(t, 0);
          ctx.lineTo(t, h);
          ctx.moveTo(0, t);
          ctx.lineTo(w, t);
          ctx.stroke();
        }
        ctx.strokeStyle = "rgba(255,255,255,.22)";
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(0, h);
        ctx.lineTo(w, 0);
        ctx.stroke();
        ctx.setLineDash([]);

        const curve = sampleCurve(opts.points);
        ctx.strokeStyle = "#5b8cff";
        ctx.lineWidth = 2;
        ctx.beginPath();
        curve.forEach((p, i) => {
          const x = (p.x / 255) * w;
          const y = h - (p.y / 255) * h;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();

        opts.points.forEach((p, i) => {
          const x = (p.x / 255) * w;
          const y = h - (p.y / 255) * h;
          const on = i === active;
          ctx.beginPath();
          ctx.arc(x, y, on ? 6 : 4.5, 0, Math.PI * 2);
          ctx.fillStyle = on ? "#ffd166" : "#ffffff";
          ctx.fill();
          ctx.strokeStyle = "rgba(0,0,0,.6)";
          ctx.lineWidth = 1.5;
          ctx.stroke();
        });
      }

      function refresh() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const out = outputSize(ws.state);
        const first = opts.points[0];
        const last = opts.points[opts.points.length - 1];
        stats.replaceChildren(
          statRow("控制点", `${opts.points.length} 个`),
          statRow("黑场", `${first.y}`),
          statRow("白场", `${last.y}`),
          statRow("输出尺寸", `${out.width} × ${out.height}`),
        );
      }

      /** 改完点位的统一收尾：整理点位、写回工作区、重画曲线、刷新统计、重绘预览 */
      function commit() {
        opts.points = sanitizePoints(opts.points);
        if (active >= opts.points.length) active = -1;
        // 预览与导出读的都是 ws.curves，这里不写回去，画布就不会变
        ws.curves = { points: opts.points.map((p) => ({ ...p })) };
        // 预设高亮跟着实际点位走：手动拖过的曲线就不再等于任何预设
        const same = PRESETS.find(
          (p) =>
            p.points.length === opts.points.length &&
            p.points.every((q, i) => q.x === opts.points[i].x && q.y === opts.points[i].y),
        );
        presetBox.set(same?.key ?? null);
        paint();
        refresh();
        ws.render();
      }

      pic.addEventListener("pointerdown", (e) => {
        const v = toValue(e);
        const hit = hitPoint(v);
        if (e.detail >= 2) {
          // 双击：点到点上就删掉（两端不能删），点到空处就加一个
          if (hit >= 0) {
            const isEnd = hit === 0 || hit === opts.points.length - 1;
            if (!isEnd) {
              opts.points.splice(hit, 1);
              active = -1;
              commit();
            }
          } else if (opts.points.length < MAX_POINTS) {
            opts.points.push({ x: Math.round(v.x), y: Math.round(v.y) });
            opts.points = sanitizePoints(opts.points);
            active = opts.points.findIndex((p) => Math.abs(p.x - v.x) < 2);
            commit();
          }
          return;
        }
        if (hit < 0) return;
        active = hit;
        try {
          pic.setPointerCapture(e.pointerId);
        } catch {
          // 合成事件没有真指针，捕获失败就当没有
        }
        paint();
      });

      pic.addEventListener("pointermove", (e) => {
        if (active < 0) return;
        const v = toValue(e);
        const p = opts.points[active];
        if (!p) return;
        // 两端只改 y：x 挪开了黑场/白场就不成立了
        const isEnd = active === 0 || active === opts.points.length - 1;
        p.y = Math.round(v.y);
        if (!isEnd) p.x = Math.round(v.x);
        commit();
      });

      function endDrag() {
        if (active < 0) return;
        active = -1;
        paint();
      }
      pic.addEventListener("pointerup", endDrag);
      pic.addEventListener("pointercancel", endDrag);

      const resetBtn = ghostBtn("拉回直线", () => {
        opts.points = DEFAULT.points.map((p) => ({ ...p }));
        active = -1;
        commit();
      });

      const exportBtn = primaryBtn("按曲线导出", async () => {
        if (!ws.doc) return;
        exportBtn.disabled = true;
        ws.status.show("正在套曲线…");
        try {
          const canvas = currentCanvas(ws);
          const blob = await encodeCanvas(canvas, { format: opts.format, quality: opts.quality });
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          download(blob, `${base}-curve.${EXT[opts.format] || "png"}`);
          ws.status.done(`已导出 ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.toast(`导出失败：${err.message}`, { type: "error" });
          ws.status.error("导出失败");
        } finally {
          exportBtn.disabled = false;
        }
      });

      const onImage = () => {
        paint();
        refresh();
      };
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);

      paint();
      refresh();

      return {
        nodes: [
          group(
            "曲线",
            pic,
            hint("往上拖变亮，往下拖变暗。双击空白处加点，双击已有的点删掉；两头的点只能上下挪。"),
          ),
          group("预设", presetBox),
          group("输出格式", fmtSeg, qualityField),
          group("结果", stats),
          group("带走", exportBtn, resetBtn, hint("曲线跟调色、局部对比一样，是全局效果：导出时才套上去。")),
        ],
        dispose() {
          off1();
          off2();
        },
      };
    },
  };
}

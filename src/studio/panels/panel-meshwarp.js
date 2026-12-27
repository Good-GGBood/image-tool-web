// 网格变形：在一张 5×5 的节点网上拖点，画面跟着那一片弯过去。
//
// 走 drawCustom —— 要在画面上画出那张网和 25 个可以抓的节点，通用预览画不了。
// 跟透视校正一样：主画布上画网格，参数改完直接渲染（ws.render()），导出时才按全分辨率算。

import { outputSize } from "../../core/transform.js";
import {
  SIZE,
  NODES,
  POINTS,
  MAX_OFFSET,
  PRESETS,
  normalize,
  isIdentity,
  presetOf,
  moveNode,
  resetNodes,
  nodeAt,
} from "../../core/meshwarp.js";
import { currentCanvas } from "../workspace.js";
import { el } from "../../ui/dom.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, hint, statRow } from "../controls.js";

/** 主画布用的源图长边上限 */
const PREVIEW_EDGE = 1400;
/** 抓节点的命中半径（显示像素） */
const HIT = 16;

export function meshwarpPanel(ws) {
  return {
    title: "网格变形",
    desc: "在 5×5 的节点网上拖点，中间那块跟着弯，两头不动。掰直弯掉的地平线、把瓶身鼓起来、做波浪和上窄下宽。",
    build() {
      // 不能 const：撤销会把 ws.meshwarp 换成快照里的新对象
      let mw = ws.meshwarp;
      let src = null;
      let drag = null; // { i, j }
      let fmt = "jpeg";
      let quality = 0.92;

      const stats = el("div.stats");

      const amountSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: Math.round(mw.amount),
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          setPoints({ amount: v, points: mw.points });
        },
      });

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

      const presetChips = chips(
        PRESETS.map((p) => [p.key, p.label]),
        "none",
        (key) => {
          const next = presetOf(key);
          ws.meshwarp = { ...next, amount: mw.amount };
          mw = ws.meshwarp;
          syncInfo();
          ws.render();
        },
      );

      /** 改点位移：写回工作区（撤销栈认这个） */
      function setPoints(next) {
        ws.meshwarp = normalize(next);
        mw = ws.meshwarp;
        syncInfo();
        ws.renderSoon();
      }

      function syncInfo() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const out = outputSize(ws.state);
        let worst = 0;
        for (let j = 0; j <= SIZE; j++) {
          for (let i = 0; i <= SIZE; i++) {
            const n = nodeAt(mw.points, i, j);
            worst = Math.max(worst, Math.hypot(n.dx, n.dy));
          }
        }
        stats.replaceChildren(
          statRow("网格", `${NODES} × ${NODES} = ${NODES * NODES} 个节点`),
          statRow("状态", isIdentity(mw) ? "还没拖过" : `最大挪动 ${Math.round(worst * 100)}%（按各自的边）`),
          statRow("强度", mw.amount === 0 ? "0% —— 跟没做一样" : `${Math.round(mw.amount)}%`),
          statRow("输出尺寸", `${out.width} × ${out.height}`),
        );
      }

      function refresh() {
        const live = ws.meshwarp;
        if (live !== mw) {
          mw = live;
          amountSlider.set(Math.round(mw.amount));
        }
        syncInfo();
        ws.render();
      }

      // ---- 画布 ----
      ws.drawCustom = () => {
        if (!ws.doc) return;
        src = currentCanvas(ws, PREVIEW_EDGE);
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
        paintMesh(ctx, c.width, c.height);
        ws.preview = { width: c.width, height: c.height, out, scale: c.width / out.width };
      };

      /** 节点在画布上的位置：格点 + 位移。dx 是幅宽的比例、dy 是幅高的比例，跟内核的换算一致。 */
      function nodePos(i, j, w, h) {
        const n = nodeAt(mw.points, i, j);
        const k = mw.amount / 100;
        return { x: (i / SIZE) * w + n.dx * w * k, y: (j / SIZE) * h + n.dy * h * k };
      }

      function paintMesh(ctx, w, h) {
        const live = !isIdentity(mw);
        ctx.save();
        ctx.lineWidth = live ? 1.6 : 1.2;
        ctx.strokeStyle = live ? "rgba(91, 140, 255, 0.85)" : "rgba(255, 255, 255, 0.5)";
        // 横竖各 SIZE+1 条线
        for (let j = 0; j <= SIZE; j++) {
          ctx.beginPath();
          for (let i = 0; i <= SIZE; i++) {
            const p = nodePos(i, j, w, h);
            if (i === 0) ctx.moveTo(p.x, p.y);
            else ctx.lineTo(p.x, p.y);
          }
          ctx.stroke();
        }
        for (let i = 0; i <= SIZE; i++) {
          ctx.beginPath();
          for (let j = 0; j <= SIZE; j++) {
            const p = nodePos(i, j, w, h);
            if (j === 0) ctx.moveTo(p.x, p.y);
            else ctx.lineTo(p.x, p.y);
          }
          ctx.stroke();
        }
        // 外框是「不能动的那四个角」，画细一点，暗示拖不出画面
        ctx.lineWidth = 1;
        ctx.strokeStyle = "rgba(255, 255, 255, 0.32)";
        ctx.strokeRect(0.5, 0.5, w - 1, h - 1);

        for (let j = 0; j <= SIZE; j++) {
          for (let i = 0; i <= SIZE; i++) {
            const p = nodePos(i, j, w, h);
            const edge = i === 0 || j === 0 || i === SIZE || j === SIZE;
            const active = drag && drag.i === i && drag.j === j;
            ctx.beginPath();
            ctx.arc(p.x, p.y, active ? 7 : edge ? 4 : 5.5, 0, Math.PI * 2);
            ctx.fillStyle = active ? "#ffd45e" : edge ? "#ffffff" : "#5b8cff";
            ctx.fill();
            ctx.strokeStyle = "rgba(10, 14, 22, 0.75)";
            ctx.lineWidth = 1.5;
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      const toNorm = (e) => {
        const rect = ws.canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        return {
          x: (e.clientX - rect.left) / rect.width,
          y: (e.clientY - rect.top) / rect.height,
          w: rect.width,
          h: rect.height,
        };
      };

      const onDown = (e) => {
        if (!ws.doc || e.button !== 0) return;
        const v = toNorm(e);
        if (!v) return;
        let best = null;
        let dist = HIT;
        for (let j = 0; j <= SIZE; j++) {
          for (let i = 0; i <= SIZE; i++) {
            const p = nodePos(i, j, v.w, v.h);
            const d = Math.hypot(p.x - v.x * v.w, p.y - v.y * v.h);
            if (d < dist) {
              dist = d;
              best = { i, j };
            }
          }
        }
        if (!best) return;
        drag = best;
        // 一点没拖就先给个 30%：不然拖半天画面不动，会以为坏了
        if (mw.amount < 1) {
          ws.meshwarp = { ...mw, amount: 100 };
          mw = ws.meshwarp;
          amountSlider.set(100);
        }
        try {
          ws.canvas.setPointerCapture(e.pointerId);
        } catch {
          // 合成事件没有真指针
        }
        e.preventDefault();
      };

      const onMove = (e) => {
        if (!drag) return;
        const v = toNorm(e);
        if (!v) return;
        // 指针位置 → 位移：减去格点原位再除以各自的边（x 除宽、y 除高，跟内核一致）
        const tx = v.x - drag.i / SIZE;
        const ty = v.y - drag.j / SIZE;
        const dx = Math.min(MAX_OFFSET, Math.max(-MAX_OFFSET, tx));
        const dy = Math.min(MAX_OFFSET, Math.max(-MAX_OFFSET, ty));
        ws.meshwarp = moveNode(mw, drag.i, drag.j, dx, dy);
        mw = ws.meshwarp;
        syncInfo();
        ws.drawCustom();
        e.preventDefault();
      };

      const onUp = (e) => {
        if (!drag) return;
        drag = null;
        try {
          if (ws.canvas.hasPointerCapture(e.pointerId)) ws.canvas.releasePointerCapture(e.pointerId);
        } catch {
          // 没捕获就没什么可放的
        }
        syncInfo();
        ws.render();
      };

      ws.canvas.addEventListener("pointerdown", onDown);
      ws.canvas.addEventListener("pointermove", onMove);
      ws.canvas.addEventListener("pointerup", onUp);
      ws.canvas.addEventListener("pointercancel", onUp);

      const saveBtn = primaryBtn("按变形导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(mw)) {
          ws.toast("网格还没拖过，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        saveBtn.disabled = true;
        const was = saveBtn.textContent;
        saveBtn.textContent = "正在导出…";
        ws.status.show("正在按网格变形导出…");
        try {
          await ws.export({ format: fmt, quality, suffix: "meshwarp" });
        } catch (err) {
          ws.toast(`导出失败：${err.message}`, { type: "error" });
          ws.status.error("导出失败");
        } finally {
          saveBtn.disabled = false;
          saveBtn.textContent = was;
        }
      });

      const resetBtn = ghostBtn("网格归位", () => {
        ws.meshwarp = resetNodes(mw);
        mw = ws.meshwarp;
        presetChips.set("none");
        syncInfo();
        ws.render();
      });

      const onImage = () => {
        src = null;
        refresh();
      };
      const onHistory = () => {
        const live = ws.meshwarp;
        mw = live;
        amountSlider.set(Math.round(mw.amount));
        syncInfo();
        ws.render();
      };

      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", onHistory);

      refresh();

      return {
        nodes: [
          group("形状", presetChips, hint("点一个预设，再在画面上微调节点。拖四边的节点会把画面拉伸，拖中间的是把那一块掰弯。")),
          group("强度", amountSlider.input, amountSlider.out, hint("强度是位移的总闸。0% 时不管节点怎么摆，画面都不动。")),
          group("结果", stats),
          group("输出", fmtSeg, qualityField),
          group("带走", saveBtn, resetBtn, hint("变形是反向重采样：越界的地方按边缘像素补，不会出现透明边。")),
        ],
        dispose() {
          off1();
          off2();
          off3();
          ws.canvas.removeEventListener("pointerdown", onDown);
          ws.canvas.removeEventListener("pointermove", onMove);
          ws.canvas.removeEventListener("pointerup", onUp);
          ws.canvas.removeEventListener("pointercancel", onUp);
          drag = null;
          ws.drawCustom = null;
          ws.render();
        },
      };
    },
  };
}

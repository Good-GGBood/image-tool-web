// 扫码：从成片里把二维码读回来（跟「二维码」面板正好相反）。

import { el } from "../../ui/dom.js";
import { currentCanvas } from "../workspace.js";
import { group, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const QUICK_EDGE = 1200;
const MAX_PIXELS = 12000000;

/** 从一块画布上读码；读不到返回 null */
function scanCanvas(canvas, decodeQr) {
  if (!canvas) return null;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const { width, height } = canvas;
  if (!width || !height || width * height > MAX_PIXELS) return null;
  const img = ctx.getImageData(0, 0, width, height);
  return decodeQr(img.data, width, height);
}

export function qrscanPanel(ws) {
  return {
    title: "扫码",
    desc: "从画面里把二维码读出来。先按预览尺寸扫一遍，读不到再用原尺寸扫 —— 小码塞在大图里，缩图会把它糊成一团。",
    build() {
      const info = el("div.stats");
      const out = el("textarea.qr-text", { rows: 4, readonly: "readonly", placeholder: "还没扫到内容" });
      let state = { text: "", version: 0, bytes: 0, corners: [], tries: [], ok: null };

      const copyBtn = ghostBtn("复制内容", async () => {
        if (!state.text) {
          ws.toast("还没有可复制的内容", { type: "error", ttl: 3000 });
          return;
        }
        try {
          await navigator.clipboard.writeText(state.text);
          ws.toast("已复制", { ttl: 2000 });
        } catch {
          out.focus();
          out.select();
          ws.toast("系统不让直接写剪贴板，内容已选中，按 Ctrl+C 复制", { type: "error", ttl: 4000 });
        }
      });

      const scanBtn = primaryBtn("扫一遍", async () => {
        if (!ws.doc) return;
        scanBtn.disabled = true;
        scanBtn.textContent = "正在扫…";
        // 让按钮文字先画出来再干活
        await new Promise((r) => setTimeout(r, 16));
        try {
          // jsQR 有 130KB，扫码又是低频操作：按需要时再拉，别拖累首屏
          const { decodeQr } = await import("../../core/qrdecode.js");
          const tries = [];
          let hit = null;
          const quick = scanCanvas(currentCanvas(ws, QUICK_EDGE), decodeQr);
          tries.push(`预览 ${Math.min(QUICK_EDGE, Math.max(ws.preview.out.width, ws.preview.out.height))}px`);
          if (quick) {
            hit = quick;
          } else {
            const full = scanCanvas(currentCanvas(ws, 0), decodeQr);
            tries.push(`原尺寸 ${ws.preview.out.width}×${ws.preview.out.height}`);
            hit = full;
          }
          state = {
            text: hit?.text ?? "",
            version: hit?.version ?? 0,
            bytes: hit?.bytes ?? 0,
            corners: hit?.corners ?? [],
            tries,
            ok: Boolean(hit),
          };
        } finally {
          scanBtn.disabled = false;
          scanBtn.textContent = "扫一遍";
          paint();
        }
      });

      const clearBtn = ghostBtn("清掉结果", () => {
        state = { text: "", version: 0, bytes: 0, corners: [], tries: [], ok: null };
        paint();
      });

      function paint() {
        out.value = state.text;
        if (!ws.doc) {
          info.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        if (state.ok === null) {
          info.replaceChildren(statRow("状态", "还没扫"));
          return;
        }
        if (!state.ok) {
          info.replaceChildren(
            statRow("状态", "画面里没读到二维码"),
            statRow("试了", state.tries.join(" → ") || "—"),
            statRow("提示", "码太小、太糊、被挡住，或者不是二维码"),
            statRow("输出尺寸", `${ws.preview.out.width} × ${ws.preview.out.height}`),
          );
          return;
        }
        const box = state.corners.length === 4
          ? (() => {
              const xs = state.corners.map((p) => p.x);
              const ys = state.corners.map((p) => p.y);
              return `x ${Math.min(...xs)}–${Math.max(...xs)} · y ${Math.min(...ys)}–${Math.max(...ys)}`;
            })()
          : "—";
        info.replaceChildren(
          statRow("状态", "读到了"),
          statRow("扫的是", state.tries[state.tries.length - 1] ?? "—"),
          statRow("版本", state.version ? `第 ${state.version} 版` : "—"),
          statRow("内容长度", `${state.bytes} 字节（${state.text.length} 字）`),
          statRow("位置", box),
        );
      }

      const onImage = () => {
        state = { text: "", version: 0, bytes: 0, corners: [], tries: [], ok: null };
        paint();
      };
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", onImage);
      paint();

      return {
        nodes: [
          group(
            "扫什么",
            hint("扫的是「当前画面」，不是原图：先裁一下、转正、调亮，再扫成功率最高。"),
          ),
          group("结果", out, info),
          group(
            "带走",
            scanBtn,
            copyBtn,
            clearBtn,
            hint("扫码只在本地做，图不上传；读出来的文字也只有你自己看得见。"),
          ),
        ],
        dispose() {
          off1();
          off2();
          off3();
        },
      };
    },
  };
}

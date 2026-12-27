// 条码识别：从成片里把一维条码读回来（跟「条形码」面板正好相反）。

import { el } from "../../ui/dom.js";
import { currentCanvas } from "../workspace.js";
import { group, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const SAMPLE_EDGE = 1600;
const MAX_PIXELS = 24000000;

/** 从一块画布上读码；读不到返回 null */
function scanCanvas(canvas, readBarcode) {
  if (!canvas) return null;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const { width, height } = canvas;
  if (!width || !height || width * height > MAX_PIXELS) return null;
  const img = ctx.getImageData(0, 0, width, height);
  return readBarcode(img);
}

export function barcodereadPanel(ws) {
  return {
    title: "条码识别",
    desc: "把画面里的条形码读回来（Code 128 与 EAN-13，UPC-A 也算）。多角度、多条扫描线投票，一条线碰上脏点不影响结论。",
    build() {
      const info = el("div.stats");
      const out = el("textarea.qr-text", { rows: 3, readonly: "readonly", placeholder: "还没读到内容" });
      let state = { ok: null, hit: null, tries: [], ms: 0, size: "" };

      const copyBtn = ghostBtn("复制内容", async () => {
        if (!state.hit) {
          ws.toast("还没有可复制的内容", { type: "error", ttl: 3000 });
          return;
        }
        try {
          await navigator.clipboard.writeText(state.hit.human);
          ws.toast("已复制", { ttl: 2000 });
        } catch {
          out.focus();
          out.select();
          ws.toast("系统不让直接写剪贴板，内容已选中，按 Ctrl+C 复制", { type: "error", ttl: 4000 });
        }
      });

      const scanBtn = primaryBtn("读一遍", async () => {
        if (!ws.doc) return;
        scanBtn.disabled = true;
        scanBtn.textContent = "正在读…";
        // 让按钮文字先画出来再干活
        await new Promise((r) => setTimeout(r, 16));
        try {
          // 解码器十几 KB，读码又是低频操作：按需再拉
          const { readBarcode } = await import("../../core/barcoderead.js");
          const tries = [];
          const t0 = performance.now();
          // 先按取样上限缩一遍（一维码用不了那么多像素）
          const canvas = currentCanvas(ws, SAMPLE_EDGE);
          const size = `${canvas.width} × ${canvas.height}`;
          tries.push(`整幅 ${size}`);
          const hit = scanCanvas(canvas, readBarcode);
          state = {
            ok: Boolean(hit),
            hit,
            tries,
            ms: Math.round(performance.now() - t0),
            size,
          };
        } finally {
          scanBtn.disabled = false;
          scanBtn.textContent = "读一遍";
          paint();
        }
      });

      const clearBtn = ghostBtn("清掉结果", () => {
        state = { ok: null, hit: null, tries: [], ms: 0, size: "" };
        paint();
      });

      function paint() {
        out.value = state.hit?.human ?? "";
        if (!ws.doc) {
          info.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        if (state.ok === null) {
          info.replaceChildren(statRow("状态", "还没读"));
          return;
        }
        if (!state.ok) {
          info.replaceChildren(
            statRow("状态", "画面里没读到一维条码"),
            statRow("读的是", state.tries.join(" → ") || "—"),
            statRow("耗时", `${state.ms} ms`),
            statRow("提示", "只认 Code 128 与 EAN-13；二维码请用「扫码」面板"),
          );
          return;
        }
        const hit = state.hit;
        const rows = [
          statRow("状态", "读到了"),
          statRow("格式", hit.format === "ean13" ? "EAN-13（含 UPC-A）" : "Code 128"),
          statRow("内容", hit.human),
          statRow("扫描角", `${hit.angle}°`),
          statRow("确认", `${hit.votes} 条扫描线（共试 ${hit.lines} 条）`),
          statRow("耗时", `${state.ms} ms`),
        ];
        if (hit.moduleWidth) rows.push(statRow("模块宽", `${hit.moduleWidth.toFixed(2)} 像素`));
        if (hit.values) rows.push(statRow("符号数", `${hit.values.length} 个（含校验位）`));
        info.replaceChildren(...rows);
      }

      const onImage = () => {
        state = { ok: null, hit: null, tries: [], ms: 0, size: "" };
        paint();
      };
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", onImage);
      paint();

      return {
        nodes: [
          group(
            "读什么",
            hint("读的是「当前画面」，不是原图：先裁到码附近、转正、拉一下对比度，成功率最高。"),
            hint(`取样长边上限 ${SAMPLE_EDGE}px。码在图里占得太小（一个模块不到 1.5 像素）会读不出来 —— 裁到码附近再来一次。`),
          ),
          group("结果", out, info),
          group(
            "操作",
            scanBtn,
            copyBtn,
            clearBtn,
            hint("读码只在本地做，图不上传；只认 Code 128 / EAN-13（UPC-A 是补 0 的 EAN-13，一起认）。"),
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

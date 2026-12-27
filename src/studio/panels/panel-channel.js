// 通道混合：九宫格矩阵，输出的每个通道都是三个输入通道的加权和。

import { el } from "../../ui/dom.js";
import { IDENTITY, PRESETS, isIdentity, matrixOf } from "../../core/channel.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const FORMATS = ["jpeg", "png", "webp"];
const AXES = ["红", "绿", "蓝"];

export function channelPanel(ws) {
  return {
    title: "通道混合",
    desc: "输出的红、绿、蓝各由输入的三个通道按比例配出来。换红蓝、假红外、给偏色照片校色都靠它 —— 它动的是通道之间的关系，不是亮度。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      const c = ws.channel;
      const info = el("div.stats");
      const grid = el("div.chan-grid");
      const cells = [];

      // 表头：空一格 + 三列输入通道名
      grid.append(el("span", { text: "" }), ...AXES.map((a) => el("span.chan-col", { text: `来自${a}` })));
      for (let r = 0; r < 3; r++) {
        grid.append(el("span.chan-row", { text: `输出${AXES[r]}` }));
        for (let k = 0; k < 3; k++) {
          const input = el("input.chan-num", {
            type: "number", min: "-200", max: "200", step: "5",
            value: String(c.matrix?.[r]?.[k] ?? (r === k ? 100 : 0)),
            "aria-label": `输出${AXES[r]}里的${AXES[k]}`,
            oninput: () => {
              if (!c.matrix) c.matrix = IDENTITY.map((row) => [...row]);
              const v = Number(input.value);
              c.matrix[r][k] = Number.isFinite(v) ? Math.max(-200, Math.min(200, v)) : 0;
              c.preset = null;
              presetBox.set(null);
              ws.render();
              syncInfo();
            },
          });
          cells.push(input);
          grid.append(input);
        }
      }

      const presetBox = chips(PRESETS.map((p) => [p.key, p.label]), c.preset, (key) => {
        c.matrix = matrixOf(key);
        c.preset = key;
        sync();
        ws.render();
      });

      const amount = slider({
        min: 0, max: 100, value: Math.round(c.amount * 100), format: (v) => `${v}%`,
        onInput: (v) => { c.amount = v / 100; ws.render(); syncInfo(); },
      });

      function syncInfo() {
        if (!ws.doc) {
          info.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        // 输出必然是灰的，当且仅当三行在每个输入通道上的系数相同（列相等）：
        // R=G=B 要对任意像素成立，只能是每个输入通道被三个输出等量地取用。
        const m = c.matrix;
        const near = (a, b) => Math.abs(a - b) < 1e-9;
        const mono = m && [0, 1, 2].every((k) => near(m[0][k], m[1][k]) && near(m[1][k], m[2][k]));
        info.replaceChildren(
          statRow("配色", c.preset ? PRESETS.find((p) => p.key === c.preset)?.label ?? "自定义" : "自定义"),
          statRow("结果", !m ? "原样" : mono ? "必然是灰的" : "还是彩色的"),
          statRow("强度", `${Math.round(c.amount * 100)}%`),
          statRow("输出尺寸", `${ws.preview.out.width} × ${ws.preview.out.height}`),
        );
      }

      function sync() {
        presetBox.set(c.preset);
        for (let r = 0; r < 3; r++) {
          for (let k = 0; k < 3; k++) {
            cells[r * 3 + k].value = String(c.matrix?.[r]?.[k] ?? (r === k ? 100 : 0));
          }
        }
        amount.set(Math.round(c.amount * 100));
        syncInfo();
      }

      const quality = slider({
        min: 60, max: 95, value: Math.round(opts.quality * 100), format: (v) => `${v}%`,
        onInput: (v) => { opts.quality = v / 100; },
      });
      const qualityField = field("质量", quality.input, quality.out);
      const fmtSeg = formatSeg(FORMATS, opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      const resetBtn = ghostBtn("回到单位矩阵", () => {
        c.matrix = IDENTITY.map((row) => [...row]);
        c.preset = null;
        sync();
        ws.render();
      });

      const exportBtn = primaryBtn("按矩阵导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(c)) {
          ws.toast("矩阵还是单位矩阵，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        exportBtn.disabled = true;
        try {
          await ws.export({ ...opts, suffix: "channel" });
        } finally {
          exportBtn.disabled = false;
        }
      });

      const onImage = () => sync();
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("preview", syncInfo);
      sync();

      return {
        nodes: [
          group("矩阵", grid, hint("行是输出通道，列是输入通道。100 表示原样，负数是减掉这个通道。三行的数一模一样时，结果是灰的。")),
          group("预设", presetBox),
          group("强度", field("混多少", amount.input, amount.out), hint("100% 完全按矩阵重算，50% 是矩阵结果与原图的混合。")),
          group("输出格式", fmtSeg, qualityField),
          group("尺寸", info),
          group("带走", exportBtn, resetBtn, hint("通道混合排在调色之后、色相与黑白之前：先定整体明暗，再决定通道怎么配。")),
        ],
        dispose() { off1(); off2(); off3(); },
      };
    },
  };
}

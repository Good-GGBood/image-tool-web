// 色域分布图：这张图的颜色落在色域的哪里，有多少跑到外面去了。
//
// 上一项能说「这是 Display P3」，也能把它转成 sRGB。但"P3 的图"不等于"每个像素都用到了 P3 才有的颜色" ——
// 一张 P3 拍的灰调照片，可能九成颜色都在 sRGB 里，那它转不转几乎没区别。
// 这个工具把这件事画出来：xy 色度图上叠三个色域三角形，再把图里的颜色点上去。
//
// 画布只画 xy 图上真有颜色的那块（x 0..0.75、y 0..0.85），不然三角形会挤在角落。

import { SPACES } from "../../core/colorspace.js";
import { inflateIcc, locateIcc, parseIcc } from "../../core/icc.js";
import { insideTriangle, report, triangleOf, verdictOf, worstText } from "../../core/gamutmap.js";
import { baseName, formatBytes, stripExt } from "../../core/format.js";
import { ctx2d, encodeCanvas, makeCanvas } from "../../core/encode.js";
import { el } from "../../ui/dom.js";
import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { download } from "../workspace.js";

/** xy 图上要画的范围 */
const X0 = -0.02;
const X1 = 0.78;
const Y0 = -0.02;
const Y1 = 0.86;

const SIDE = 340;
const PAD = 18;

const SPACE_UI = [
  ["srgb", "sRGB"],
  ["p3", "Display P3"],
  ["adobe", "Adobe RGB"],
];

const TRI_STROKE = {
  srgb: "rgba(120, 200, 255, 0.9)",
  p3: "rgba(255, 186, 96, 0.9)",
  adobe: "rgba(176, 158, 255, 0.9)",
};

/** 从 ICC 的认定结果映射到内置空间 */
function spaceKeyOf(parsed) {
  const name = parsed?.space?.name || "";
  if (name === "sRGB") return "srgb";
  if (name === "Display P3") return "p3";
  if (name === "Adobe RGB (1998)") return "adobe";
  return null;
}

export function gamutMapPanel(ws) {
  return {
    title: "色域分布图",
    desc: "把图里的颜色画到 xy 色度图上，叠三个色域三角形：一眼看出有多少颜色跑到 sRGB 外面、超出去多远。",
    build() {
      const opts = { format: "png", quality: 0.92 };
      const state = { space: "srgb", ref: "srgb", only: false, report: null, auto: true, note: "" };
      const canvas = el("canvas.gmcanvas");
      const stats = el("div.stats");
      const lines = el("div.stack");
      const srcLine = el("div.hint", { text: "还没读源图" });

      const srcBox = chips(SPACE_UI, state.space, (key) => {
        state.space = key;
        state.auto = false;
        read();
      });
      const refBox = chips(SPACE_UI, state.ref, (key) => {
        state.ref = key;
        read();
      });
      const onlyBox = chips(
        [
          ["all", "全部点"],
          ["out", "只看超界"],
        ],
        "all",
        (key) => {
          state.only = key === "out";
          draw();
        },
      );

      function px(x) {
        return PAD + ((x - X0) / (X1 - X0)) * (SIDE - PAD * 2);
      }
      function py(y) {
        return SIDE - PAD - ((y - Y0) / (Y1 - Y0)) * (SIDE - PAD * 2);
      }

      function draw() {
        const r = state.report;
        canvas.width = SIDE;
        canvas.height = SIDE;
        const g = canvas.getContext("2d");
        g.clearRect(0, 0, SIDE, SIDE);
        g.fillStyle = "rgba(255,255,255,0.03)";
        g.fillRect(PAD, PAD, SIDE - PAD * 2, SIDE - PAD * 2);
        g.strokeStyle = "rgba(255,255,255,0.12)";
        g.lineWidth = 1;
        g.strokeRect(PAD, PAD, SIDE - PAD * 2, SIDE - PAD * 2);

        // 光谱轨迹的画不了（那要波长到 XYZ 的表），只标 0.1 的网格与三个三角形
        g.strokeStyle = "rgba(255,255,255,0.06)";
        for (let v = 0.1; v <= 0.8; v += 0.1) {
          g.beginPath();
          g.moveTo(px(v), py(Y0));
          g.lineTo(px(v), py(Y1));
          g.stroke();
          g.beginPath();
          g.moveTo(px(X0), py(v));
          g.lineTo(px(X1), py(v));
          g.stroke();
        }

        for (const key of ["adobe", "p3", "srgb"]) {
          const tri = triangleOf(SPACES[key]);
          g.beginPath();
          tri.forEach(([x, y], i) => (i ? g.lineTo(px(x), py(y)) : g.moveTo(px(x), py(y))));
          g.closePath();
          g.strokeStyle = TRI_STROKE[key];
          g.lineWidth = key === state.ref ? 2 : 1;
          g.setLineDash(key === state.ref ? [] : [4, 3]);
          g.stroke();
          g.setLineDash([]);
        }

        if (!r) return;
        const refTri = r.triangle;
        const pts = state.only ? r.points.filter((p) => !insideTriangle(refTri, p.x, p.y)) : r.points;
        // 点多的先画，点少的后画，避免大片底色盖住细节
        for (let i = pts.length - 1; i >= 0; i -= 1) {
          const p = pts[i];
          const out = !insideTriangle(refTri, p.x, p.y);
          const size = Math.min(6, 1.6 + Math.log2(1 + p.count) * 0.55);
          g.beginPath();
          g.arc(px(p.x), py(p.y), size, 0, Math.PI * 2);
          g.fillStyle = `rgba(${p.r}, ${p.g}, ${p.b}, ${out ? 0.85 : 0.5})`;
          g.fill();
          if (out) {
            g.strokeStyle = "rgba(255,255,255,0.75)";
            g.lineWidth = 1;
            g.stroke();
          }
        }
        // 白点
        g.beginPath();
        g.arc(px(0.3127), py(0.329), 3, 0, Math.PI * 2);
        g.fillStyle = "#fff";
        g.fill();
      }

      function sync() {
        const r = state.report;
        const doc = ws.doc;
        srcBox.set(state.space);
        refBox.set(state.ref);
        if (!doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          lines.replaceChildren();
          draw();
          return;
        }
        if (!r) {
          stats.replaceChildren(statRow("提示", "正在算…"));
          return;
        }
        stats.replaceChildren(
          statRow("按哪个空间解释", `${SPACES[state.space].label}${state.auto ? "（按配置）" : "（手选）"}`),
          statRow("判定色域", SPACES[state.ref].label),
          statRow("采样", `${r.pixels} 像素 / ${r.total} 个色度点（步长 ${r.step}）`),
          statRow("在色域内", `${(r.coverage * 100).toFixed(1)}%`),
          statRow("超出色域", `${((1 - r.coverage) * 100).toFixed(1)}%`),
          statRow("最超界", r.worstAmount ? `${(r.worstAmount * 100).toFixed(1)}%` : "无"),
        );
        lines.replaceChildren(
          el("p.hint", { text: verdictOf(r).replace(/\*\*/g, "") }),
          el("p.hint", { text: worstText(r) }),
        );
      }

      async function read() {
        const doc = ws.doc;
        if (!doc) {
          state.report = null;
          sync();
          return;
        }
        if (state.auto && doc.file) {
          try {
            const bytes = new Uint8Array(await doc.file.arrayBuffer());
            const found = locateIcc(bytes);
            if (found) {
              const raw = found.compressed ? await inflateIcc(found.data) : found.data;
              const key = spaceKeyOf(parseIcc(raw));
              if (key) state.space = key;
            }
          } catch {
            // 读不出配置就按 sRGB 处理，不打扰用户
          }
        }
        const k = Math.min(1, 480 / Math.max(doc.width, doc.height));
        const w = Math.max(1, Math.round(doc.width * k));
        const h = Math.max(1, Math.round(doc.height * k));
        const tmp = makeCanvas(w, h);
        const g = ctx2d(tmp);
        g.drawImage(doc.source, 0, 0, w, h);
        const img = g.getImageData(0, 0, w, h);
        state.report = report(img.data, w, h, { space: state.space, ref: state.ref });
        sync();
        draw();
      }

      const pngBtn = primaryBtn("导出这张图", async () => {
        if (!state.report) {
          ws.toast("先选一张图片", { type: "error" });
          return;
        }
        pngBtn.disabled = true;
        try {
          const blob = await encodeCanvas(canvas, { format: opts.format, quality: opts.quality });
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          download(blob, `${base}-gamut.png`);
          ws.status.done(`已导出 ${formatBytes(blob.size)}`);
        } finally {
          pngBtn.disabled = false;
        }
      });

      const txtBtn = ghostBtn("导出读数", () => {
        const r = state.report;
        if (!r) {
          ws.toast("先选一张图片", { type: "error" });
          return;
        }
        const sp = SPACES[state.space].label;
        const rl = SPACES[state.ref].label;
        const out = [
          `文件：${ws.doc.file?.name || "image"}`,
          `尺寸：${ws.doc.width}×${ws.doc.height}（采样 ${r.pixels} 像素）`,
          `按哪个空间解释：${sp}${state.auto ? "（按配置）" : "（手选）"}`,
          `判定色域：${rl}`,
          `色度点：${r.total} 个（步长 ${r.step}）`,
          `在色域内：${(r.coverage * 100).toFixed(2)}%`,
          `超出色域：${((1 - r.coverage) * 100).toFixed(2)}%`,
          `最超界：${r.worstAmount ? `${(r.worstAmount * 100).toFixed(2)}%` : "无"}`,
          "",
          "结论：",
          `- ${verdictOf(r).replace(/\*\*/g, "")}`,
          `- ${worstText(r)}`,
          "",
          "三个色域三角形（xy）：",
          ...["srgb", "p3", "adobe"].map((k2) => `${SPACES[k2].label}: ${triangleOf(SPACES[k2]).map((p) => `(${p[0].toFixed(4)}, ${p[1].toFixed(4)})`).join(" ")}`),
        ];
        const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
        download(new Blob([out.join("\n")], { type: "text/plain;charset=utf-8" }), `${base}-gamut.txt`);
        ws.toast("读数已导出");
      });

      const fmtSeg = formatSeg(["png", "jpeg"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      const quality = slider({
        min: 50, max: 100, step: 1, value: 92, format: (v) => `${v}`,
        onInput: (v) => { opts.quality = v / 100; },
      });
      const qualityField = field("质量", quality.input, quality.out);
      qualityField.hidden = true;

      /** 重新读：改了空间或色域都要重算 */
      function refresh() {
        read();
      }
      const onSpace = () => refresh();
      const off1 = ws.on("load", onSpace);
      const off2 = ws.on("select", onSpace);
      read();

      return {
        nodes: [
          group("按哪个空间解释", srcBox, srcLine, hint("同一个 8 位值，按不同空间解释就是不同的颜色。默认按图里的 ICC 配置判断。")),
          group("判定色域", refBox, hint("虚线是不参与判定的三角形，实线是判定用的。白色描边的点就是超出这个色域的颜色。")),
          group("图", canvas, onlyBox),
          group("统计", stats),
          group("结论", lines),
          group("带走", fmtSeg, qualityField, pngBtn, txtBtn, hint("导出的 PNG 是这张图本身的放大版，可以直接发给别人看。")),
          group(
            "怎么读",
            hint(
              "xy 色度图上，一个点在一个三角形内，就说明那个颜色能被这个色域表示 —— 判定和看图是同一件事，" +
                "这是用 xy 而不是 RGB 立方体的原因。白点在 (0.3127, 0.3290)，三个三角形都是它张开来的。" +
                "画三角形用的是**没做过白点适配**的矩阵（按 D65 算），跟 ICC 里那套适配到 D50 的基色矩阵是两回事 —— " +
                "混用会让三角形歪一点点，而看着不明显的错才是最坏的那种错。" +
                "点的颜色就是它自己的像素颜色，白边表示按当前判定色域算是超界的；点越大说明这个色度上聚集的像素越多。",
            ),
          ),
        ],
        dispose() {
          off1();
          off2();
        },
      };
    },
  };
}

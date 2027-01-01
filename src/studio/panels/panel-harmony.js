// 配色方案：从这张图取一个底色，按经典色彩关系推出一套五色配色。
//
// 为什么要有它：做封面、做海报、给 UI 取色板时，人手上有一个"主角颜色"，
// 但另外四个配什么色是靠感觉试的。这套规则（Itten）不是审美标准，而是"不会翻车"的起点 ——
// 先有个能用的五格，再谈微调。取色面板回答"这张图里有哪几个色"，这里回答"从其中一个出发能配出哪几个色"。
//
// 计算在 OKLCH 里做（见 core/oklch.js）：同样转 30° 色相，HSL 里黄色会突然变暗、蓝色会变亮，
// OKLCH 里明度基本不动，所以推出来的五个色放在一起不会一个跳一个闷。
//
// 除了看和导出，它还能把这一套直接套回图上：写进 ws.gradient（渐变映射的色带）再 commit，
// 所以「配色」到「用色」是一步，而不是抄色值去另一个面板里手输五遍。
// 套用走的是现成的渐变映射通道：一条可撤销的编辑，预览和导出都按它算。

import { el } from "../../ui/dom.js";
import { makeCanvas, ctx2d, encodeCanvas } from "../../core/encode.js";
import { extractPalette, luma } from "../../core/palette.js";
import { RULES, harmony, toCssVars, toJson, toGradientStops } from "../../core/harmony.js";
import { parseHex } from "../../core/oklch.js";
import { download, currentCanvas } from "../workspace.js";
import { field, group, primaryBtn, ghostBtn, statRow, chips, slider, hint } from "../controls.js";

const SAMPLE_EDGE = 360;
const COUNT = 5;

/** 当前图缩到 ≤360px 后的像素（与导出同一套顺序：裁剪、旋转、打码、调色、水印都在里面） */
function samplePixels(ws) {
  const canvas = currentCanvas(ws, SAMPLE_EDGE);
  return ctx2d(canvas).getImageData(0, 0, canvas.width, canvas.height).data;
}

/** 配色板图：五条等宽竖条，下面一条深色标签带，标注角色和色值 */
function swatchCanvas(colors, caption) {
  const w = 200;
  const swatchH = 200;
  const labelH = 62;
  const width = w * colors.length;
  const height = swatchH + labelH;
  const canvas = makeCanvas(width, height);
  const ctx = ctx2d(canvas);

  colors.forEach((c, i) => {
    const x = i * w;
    ctx.fillStyle = c.hex;
    ctx.fillRect(x, 0, w, swatchH);
    // 色值印在色块里（跟着亮度换黑白字），角色名印在下面的深色带上
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = luma(c.hex) > 0.45 ? "rgba(0,0,0,.72)" : "rgba(255,255,255,.9)";
    ctx.font = "600 22px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText(c.hex.toUpperCase(), x + w / 2, swatchH - 26);
  });

  ctx.fillStyle = "#11141b";
  ctx.fillRect(0, swatchH, width, labelH);
  colors.forEach((c, i) => {
    const x = i * w;
    ctx.fillStyle = "rgba(255,255,255,.92)";
    ctx.font = "600 19px system-ui, -apple-system, 'Segoe UI', sans-serif";
    ctx.fillText(c.role, x + w / 2, swatchH + 22);
    ctx.fillStyle = "rgba(255,255,255,.45)";
    ctx.font = "500 14px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText(c.deltaH ? `${c.deltaH > 0 ? "+" : ""}${c.deltaH}°` : "0°", x + w / 2, swatchH + 44);
  });

  if (caption) {
    ctx.textAlign = "left";
    ctx.fillStyle = "rgba(255,255,255,.35)";
    ctx.font = "500 12px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText(caption, 10, height - 8);
  }
  return canvas;
}

export function harmonyPanel(ws) {
  return {
    title: "配色方案",
    desc: "从一个底色推出一套五色配色：互补、邻近、三角、分裂互补、矩形、正方形、单色。点色块复制，可导出配色板和 CSS 变量。",
    build() {
      const opts = { rule: "complement", base: null };

      const baseBar = el("div.harmony-base");
      const swatches = el("div.swatches.harmony-row");
      const stats = el("div.stats");
      const ruleNote = el("p.hint.harmony-note");
      const pickRow = el("div.chips");
      const hexInput = el("input.input.harmony-hex", { type: "text", maxlength: "7", spellcheck: "false", placeholder: "#3b7bbf" });
      const colorInput = el("input.harmony-color", { type: "color", "aria-label": "配色基色", value: "#3b7bbf" });

      let colors = [];
      let sources = [];

      function setBase(hex, fromInput = false) {
        const rgb = parseHex(hex);
        if (!rgb) return;
        const norm = "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("");
        opts.base = norm;
        if (!fromInput) hexInput.value = norm;
        colorInput.value = norm;
        render();
      }

      function render() {
        if (!ws.doc) {
          baseBar.replaceChildren();
          swatches.replaceChildren();
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          ruleNote.textContent = "";
          return;
        }
        if (!opts.base) {
          // 第一次进来：用这张图的主色当底色（"取色"面板算的就是这个）
          try {
            const pal = extractPalette(samplePixels(ws), 6);
            sources = pal;
            opts.base = pal[0]?.hex ?? "#808080";
            hexInput.value = opts.base;
            colorInput.value = opts.base;
          } catch {
            opts.base = "#808080";
          }
        } else if (!sources.length) {
          try { sources = extractPalette(samplePixels(ws), 6); } catch { sources = []; }
        }

        // 顶部：图里的主色（点一下就换底色）
        baseBar.replaceChildren(
          el("span.hb-label", { text: "图里的色" }),
          ...sources.map((c) => {
            const b = el("button.hb-dot", {
              type: "button",
              title: `用 ${c.hex.toUpperCase()} 当底色`,
              style: { background: c.hex },
              "aria-label": `底色 ${c.hex}`,
            });
            b.classList.toggle("is-on", c.hex === opts.base);
            b.addEventListener("click", () => setBase(c.hex));
            return b;
          }),
        );

        colors = harmony(opts.base, opts.rule);
        swatches.replaceChildren(...colors.map((c) => {
          const sw = el("button.swatch", {
            type: "button",
            title: `点击复制 ${c.hex.toUpperCase()}`,
            style: { background: c.hex },
            "aria-label": `${c.role} ${c.hex}`,
          },
            el("span", { text: c.hex.toUpperCase() }),
            el("i.sw-role", { text: c.role }),
          );
          if (luma(c.hex) > 0.45) sw.classList.add("is-light");
          sw.addEventListener("click", async () => {
            try {
              await navigator.clipboard.writeText(c.hex.toUpperCase());
              ws.status.done(`已复制 ${c.hex.toUpperCase()}`);
            } catch {
              ws.toast(`复制失败，色值是 ${c.hex.toUpperCase()}`, { type: "error" });
            }
          });
          return sw;
        }));

        const rule = RULES.find((r) => r.key === opts.rule);
        ruleNote.textContent = rule.note;

        // 色相角：一眼看出这一套在色环上是什么形状
        const hues = colors.map((c) => Math.round(c.oklch.h)).join(" / ");
        stats.replaceChildren(
          statRow("底色", opts.base.toUpperCase()),
          statRow("规则", rule.label),
          statRow("色相", `${hues}°`),
          statRow("最深 / 最浅", `${Math.round(Math.min(...colors.map((c) => c.oklch.L)) * 100)}% / ${Math.round(Math.max(...colors.map((c) => c.oklch.L)) * 100)}%`),
        );
      }

      const ruleChips = chips(RULES.map((r) => [r.key, r.label]), opts.rule, (key) => {
        opts.rule = key;
        render();
      });

      hexInput.addEventListener("change", () => {
        const rgb = parseHex(hexInput.value);
        if (!rgb) {
          hexInput.value = opts.base ?? "";
          ws.toast("色值要写成 #rrggbb", { type: "error" });
          return;
        }
        setBase(hexInput.value, true);
      });
      colorInput.addEventListener("input", () => setBase(colorInput.value, true));

      // 图里一个色都没有时给个能直接用的起点
      for (const [hex, name] of [["#3b7bbf", "蓝"], ["#c0392b", "红"], ["#2e8b57", "绿"], ["#8e44ad", "紫"]]) {
        const b = el("button.hb-dot", { type: "button", title: name, style: { background: hex } });
        b.addEventListener("click", () => setBase(hex));
        pickRow.append(b);
      }

      // ---- 套到图上：把这套色写进渐变映射 ----
      const applyOpts = { mode: "all", blend: 1 };
      const applyState = el("div.stats");

      const modeChips = chips([["all", "五色"], ["duo", "双色调"]], applyOpts.mode, (key) => {
        applyOpts.mode = key;
        syncApply();
      });

      const strength = slider({
        min: 0, max: 100, step: 5, value: 100,
        format: (v) => `${v}%`,
        onInput: (v) => { applyOpts.blend = v / 100; syncApply(); },
      });

      function syncApply() {
        const g = ws.gradient ?? {};
        const n = Array.isArray(g.stops) ? g.stops.length : 0;
        const desc = n < 2 ? "没套用（原图）" : n === 2 ? `双色调 · 强度 ${Math.round((g.blend ?? 1) * 100)}%` : `${n} 色 · 强度 ${Math.round((g.blend ?? 1) * 100)}%`;
        applyState.replaceChildren(
          statRow("当前", desc),
          statRow("将要套用", `${applyOpts.mode === "duo" ? "2 格" : "5 格"} · 强度 ${Math.round(applyOpts.blend * 100)}%`),
        );
      }

      function applyToImage() {
        if (!colors.length) { ws.toast("先选一张图片", { type: "error" }); return; }
        const stops = toGradientStops(colors, applyOpts.mode);
        if (stops.length < 2) { ws.toast("这套颜色还不够两个色", { type: "error" }); return; }
        ws.gradient = { preset: "custom", stops, blend: applyOpts.blend };
        ws.setStepLabel?.("配色方案");
        ws.commit(true);
        ws.render();
        ws.status.done(`已套到图上：${applyOpts.mode === "duo" ? "双色调" : "五色"}`);
        syncApply();
      }

      function restoreImage() {
        if (!ws.doc) return;
        ws.gradient = { preset: "none", stops: null, blend: 1 };
        ws.setStepLabel?.("配色方案");
        ws.commit(true);
        ws.render();
        ws.status.done("已恢复原样（这一步可以撤销）");
        syncApply();
      }

      const out = [
        group("底色", baseBar, el("div.harmony-pick", {}, hexInput, colorInput), pickRow),
        group("关系", ruleChips, ruleNote),
        group("配色", swatches, stats),
        group("套到图上",
          modeChips,
          field("强度", strength.input, strength.out),
          el("div.row.harmony-apply", {},
            primaryBtn("套到图上", applyToImage),
            ghostBtn("恢复原样", restoreImage),
          ),
          applyState,
          hint("套用就是把这套色当成渐变映射的色带（暗部到亮部按明度排），走的是可撤销的编辑；"
            + "「双色调」只取最暗和最亮两格。想细调混合方式，套完再开「渐变映射」面板。"),
        ),
        group("导出",
          el("div.row", {},
            primaryBtn("配色板 PNG", () => {
              if (!colors.length) { ws.toast("先选一张图片", { type: "error" }); return; }
              const canvas = swatchCanvas(colors, `harmony · ${opts.rule} · base ${opts.base}`);
              encodeCanvas(canvas, { format: "png" }).then((blob) => {
                download(blob, `harmony-${opts.base.slice(1)}-${opts.rule}.png`);
                ws.status.done("配色板已导出");
              });
            }),
            ghostBtn("复制 CSS", async () => {
              if (!colors.length) return;
              try {
                await navigator.clipboard.writeText(`:root {\n${toCssVars(colors).split("\n").map((l) => `  ${l}`).join("\n")}\n}`);
                ws.status.done("CSS 变量已复制");
              } catch {
                ws.toast("剪贴板不可用", { type: "error" });
              }
            }),
            ghostBtn("复制 JSON", async () => {
              if (!colors.length) return;
              try {
                await navigator.clipboard.writeText(toJson(colors, { base: opts.base, rule: opts.rule }));
                ws.status.done("JSON 已复制");
              } catch {
                ws.toast("剪贴板不可用", { type: "error" });
              }
            }),
          ),
          hint("配色板是一张 PNG（1000 × 262）：五条色块，标着色值和色相偏移。CSS 变量是 --brand-1…5，可直接粘进样式表。"),
        ),
      ];

      // 只在换图时重算取样；不挂 "preview" —— 拖一个滑杆会打出几十次全图统计，
      // 而配色和"这张图长什么样"只在换图那一刻才变。
      const offLoad = ws.on("load", () => { sources = []; opts.base = null; render(); });
      const offSelect = ws.on("select", () => { sources = []; opts.base = null; render(); });
      // 撤销 / 重做会改 ws.gradient，"当前"那一行得跟着变
      const offHistory = ws.on("history", syncApply);
      render();
      syncApply();

      return {
        nodes: out,
        dispose() {
          offLoad();
          offSelect();
          offHistory();
        },
      };
    },
  };
}

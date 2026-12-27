// 渐变映射：按亮度重新上色。参数存在 ws.gradient 上，预览与导出都读它。

import { el } from "../../ui/dom.js";
import {
  DEFAULT, PRESETS, stopsOf, isIdentity,
  sampleStops, addStop, moveStop, removeStop, setStopColor,
} from "../../core/gradient.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

export function gradientPanel(ws) {
  return {
    title: "渐变映射",
    desc: "把亮度换成颜色：暗部一个色、中间调一个色、亮部一个色。双色调和棕褐都靠它，出来的不是「调亮调暗」。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      const g = ws.gradient;
      const info = el("div.stats");
      // 那条色带：上面画查找表（暗→亮），下面垫一条原图亮度轴做对照
      const strip = el("canvas.strip-pic");

      const presetBox = chips(
        [...PRESETS.map((p) => [p.key, p.label]), ["custom", "自定义"]],
        g.preset,
        (key) => {
          if (key === "custom") {
            // 进自定义：没有色带就先给一条黑白，让人有东西可以拖
            if (!g.stops) g.stops = [[0, [0, 0, 0]], [255, [255, 255, 255]]];
            g.preset = "custom";
          } else {
            g.preset = key;
            g.stops = stopsOf(key);
          }
          sel = -1;
          sync();
          ws.render();
        },
      );

      const blend = slider({
        min: 0, max: 100, value: Math.round(g.blend * 100), format: (v) => `${v}%`,
        onInput: (v) => { g.blend = v / 100; paintStrip(); ws.render(); syncInfo(); },
      });

      // 色带 + 一排色标抓手。抓手画在同一张 canvas 上：DOM 抓手做 5 个就要 5 个绝对定位元素，
      // 拖动时还要同步 transform，反而更啰嗦；画在 canvas 里只需重绘一次。
      const W = 256;
      const BAND = 18;   // 色带高度
      const HB = 16;     // 抓手带高度
      let sel = -1;      // 选中的色标下标（-1 = 没选）
      let drag = -1;     // 正在拖的色标

      function paintStrip() {
        strip.width = W;
        strip.height = BAND + HB;
        const ctx = strip.getContext("2d");
        ctx.clearRect(0, 0, W, BAND + HB);
        if (!g.stops) {
          // 没选预设就画一条黑白渐变，提示"这条轴会被上色"
          const grad = ctx.createLinearGradient(0, 0, W, 0);
          grad.addColorStop(0, "#000");
          grad.addColorStop(1, "#fff");
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, W, BAND);
          ctx.globalAlpha = 0.5;
          ctx.fillStyle = "#8a8f9c";
          ctx.font = "11px sans-serif";
          ctx.fillText("选一个预设，或点「自定义」", 8, 13);
          ctx.globalAlpha = 1;
          return;
        }
        // 直接按 stops 逐列画：不建 256 项表也能画准
        for (let x = 0; x < W; x++) {
          const c = sampleStops(g.stops, (x / (W - 1)) * 255);
          ctx.fillStyle = `rgb(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])})`;
          ctx.fillRect(x, 0, 1, BAND);
        }
        // 抓手：一个小三角 + 色块，选中的加一圈亮边
        g.stops.forEach(([pos, rgb], i) => {
          const x = Math.min(W - 4, Math.max(4, (pos / 255) * (W - 1)));
          ctx.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
          ctx.strokeStyle = i === sel ? "#fff" : "rgba(0,0,0,.55)";
          ctx.lineWidth = i === sel ? 2 : 1;
          ctx.beginPath();
          ctx.moveTo(x, BAND);
          ctx.lineTo(x + 4, BAND + 5);
          ctx.lineTo(x + 3, BAND + HB - 2);
          ctx.lineTo(x - 3, BAND + HB - 2);
          ctx.lineTo(x - 4, BAND + 5);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        });
      }

      /** 指针位置 → 0–255（canvas 是被 CSS 拉伸的，得按 rect 换算） */
      function posOf(e) {
        const rect = strip.getBoundingClientRect();
        const t = (e.clientX - rect.left) / Math.max(1, rect.width);
        return Math.min(255, Math.max(0, t * 255));
      }

      /** 抓手带里离指针最近的那个色标（8px 以内算命中） */
      function hitStop(e) {
        if (!g.stops) return -1;
        const rect = strip.getBoundingClientRect();
        const y = ((e.clientY - rect.top) / Math.max(1, rect.height)) * (BAND + HB);
        if (y < BAND - 2) return -1; // 色带那半边是"加色标"，不是"选抓手"
        const p = posOf(e);
        let best = -1;
        let bestD = 9;
        g.stops.forEach(([pos], i) => {
          const d = Math.abs(pos - p);
          if (d < bestD) { best = i; bestD = d; }
        });
        return best;
      }

      function onDown(e) {
        if (!g.stops) return;
        const hit = hitStop(e);
        if (hit >= 0) {
          sel = drag = hit;
        } else {
          // 点在色带（或抓手的空处）上：在那里插一个色标，插进去时颜色不变，画面不跳
          const at = Math.round(posOf(e));
          g.stops = addStop(g.stops, at);
          g.preset = "custom";
          // 同位置可能有旧色标（排序是稳定的，新加的排在后面），所以取最后一个
          sel = drag = g.stops.map(([p]) => p).lastIndexOf(at);
          ws.render();
        }
        // 合成事件里的 pointerId 可能压根不存在，捕获不到就算了 —— 拖动靠 move 也能走
        try { strip.setPointerCapture?.(e.pointerId); } catch { /* 忽略 */ }
        paintStrip();
        syncSel();
        e.preventDefault();
      }

      function onMove(e) {
        if (drag < 0 || !g.stops) return;
        const next = moveStop(g.stops, drag, posOf(e));
        g.stops = next;
        paintStrip();
        ws.renderSoon?.();
        e.preventDefault();
      }

      function onUp(e) {
        if (drag < 0) return;
        drag = -1;
        try { strip.releasePointerCapture?.(e.pointerId); } catch { /* 忽略 */ }
        ws.render();
        syncSel();
      }

      function onDbl(e) {
        if (!g.stops) return;
        const hit = hitStop(e);
        if (hit < 0) return;
        const next = removeStop(g.stops, hit);
        if (!next) { ws.toast("至少留两个色标", { type: "error", ttl: 2400 }); return; }
        g.stops = next;
        g.preset = "custom";
        sel = -1;
        paintStrip();
        syncSel();
        ws.render();
        e.preventDefault();
      }

      strip.addEventListener("pointerdown", onDown);
      strip.addEventListener("pointermove", onMove);
      strip.addEventListener("pointerup", onUp);
      strip.addEventListener("pointercancel", onUp);
      strip.addEventListener("dblclick", onDbl);

      // 选中色标的两个旋钮：颜色、位置。没选中时整块禁用 —— 不让人对着空气调
      const colorInput = el("input.gstop-color", { type: "color", value: "#000000", disabled: true });
      const posSlider = slider({
        min: 0, max: 255, value: 0, format: (v) => String(v),
        onInput: (v) => {
          if (sel < 0 || !g.stops) return;
          g.stops = moveStop(g.stops, sel, v);
          paintStrip();
          ws.render();
        },
      });
      const delBtn = ghostBtn("删掉这个色标", () => {
        if (sel < 0) return;
        const next = removeStop(g.stops, sel);
        if (!next) { ws.toast("至少留两个色标", { type: "error", ttl: 2400 }); return; }
        g.stops = next;
        g.preset = "custom";
        sel = -1;
        paintStrip();
        syncSel();
        ws.render();
      });
      const selStats = el("div.stats");

      function syncSel() {
        const on = sel >= 0 && Array.isArray(g.stops) && sel < g.stops.length;
        colorInput.disabled = !on;
        posSlider.input.disabled = !on;
        delBtn.disabled = !on || g.stops.length <= 2;
        if (!on) {
          selStats.replaceChildren(statRow("色标", g.stops ? `${g.stops.length} 个 · 点色带上加一个` : "—"));
          return;
        }
        const [pos, rgb] = g.stops[sel];
        const hex = `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
        colorInput.value = hex;
        posSlider.set(pos);
        selStats.replaceChildren(
          statRow("色标", `第 ${sel + 1} / ${g.stops.length} 个 · ${hex} · 亮度 ${pos}`),
          statRow("两头", `${JSON.stringify(g.stops[0][1])} → ${JSON.stringify(g.stops[g.stops.length - 1][1])}`),
        );
      }

      colorInput.addEventListener("input", () => {
        if (sel < 0 || !g.stops) return;
        const v = colorInput.value;
        const rgb = [parseInt(v.slice(1, 3), 16), parseInt(v.slice(3, 5), 16), parseInt(v.slice(5, 7), 16)];
        g.stops = setStopColor(g.stops, sel, rgb);
        paintStrip();
        syncSel();
        ws.render();
      });

      function syncInfo() {
        if (!ws.doc) {
          info.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const name = PRESETS.find((p) => p.key === g.preset)?.label ?? "自定义";
        info.replaceChildren(
          statRow("配色", g.stops ? name : "没有（按原样）"),
          statRow("颜色数", g.stops ? `${g.stops.length} 个色标` : "—"),
          statRow("原图保留", `${Math.round(g.blend * 100)}% 是原图的权重`),
          statRow("输出尺寸", `${ws.preview.out.width} × ${ws.preview.out.height}`),
        );
      }

      function sync() {
        paintStrip();
        presetBox.set(g.preset);
        blend.set(Math.round(g.blend * 100));
        syncInfo();
        syncSel();
      }

      const quality = slider({
        min: 60, max: 95, value: Math.round(opts.quality * 100), format: (v) => `${v}%`,
        onInput: (v) => { opts.quality = v / 100; },
      });
      const qualityField = field("质量", quality.input, quality.out);
      const fmtSeg = formatSeg(["jpeg", "png", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      const resetBtn = ghostBtn("还原", () => {
        g.stops = null;
        g.preset = "none";
        g.blend = 1;
        sync();
        ws.render();
      });

      const exportBtn = primaryBtn("按配色导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(g)) {
          ws.toast("没选配色，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        exportBtn.disabled = true;
        try {
          await ws.export({ ...opts, suffix: "gradient" });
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
          group("配色",
            strip,
            presetBox,
            hint("色带就是这张图接下来的颜色分布：左端给最暗的像素，右端给最亮的。"
              + "点色带任意一处插一个色标，拖着走；双击抓手删掉（两头至少留两个）。"),
            field("选中色标的颜色", colorInput),
            field("亮度位置", posSlider.input, posSlider.out),
            selStats,
            delBtn,
          ),
          group("原图保留", field("混合", blend.input, blend.out), hint("100% 全是配色，30% 是配色与原图的混合 —— 想留住一点原本的颜色就往左拉。")),
          group("输出格式", fmtSeg, qualityField),
          group("尺寸", info),
          group("带走", exportBtn, resetBtn, hint("渐变映射跟调色、曲线一样是全局效果，排在像素链的中段：先降噪调色，再上色。")),
        ],
        dispose() { off1(); off2(); off3(); },
      };
    },
  };
}

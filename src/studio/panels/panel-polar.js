// 极坐标：把画面卷成小行星，或者把它摊平回来。两种模式互为逆变换。
//
// 它换的是「哪块像素算哪个位置」，用完画布的宽高不变，所以不用像裁切那样另开一条
// 渲染路径 —— 直接当滤镜挂在像素链最前面，预览与导出都走同一处。

import { el } from "../../ui/dom.js";
import { DEFAULT, MODES, normalize } from "../../core/polar.js";
import { field, group, seg, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const FORMATS = ["png", "jpeg", "webp"];
const FILLS = [["clear", "留透明"], ["bg", "填底色"]];
const FLIPS = [["ground", "源图底部在圆心"], ["sky", "源图顶部在圆心"]];
const LABEL = new Map(MODES);

export function polarPanel(ws) {
  return {
    title: "极坐标",
    desc: "把横向的画面卷成一个小行星，或者把一圈环摊平成横条。两种方向互为逆变换，来回跑一趟基本能还原。",
    build() {
      const opts = { format: "png", quality: 0.92 };
      let ps = ws.polar;
      let lastColor = ps.bg || "#ffffff";
      const info = el("div.stats");

      const modeSeg = seg(MODES, ps.mode, (key) => {
        ps.mode = key;
        apply();
      });

      const spin = slider({
        min: 0, max: 360, step: 1, value: ps.spin,
        format: (v) => `${v}°`,
        onInput: (v) => { ps.spin = v; apply(); },
      });
      const zoom = slider({
        min: 30, max: 250, step: 5, value: Math.round(ps.zoom * 100),
        format: (v) => `${v}%`,
        onInput: (v) => { ps.zoom = v / 100; apply(); },
      });
      const flipSeg = seg(FLIPS, ps.flip ? "sky" : "ground", (k) => {
        ps.flip = k === "sky";
        apply();
      });

      const color = el("input.color-input", {
        type: "color",
        value: lastColor,
        oninput: () => {
          lastColor = color.value;
          ps.bg = color.value;
          fillSeg.set("bg");
          apply();
        },
      });
      const fillSeg = seg(FILLS, ps.bg ? "bg" : "clear", (k) => {
        ps.bg = k === "clear" ? null : lastColor;
        apply();
      });
      const colorField = field("底色", color);
      const fillHint = hint("圆外那块默认留透明，只有存 PNG、WebP 才留得住；存 JPG 会变成白底。");

      const quality = slider({
        min: 30, max: 95, value: Math.round(opts.quality * 100), format: (v) => `${v}%`,
        onInput: (v) => { opts.quality = v / 100; },
      });
      const qualityField = field("质量", quality.input, quality.out);
      const fmtSeg = formatSeg(FORMATS, opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      function syncSliders() {
        const o = normalize(ps);
        modeSeg.set(o.mode);
        spin.set(o.spin);
        zoom.set(Math.round(o.zoom * 100));
        flipSeg.set(o.flip ? "sky" : "ground");
        fillSeg.set(o.bg ? "bg" : "clear");
        if (o.bg) {
          const hex = `#${o.bg.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
          color.value = hex;
          lastColor = hex;
        }
        colorField.hidden = !o.bg;
        fillHint.hidden = Boolean(o.bg);
        const off = o.mode === "none";
        spin.input.disabled = off;
        zoom.input.disabled = off;
        flipSeg.hidden = off;
      }

      function syncInfo() {
        if (!ws.doc) {
          info.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const o = normalize(ps);
        const off = o.mode === "none";
        const w = ws.preview.out.width;
        const h = ws.preview.out.height;
        const reach = Math.round((Math.min(w, h) / 2) * o.zoom);
        info.replaceChildren(
          statRow("模式", LABEL.get(o.mode) ?? "不换"),
          statRow("接缝", off ? "—" : `从 ${o.spin}° 开始`),
          statRow("半径", off ? "—" : `${reach}px（${o.zoom.toFixed(2)} 倍短边）`),
          statRow("圆心", off ? "—" : o.mode === "planet" ? (o.flip ? "源图顶部" : "源图底部") : (o.flip ? "往外看顶部" : "往外看底部")),
          statRow("输出尺寸", `${w} × ${h}`),
        );
      }

      const exportBtn = primaryBtn("按极坐标导出", async () => {
        if (!ws.doc) return;
        if (ps.mode === "none") {
          ws.toast("还没选变换方式，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        exportBtn.disabled = true;
        try {
          await ws.export({ ...opts, suffix: "polar" });
        } finally {
          exportBtn.disabled = false;
        }
      });

      const resetBtn = ghostBtn("不换", () => {
        Object.assign(ps, { ...DEFAULT });
        apply();
      });

      function apply() {
        syncSliders();
        ws.render();
        syncInfo();
      }

      const onImage = () => {
        ps = ws.polar;
        syncSliders();
        syncInfo();
      };
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", onImage);
      onImage();

      return {
        nodes: [
          group(
            "变换",
            modeSeg,
            hint("「卷成小行星」把横向读成绕圈的角度；「摊平」把它反过来，把绕着中心的环拉成横条。"),
          ),
          group(
            "对齐",
            field("接缝", spin.input, spin.out),
            field("半径", zoom.input, zoom.out),
            flipSeg,
            hint("接缝就是画面左右两端接上的位置，转一转能把它挪到不显眼的地方；半径决定圆占多大，超过 100% 会啃掉边上的像素。"),
          ),
          group("圆外", fillSeg, colorField, fillHint),
          group("输出格式", fmtSeg, qualityField),
          group("结果", info),
          group("带走", exportBtn, resetBtn, hint("卷起来之后画面四角是空的，想填满先把半径调小一点。")),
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

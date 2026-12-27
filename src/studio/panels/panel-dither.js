// 抖动与减色面板：1:1 对照 + 导出时才跑。
//
// 为什么不进实时预览：网点抖动的观感取决于"一个网点和多少个屏幕像素对应"。
// 预览把图缩小后，4×4 的网点会被缩成一层灰 —— 看着像"更细腻了"，
// 实际导出是一颗颗黑白点。所以这里给源图 1:1 的对照窗口：左边原样、右边同尺寸跑过抖动。
//
// 减色到 2 级 + 不抖动是"硬阈值二值化"，色带最明显；换成网点/误差扩散后
// 同样的 2 级能做出层次感。这是这面板存在的唯一理由。

import { el } from "../../ui/dom.js";
import { DEFAULT, MODES, LEVELS, applyDither, paletteSize } from "../../core/dither.js";
import { currentCanvas } from "../workspace.js";
import { field, group, chips, primaryBtn, statRow, hint, formatSeg, slider } from "../controls.js";

// 对照窗口的尺寸（源图像素，1:1）。抖动看的就是"点"的密度，1:1 才有意义。
const CROP_W = 300;
const CROP_H = 200;
// 超过这个边长就只在缩过的图上取对照：几十 MP 的图整张读进内存不值得
const MAX_EDGE = 1600;

export function ditherPanel(ws) {
  return {
    title: "抖动减色",
    desc: "把图压到几级颜色时，直接量化会出色带。抖动把误差摊到邻域，同样几级颜色能做出层次感。",
    build() {
      const opts = { ...DEFAULT, format: "png", quality: 0.92 };
      const stats = el("div.stats");

      const before = el("canvas.denoise-pic", { width: CROP_W, height: CROP_H });
      const after = el("canvas.denoise-pic", { width: CROP_W, height: CROP_H });
      const pair = el("div.denoise-pair", {},
        el("div.denoise-cell", {}, el("div.denoise-cap", { text: "原样" }), before),
        el("div.denoise-cell", {}, el("div.denoise-cap", { text: "抖动后" }), after),
      );

      let source = null; // 当前结果的快照（含其他面板的编辑）

      /** 中心那块 1:1 像素的矩形；图比窗口小就整张。 */
      function cropRect(w, h) {
        return {
          x: Math.max(0, Math.round((w - CROP_W) / 2)),
          y: Math.max(0, Math.round((h - CROP_H) / 2)),
          w: Math.min(CROP_W, w),
          h: Math.min(CROP_H, h),
        };
      }

      function paintPair() {
        const gb = before.getContext("2d");
        const ga = after.getContext("2d");
        gb.clearRect(0, 0, CROP_W, CROP_H);
        ga.clearRect(0, 0, CROP_W, CROP_H);
        if (!source) return;

        const r = cropRect(source.width, source.height);
        gb.drawImage(source, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);

        // 只在这一小块上算：1:1 才看得出网点长什么样，也省得为看一眼等整张图
        const tile = document.createElement("canvas");
        tile.width = r.w;
        tile.height = r.h;
        const tg = tile.getContext("2d");
        tg.drawImage(source, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
        const img = tg.getImageData(0, 0, r.w, r.h);
        applyDither(img.data, r.w, r.h, { mode: opts.mode, levels: opts.levels, strength: opts.strength });
        tg.putImageData(img, 0, 0);
        ga.drawImage(tile, 0, 0);
      }

      function refresh() {
        if (!ws.doc) {
          source = null;
          paintPair();
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        source = currentCanvas(ws, MAX_EDGE);
        paintPair();
        const out = ws.preview?.out;
        const n = paletteSize(opts.levels);
        stats.replaceChildren(
          statRow("每通道", `${Math.min(256, Math.max(2, Math.round(opts.levels)))} 级`),
          statRow("理论色数", n >= 256 ** 3 ? "不限" : `${n.toLocaleString("zh-CN")} 色`),
          statRow("抖动方式", MODES.find((m) => m.key === opts.mode)?.label ?? "不抖"),
          statRow("导出尺寸", out ? `${out.width} × ${out.height}` : `${source?.width ?? 0} × ${source?.height ?? 0}`),
        );
      }

      const levelBox = chips(LEVELS.map(([n, label]) => [String(n), label]), String(opts.levels), (key) => {
        opts.levels = Number(key) || 4;
        refresh();
      });

      const modeBox = chips(MODES.map((m) => [m.key, m.label]), opts.mode, (key) => {
        opts.mode = key;
        refresh();
      });

      const strength = slider({
        min: 0,
        max: 100,
        value: Math.round(opts.strength * 100),
        format: (v) => `${v}%`,
        onInput: (v) => {
          opts.strength = v / 100;
          refresh();
        },
      });
      const strengthField = field("抖动强度", strength.input, strength.out);

      const q = slider({ min: 30, max: 95, value: 92, format: (v) => `${v}%`, onInput: (v) => { opts.quality = v / 100; } });
      const qualityField = field("质量", q.input, q.out);
      const fmtSeg = formatSeg(["png", "jpeg", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      const exportBtn = primaryBtn("抖动并下载", async () => {
        if (!ws.doc) return;
        if (opts.mode === "none" && opts.levels >= 256) {
          ws.toast("既没减色也没抖动，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        const was = exportBtn.textContent;
        exportBtn.disabled = true;
        exportBtn.textContent = "正在算…";
        try {
          // 让出一帧，好让"正在算"真的画出来：误差扩散是同步的，不让就一个字也看不到
          await new Promise((r) => setTimeout(r, 0));
          // ws.export 内部已经负责下载并写状态栏，这里不再自己 download 一次
          await ws.export({
            format: opts.format,
            quality: opts.quality,
            dither: { mode: opts.mode, levels: opts.levels, strength: opts.strength },
            suffix: "dither",
          });
        } catch (err) {
          ws.toast(String(err?.message || err), { type: "error", ttl: 5000 });
        } finally {
          exportBtn.disabled = false;
          exportBtn.textContent = was;
        }
      });

      const onLoad = () => refresh();
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", onLoad);
      // 别的面板改了参数，"原样"那一侧也得跟着变
      const offPreview = ws.on("preview", () => {
        if (!ws.doc) return;
        source = currentCanvas(ws, MAX_EDGE);
        paintPair();
      });

      refresh();

      return {
        nodes: [
          group("对照", pair, hint("两块是同一块源图像素、1:1 显示。网点密度跟显示器像素一一对应，缩略图里看不出效果。")),
          group("每通道几级", levelBox, hint("2 级就是 1-bit（黑白）。减到 4 级以下时，不抖动全是色带。")),
          group("抖动方式", modeBox, hint("网点抖动规律、压缩后体积小；误差扩散更细腻，但会散出孤立点，PNG 更大。")),
          group("强度", strengthField, hint("100% 是标准偏移量；调低更接近硬量化，色带会回来一些。")),
          group("输出格式", fmtSeg, qualityField, hint("抖动后的图别存 JPEG：高频网点会被 JPEG 抹成一片灰，体积还大。PNG 或 WebP 无损最稳。")),
          group("尺寸", stats, exportBtn),
        ],
        dispose() {
          offLoad();
          offSelect();
          offPreview();
          source = null;
        },
      };
    },
  };
}

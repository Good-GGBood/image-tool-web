// 降噪面板：1:1 对照 + 导出时才跑。
// 参数只活在这个面板里，不进工作区状态 —— 它跟分辨率绑死，实时预览给不出真话。
//
// 为什么不进实时预览：中值窗口按"像素"算。预览先把图缩小，缩小本身就是一次低通，
// 噪点早被平均掉了，于是预览里"看起来很干净"，导出却是满屏颗粒。把半径按缩放比折下去
// 又会直接折成 0，等于预览里什么都没发生。所以这里给的是**源图 1:1 的对照窗口**：
// 左边当前结果、右边同样一块像素跑过去噪。点导出才在整张图上跑一遍。

import { el } from "../../ui/dom.js";
import { DEFAULT, medianDenoise } from "../../core/denoise.js";
import { currentCanvas } from "../workspace.js";
import { field, group, chips, primaryBtn, statRow, hint, formatSeg, slider } from "../controls.js";

const LEVELS = [
  ["off", "不去噪", 0],
  ["light", "轻 3×3", 1],
  ["mid", "中 5×5", 2],
  ["heavy", "重 7×7", 3],
];

// 对照窗口的尺寸（源图像素，1:1）。太大一屏放不下，太小看不出颗粒。
const CROP_W = 300;
const CROP_H = 200;
// 超过这个边长就只在缩过的图上取对照：几十 MP 的图整张读进内存不值得
const MAX_EDGE = 1600;

export function denoisePanel(ws) {
  return {
    title: "降噪",
    desc: "高感光拍的照片、转存过几轮的图，满屏孤立亮点。中值去噪把它们当离群值扔掉，硬边不会软。",
    build() {
      const opts = { radius: DEFAULT.radius, format: "jpeg", quality: 0.9 };
      const stats = el("div.stats");

      const before = el("canvas.denoise-pic", { width: CROP_W, height: CROP_H });
      const after = el("canvas.denoise-pic", { width: CROP_W, height: CROP_H });
      const pair = el("div.denoise-pair", {},
        el("div.denoise-cell", {}, el("div.denoise-cap", { text: "原样" }), before),
        el("div.denoise-cell", {}, el("div.denoise-cap", { text: "去噪后" }), after),
      );

      let source = null; // 全分辨率快照（含其他面板的编辑），换图或别的面板动参数时重建

      function snapshot() {
        source = ws.doc ? currentCanvas(ws, MAX_EDGE) : null;
        return source;
      }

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
        if (!opts.radius) {
          ga.drawImage(source, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
          return;
        }

        // 只在这一小块上算：1:1 才看得出真实效果，也省得为看一眼等整张图
        const tile = document.createElement("canvas");
        tile.width = r.w;
        tile.height = r.h;
        const tg = tile.getContext("2d");
        tg.drawImage(source, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
        const img = tg.getImageData(0, 0, r.w, r.h);
        medianDenoise(img.data, r.w, r.h, { radius: opts.radius });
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
        snapshot();
        paintPair();
        const level = LEVELS.find(([, , r]) => r === opts.radius);
        const out = ws.preview?.out;
        const px = source ? source.width * source.height : 0;
        stats.replaceChildren(
          statRow("强度", level ? level[1] : `半径 ${opts.radius}`),
          statRow("对照窗口", `${CROP_W} × ${CROP_H}（源图 1:1）`),
          statRow("导出尺寸", out ? `${out.width} × ${out.height}` : `${source?.width ?? 0} × ${source?.height ?? 0}`),
          ...(opts.radius && px > 4e6 ? [statRow("提示", `${(px / 1e6).toFixed(1)} 百万像素，导出时要算几秒`)] : []),
        );
      }

      const levelBox = chips(LEVELS.map(([key, label]) => [key, label]), "off", (key) => {
        const hit = LEVELS.find(([k]) => k === key);
        opts.radius = hit ? hit[2] : 0;
        refresh();
      });
      levelBox.set(LEVELS.find(([, , r]) => r === opts.radius)?.[0] ?? "off");

      const q = slider({ min: 30, max: 95, value: 90, format: (v) => `${v}%`, onInput: (v) => { opts.quality = v / 100; } });
      const qualityField = field("质量", q.input, q.out);
      const fmtSeg = formatSeg(["jpeg", "png", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      const exportBtn = primaryBtn("去噪并下载", async () => {
        if (!ws.doc) return;
        if (!opts.radius) { ws.toast("先选一档强度", { type: "error" }); return; }
        const was = exportBtn.textContent;
        exportBtn.disabled = true;
        exportBtn.textContent = "正在算…";
        try {
          // 让出一帧，好让"正在算"真的画出来：中值滤波是同步的，不让就一个字符也看不到
          await new Promise((r) => setTimeout(r, 0));
          // ws.export 内部已经负责下载并写状态栏，这里不再自己 download 一次
          await ws.export({
            format: opts.format,
            quality: opts.quality,
            denoise: { radius: opts.radius },
            suffix: "denoise",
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
      // 别的面板改了参数，"原样"那一侧也得跟着变，否则对照的是上一版
      const offPreview = ws.on("preview", () => {
        if (!ws.doc) return;
        snapshot();
        paintPair();
      });

      refresh();

      return {
        nodes: [
          group("对照", pair, hint("两块是同一块源图像素、1:1 显示。缩略图里看不出颗粒，所以用等大对照。")),
          group("强度", levelBox, hint("3×3 治孤立亮点，5×5 治明显颗粒，7×7 连细纹理一起抹平 —— 人脸会变蜡像。")),
          group("输出格式", fmtSeg, qualityField),
          group("尺寸", stats, hint("去噪排在调色、曲线、局部对比、锐化之前：先去灰再谈细节，倒过来锐化只会把噪点放大。"), exportBtn),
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

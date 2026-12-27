// 图片水印：选一张 logo 贴到图上。位置靠预设，尺寸按图宽比例算。

import { el } from "../../ui/dom.js";
import { formatBytes } from "../../core/format.js";
import { releaseSource } from "../../core/decode.js";
import { createImagePicker } from "../../core/image-import.js";
import { PRESETS as STAMP_PRESETS, DEFAULT as STAMP_DEFAULT, stampSize } from "../../core/stamp.js";
import { createExifPanel } from "../../ui/exif-panel.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const FORMATS = ["jpeg", "png", "webp", "avif"];
const MAX_LOGO = 8e6; // logo 只是贴纸，8MP 已经离谱

export function stampPanel(ws) {
  return {
    title: "图片水印",
    desc: "把自己的 logo 贴到图上。尺寸按图宽比例算 —— 大图小图观感一致，平铺就铺满整张。",
    build() {
      const opts = { format: "jpeg", quality: 0.9 };
      const mark = ws.stamp;
      const info = el("div.stats");
      const exif = createExifPanel();

      const picker = createImagePicker();
      const pick = el("input", { type: "file", accept: "image/*", hidden: true });
      const nameLine = el("div.hint", { text: mark.src ? "已经选好了" : "还没选 logo" });

      const presetBox = chips(STAMP_PRESETS.map((p) => [p.key, p.label]), "br", (key) => {
        const p = STAMP_PRESETS.find((x) => x.key === key);
        mark.u = p.u;
        mark.v = p.v;
        mark.tile = p.tile;
        ws.render();
        refresh();
        syncGap();
      });

      const size = slider({
        min: 2, max: 60, step: 1, value: mark.scale * 100,
        format: (v) => `${v}%`,
        onInput: (v) => { mark.scale = v / 100; ws.render(); refresh(); },
      });
      const alpha = slider({
        min: 5, max: 100, value: mark.opacity * 100,
        format: (v) => `${v}%`,
        onInput: (v) => { mark.opacity = v / 100; ws.render(); },
      });
      const angle = slider({
        min: -90, max: 90, step: 5, value: mark.rotate,
        format: (v) => `${v}°`,
        onInput: (v) => { mark.rotate = v; ws.render(); },
      });
      const gap = slider({
        min: 0, max: 200, step: 5, value: mark.gap * 100,
        format: (v) => `${v}%`,
        onInput: (v) => { mark.gap = v / 100; ws.render(); },
      });
      const gapField = field("平铺间距", gap.input, gap.out);

      const q = slider({ min: 30, max: 95, value: 90, format: (v) => `${v}%`, onInput: (v) => { opts.quality = v / 100; } });
      const qualityField = field("质量", q.input, q.out);
      const fmtSeg = formatSeg(FORMATS, opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      function syncGap() {
        gapField.hidden = !mark.tile;
      }

      function refresh() {
        if (!ws.doc) {
          info.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        if (!mark.src) {
          info.replaceChildren(
            statRow("输出尺寸", `${ws.doc.width} × ${ws.doc.height}`),
            statRow("提示", "还没选 logo"),
          );
          return;
        }
        const box = stampSize(mark.src.width, mark.src.height, ws.doc.width, mark);
        info.replaceChildren(
          statRow("输出尺寸", `${ws.doc.width} × ${ws.doc.height}`),
          statRow("logo 原尺寸", `${mark.src.width} × ${mark.src.height}`),
          statRow("贴上去", `${box.width} × ${box.height}`),
          statRow("位置", mark.tile ? "铺满整张" : "按预设"),
        );
      }

      const load = async (file) => {
        if (!file) return;
        if (file.size > 12 * 1024 * 1024) {
          ws.toast("logo 太大，换一张小一点的", { type: "error" });
          return;
        }
        ws.status.show("正在读 logo…");
        try {
          const img = await picker.read(file);
          if (!img) { ws.status.done(); return; }
          if (img.width * img.height > MAX_LOGO) {
            releaseSource(img.source);
            ws.toast("logo 这张图太大了，换一张小一点的", { type: "error" });
            ws.status.error("logo 太大");
            return;
          }
          // 换 logo 时把上一张放掉，ImageBitmap 不释放会一直占显存
          if (mark.src && mark.src !== ws.doc?.source) releaseSource(mark.src);
          mark.src = img.source;
          nameLine.textContent = `${file.name} · ${img.width} × ${img.height}`;
          ws.render();
          refresh();
          ws.status.done("logo 已就位");
          syncGap();
        } catch (err) {
          ws.toast(`读不了这张 logo：${err.message || err}`, { type: "error" });
          ws.status.error("logo 读取失败");
        }
      };

      pick.addEventListener("change", () => { load(pick.files[0]); pick.value = ""; });
      const pickBtn = ghostBtn("选一张 logo", () => pick.click());
      pickBtn.disabled = !ws.doc;
      const clearBtn = ghostBtn("去掉 logo", () => {
        picker.cancel();
        if (mark.src) releaseSource(mark.src);
        mark.src = null;
        nameLine.textContent = "还没选 logo";
        ws.render();
        refresh();
      });

      const exportBtn = primaryBtn("贴好并下载", () => {
        if (!mark.src) {
          ws.toast("先选一张 logo", { type: "error" });
          return;
        }
        ws.export({ format: opts.format, quality: opts.quality, suffix: "stamp" });
      });

      const onLoad = () => { exif.show(ws.doc.file); refresh(); syncGap(); };
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", onLoad);

      if (ws.doc) onLoad();
      else refresh();

      return {
        nodes: [
          group("文件", exif.node),
          group("logo", pick, pickBtn, clearBtn, nameLine, hint("PNG 透明底的 logo 效果最好。logo 只存在内存里，刷新页面就没了。")),
          group("位置", presetBox, hint("平铺时会忽略预设位置，按旋转后的角度铺满整张图。")),
          group(
            "样式",
            field("大小", size.input, size.out),
            field("透明度", alpha.input, alpha.out),
            field("角度", angle.input, angle.out),
            gapField,
          ),
          group("输出格式", fmtSeg, qualityField),
          group("尺寸", info, exportBtn),
        ],
        dispose() {
          exif.clear();
          picker.cancel();
          offLoad();
          offSelect();
        },
      };
    },
  };
}

// 色调匹配：把参考图的分布套到当前图上。
//
// 这里只从参考图里取一份统计（每通道 256 箱直方图 + 均值方差），参考图本身不进状态 ——
// 一张 4000×3000 的图存下来是 48MB，而 3×256 个箱子足够把分布还原，还能进撤销栈。
// 所以选完参考图就把 ImageBitmap 放掉，只留缩略图上那点像素。

import { el } from "../../ui/dom.js";
import { formatBytes } from "../../core/format.js";
import { makeCanvas, ctx2d } from "../../core/encode.js";
import { releaseSource } from "../../core/decode.js";
import { createImagePicker } from "../../core/image-import.js";
import { MODES, readRef, isIdentity, normalize } from "../../core/colormatch.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const FORMATS = ["jpeg", "png", "webp", "avif"];
const THUMB = 236;
const THUMB_H = 132;
const MAX_BYTES = 30 * 1024 * 1024;

export function colormatchPanel(ws) {
  return {
    title: "色调匹配",
    desc: "把另一张图的调子套过来：按分布对齐能连亮暗层次一起对上，按均值方差只靠拢平均亮度与反差。",
    build() {
      let cm = ws.colormatch;
      let refMeta = null;
      let fmt = "jpeg";
      let quality = 0.9;

      const stats = el("div.stats");
      const thumb = el("canvas.thumb-pic", { width: THUMB, height: THUMB_H });
      const thumbLine = el("div.hint", { text: "还没选参考图" });
      const picker = createImagePicker();
      const pick = el("input", { type: "file", accept: "image/*", hidden: true });

      const modeBox = chips(MODES, cm.mode, (key) => {
        cm.mode = key;
        apply();
      });

      const strength = slider({
        min: 0, max: 100, step: 1, value: cm.strength,
        format: (v) => (v === 0 ? "原样" : `${v}%`),
        onInput: (v) => { cm.strength = v; apply(); },
      });

      const qualitySlider = slider({
        min: 30, max: 95, step: 1, value: 90,
        format: (v) => `${v}%`,
        onInput: (v) => { quality = v / 100; },
      });
      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);
      const formatBox = formatSeg(FORMATS, fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });

      function syncControls() {
        modeBox.set(cm.mode);
        strength.set(cm.strength);
      }

      function paintThumb() {
        const ctx = ctx2d(thumb);
        ctx.clearRect(0, 0, THUMB, THUMB_H);
        const ref = cm.ref;
        if (!ref || !refMeta) {
          ctx.fillStyle = "rgba(255,255,255,.06)";
          ctx.fillRect(0, 0, THUMB, THUMB_H);
          ctx.fillStyle = "rgba(255,255,255,.45)";
          ctx.font = "12px system-ui, sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText("没有参考图", THUMB / 2, THUMB_H / 2);
          return;
        }
        // 缩略图按分布重画：拿参考直方图还原成一条灰阶带，一眼能看出偏暗还是偏亮、反差多大。
        // 不存原图像素，就用三张直方图的红通道当参考画，绿蓝只在下面各占一条细线。
        for (let c = 0; c < 3; c += 1) {
          const y0 = c === 0 ? 0 : THUMB_H * (c === 1 ? 0.66 : 0.8);
          const hgt = c === 0 ? THUMB_H * 0.66 : THUMB_H * 0.18;
          let max = 1;
          for (let v = 0; v < 256; v += 1) max = Math.max(max, ref.hist[c][v]);
          ctx.beginPath();
          for (let v = 0; v < 256; v += 1) {
            const x = (v / 255) * THUMB;
            const y = y0 + hgt - (ref.hist[c][v] / max) * hgt * 0.92;
            if (v === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = ["#ff6b5a", "#5fd0b4", "#6aa8ff"][c];
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }
        ctx.strokeStyle = "rgba(255,255,255,.14)";
        ctx.lineWidth = 1;
        ctx.strokeRect(0.5, 0.5, THUMB - 1, THUMB_H - 1);
      }

      function syncInfo() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const out = ws.preview?.out ?? { width: 0, height: 0 };
        const o = normalize(cm);
        const rows = [
          statRow("参考图", cm.ref && refMeta ? `${refMeta.width} × ${refMeta.height}` : "还没选"),
          statRow("对齐方式", MODES.find(([k]) => k === o.mode)?.[1] ?? o.mode),
          statRow("强度", `${o.strength}%`),
          statRow("输出尺寸", `${out.width} × ${out.height}`),
        ];
        if (cm.ref) {
          const m = cm.ref.mean.map((v) => Math.round(v)).join(" / ");
          const s = cm.ref.std.map((v) => Math.round(v)).join(" / ");
          rows.push(statRow("参考均值 R/G/B", m));
          rows.push(statRow("参考标准差", s));
        }
        stats.replaceChildren(...rows);
      }

      function apply() {
        ws.render();
        paintThumb();
        syncInfo();
      }

      const load = async (file) => {
        if (!file) return;
        if (file.size > MAX_BYTES) {
          ws.toast("参考图太大了，换一张小一点的", { type: "error" });
          return;
        }
        ws.status.show("正在读参考图…");
        try {
          const img = await picker.read(file);
          if (!img) { ws.status.done(); return; }
          let ref;
          try {
            const work = makeCanvas(THUMB, THUMB_H);
            const ctx = ctx2d(work);
            const k = Math.max(THUMB / img.width, THUMB_H / img.height);
            const dw = img.width * k;
            const dh = img.height * k;
            ctx.drawImage(img.source, (THUMB - dw) / 2, (THUMB_H - dh) / 2, dw, dh);
            ref = readRef(ctx.getImageData(0, 0, THUMB, THUMB_H).data, THUMB, THUMB_H);
          } finally {
            releaseSource(img.source);
          }
          if (!ref) {
            ws.toast("这张图里没有能用的像素", { type: "error" });
            ws.status.error("参考图是空的");
            return;
          }
          cm.ref = ref;
          refMeta = { width: img.width, height: img.height, name: file.name };
          // 默认给 70%：满强度容易把傍晚的暖调洗成参考图的中午
          if (cm.strength === 0) cm.strength = 70;
          thumbLine.textContent = `${file.name} · ${formatBytes(file.size)}`;
          ws.status.done("参考图已读入");
          syncControls();
          apply();
        } catch (err) {
          ws.toast(`读不了这张图：${err.message || err}`, { type: "error" });
          ws.status.error("参考图读取失败");
        }
      };

      pick.addEventListener("change", () => {
        load(pick.files[0]);
        pick.value = "";
      });

      const pickBtn = ghostBtn("选参考图", () => pick.click());
      pickBtn.disabled = !ws.doc;
      const clearBtn = ghostBtn("去掉参考图", () => {
        picker.cancel();
        cm.ref = null;
        cm.strength = 0;
        refMeta = null;
        thumbLine.textContent = "还没选参考图";
        syncControls();
        apply();
      });

      const exportBtn = primaryBtn("按参考图导出", () => {
        if (!ws.doc) return;
        if (!cm.ref) {
          ws.toast("先选一张参考图", { type: "error" });
          return;
        }
        if (isIdentity(cm)) {
          ws.toast("强度是 0，等于没匹配，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        ws.export({ format: fmt, quality, suffix: "match" });
      });

      const onImage = () => {
        cm = ws.colormatch;
        syncControls();
        paintThumb();
        syncInfo();
      };
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", onImage);

      syncControls();
      paintThumb();
      syncInfo();

      return {
        nodes: [
          group("参考图", thumb, thumbLine, pick, pickBtn, clearBtn,
            hint("参考图只用来量分布，不参与合成：存下来的是每通道 256 箱直方图，三张加起来三 KB。")),
          group("怎么对齐", modeBox,
            hint("按分布对齐会连亮部、暗部的层次一起搬过来；按均值方差只把平均亮度和反差挪过去，直方图形状不动。")),
          group("强度", field("混合", strength.input, strength.out),
            hint("满强度等于完全照参考图重新分配亮度，通常过头。六到八成之间最像「同一天同一台机器拍的」。")),
          group("输出", formatBox, qualityField),
          group("结果", stats),
          group("带走", exportBtn,
            hint("匹配只改颜色分布，不动构图与像素位置。想连构图一起照搬，用平台尺寸包或内容识别缩放。")),
        ],
        dispose() {
          picker.cancel();
          off1();
          off2();
          off3();
        },
      };
    },
  };
}

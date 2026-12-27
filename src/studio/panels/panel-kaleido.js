// 万花筒：把图切成若干扇区绕圈铺开，做成对称花纹。
// 输出是正方形（对称花样铺在长方形画布上会被拉变形），所以跟拉直、镜面倒影一样走 drawCustom 自绘。

import { el } from "../../ui/dom.js";
import { makeCanvas, encodeCanvas } from "../../core/encode.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import {
  DEFAULT,
  MAX_SECTORS,
  MAX_ZOOM,
  MIN_SECTORS,
  MIN_ZOOM,
  drawKaleidoscope,
  isIdentity,
  kaleidoSize,
  normalize,
} from "../../core/kaleidoscope.js";
import { field, group, slider, seg, formatSeg, chips, primaryBtn, ghostBtn, hint, statRow } from "../controls.js";
import { currentCanvas, download } from "../workspace.js";

const PREVIEW_EDGE = 1200;
const EXT = { png: "png", jpeg: "jpg", webp: "webp" };
const PRESETS = [
  { key: "six", label: "六瓣", sectors: 6, zoom: 1, rotate: 0, mirror: true },
  { key: "eight", label: "八瓣", sectors: 8, zoom: 1, rotate: 0, mirror: true },
  { key: "twelve", label: "十二瓣", sectors: 12, zoom: 1, rotate: 0, mirror: true },
  { key: "close", label: "特写", sectors: 6, zoom: 2.2, rotate: 15, mirror: true },
  { key: "split", label: "不镜像", sectors: 10, zoom: 1, rotate: 0, mirror: false },
];

export function kaleidoPanel(ws) {
  return {
    title: "万花筒",
    desc: "把画面切成几瓣绕中心铺开，做成对称的花纹。瓣数越多越碎，镜像关掉就成风车。",
    build() {
      const opts = {
        sectors: ws.kaleido.sectors || 6,
        zoom: ws.kaleido.zoom,
        rotate: ws.kaleido.rotate,
        mirror: ws.kaleido.mirror,
        format: "jpeg",
        quality: 0.92,
      };

      const stats = el("div.stats");
      const secSlider = slider({
        min: MIN_SECTORS,
        max: MAX_SECTORS,
        step: 1,
        value: opts.sectors,
        format: (v) => `${v} 瓣`,
        onInput: (v) => { opts.sectors = v; presetBox.set(null); refresh(); },
      });
      const zoomSlider = slider({
        min: Math.round(MIN_ZOOM * 100),
        max: Math.round(MAX_ZOOM * 100),
        step: 5,
        value: Math.round(opts.zoom * 100),
        format: (v) => `${v}%`,
        onInput: (v) => { opts.zoom = v / 100; presetBox.set(null); refresh(); },
      });
      const rotSlider = slider({
        min: 0,
        max: 359,
        step: 1,
        value: Math.round(opts.rotate),
        format: (v) => `${v}°`,
        onInput: (v) => { opts.rotate = v; presetBox.set(null); refresh(); },
      });
      const mirrorSeg = seg(
        [[true, "镜像"], [false, "不镜像"]],
        opts.mirror,
        (v) => { opts.mirror = v; presetBox.set(null); refresh(); },
      );

      const presetBox = chips(PRESETS.map((p) => [p.key, p.label]), "six", (key) => {
        const p = PRESETS.find((x) => x.key === key);
        if (!p) return;
        opts.sectors = p.sectors;
        opts.zoom = p.zoom;
        opts.rotate = p.rotate;
        opts.mirror = p.mirror;
        secSlider.set(p.sectors);
        zoomSlider.set(Math.round(p.zoom * 100));
        rotSlider.set(p.rotate);
        mirrorSeg.set(p.mirror);
        refresh();
      });

      const quality = slider({
        min: 60,
        max: 95,
        step: 1,
        value: Math.round(opts.quality * 100),
        format: (v) => `${v}%`,
        onInput: (v) => { opts.quality = v / 100; },
      });
      const qualityField = field("质量", quality.input, quality.out);
      const fmtSeg = formatSeg(["jpeg", "png", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
        refresh();
      });

      function refresh() {
        // 面板参数就是工作区状态：撤销/重做要靠它
        ws.kaleido.sectors = opts.sectors;
        ws.kaleido.zoom = opts.zoom;
        ws.kaleido.rotate = opts.rotate;
        ws.kaleido.mirror = opts.mirror;

        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          ws.render();
          return;
        }
        const src = currentCanvas(ws);
        const size = kaleidoSize(src.width, src.height, opts);
        stats.replaceChildren(
          statRow("输出尺寸", `${size.width} × ${size.height}`),
          statRow("瓣数", `${opts.sectors} 瓣`),
          statRow("对称轴", `${opts.mirror ? opts.sectors * 2 : opts.sectors} 条`),
          statRow("取样", `原图放大 ${Math.round(opts.zoom * 100)}%`),
        );
        ws.render();
      }

      ws.drawCustom = () => {
        if (!ws.doc) return;
        const src = currentCanvas(ws, PREVIEW_EDGE);
        const size = kaleidoSize(src.width, src.height, opts);
        const boxW = Math.max(80, ws.stage.clientWidth - 40);
        const boxH = Math.max(80, ws.stage.clientHeight - 40);
        const k = Math.min(1, boxW / size.width, boxH / size.height);
        const c = ws.canvas;
        c.width = Math.max(1, Math.round(size.width * k));
        c.height = Math.max(1, Math.round(size.height * k));
        c.style.width = `${c.width}px`;
        c.style.height = `${c.height}px`;
        drawKaleidoscope(c.getContext("2d"), src, c.width, c.height, opts);
        ws.preview = {
          width: c.width,
          height: c.height,
          out: { width: size.width, height: size.height },
          scale: c.width / size.width,
        };
      };

      const saveBtn = primaryBtn("生成并下载", async () => {
        if (!ws.doc) return;
        if (isIdentity(opts)) {
          ws.toast("瓣数是 0，和直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        const was = saveBtn.textContent;
        saveBtn.disabled = true;
        saveBtn.textContent = "正在生成…";
        ws.status.show("正在生成万花筒…");
        try {
          const src = currentCanvas(ws);
          const size = kaleidoSize(src.width, src.height, opts);
          const canvas = makeCanvas(size.width, size.height);
          drawKaleidoscope(canvas.getContext("2d"), src, size.width, size.height, opts);
          const blob = await encodeCanvas(canvas, { format: opts.format, quality: opts.quality });
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          download(blob, `${base}-kaleido.${EXT[opts.format] || "png"}`);
          ws.status.done(`已导出 ${size.width} × ${size.height} · ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.toast(`生成失败：${err.message}`, { type: "error" });
          ws.status.error("生成失败");
        } finally {
          saveBtn.disabled = false;
          saveBtn.textContent = was;
        }
      });

      const resetBtn = ghostBtn("回到六瓣", () => {
        const d = normalize({ ...DEFAULT, sectors: 6 });
        opts.sectors = 6;
        opts.zoom = d.zoom;
        opts.rotate = d.rotate;
        opts.mirror = d.mirror;
        secSlider.set(6);
        zoomSlider.set(Math.round(d.zoom * 100));
        rotSlider.set(d.rotate);
        mirrorSeg.set(d.mirror);
        presetBox.set("six");
        refresh();
      });

      const onImage = () => refresh();
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", onImage);
      refresh();

      return {
        nodes: [
          group("形状", field("瓣数", secSlider.input, secSlider.out), presetBox,
            hint("瓣数越多越碎。镜像打开时相邻两瓣互为倒影，花纹连得上；关掉就成了风车。")),
          group("取样", field("大小", zoomSlider.input, zoomSlider.out)),
          group("角度", field("旋转", rotSlider.input, rotSlider.out)),
          group("对称", mirrorSeg),
          group("输出", fmtSeg, qualityField),
          group("尺寸", stats),
          group("带走", saveBtn, resetBtn, hint("出来是正方形 —— 对称花样铺在长方形上会被拉变形，所以边长取短边。")),
        ],
        dispose() {
          off1();
          off2();
          off3();
          ws.drawCustom = null;
          ws.render();
        },
      };
    },
  };
}

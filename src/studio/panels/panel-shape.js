// 形状裁切：把画面剪成圆形、星形这些轮廓，边上能虚，剪掉的地方填底色或留透明。

import { el } from "../../ui/dom.js";
import { DEFAULT, SHAPES, normalize } from "../../core/shape.js";
import { field, group, chips, slider, seg, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const FORMATS = ["png", "jpeg", "webp"];
const FILLS = [["bg", "填底色"], ["clear", "留透明"]];
const LABEL = new Map(SHAPES);

export function shapePanel(ws) {
  return {
    title: "形状裁切",
    desc: "把画面剪成圆形、圆角矩形、星形这些轮廓。剪掉的地方可以填底色，也可以留透明（存 PNG 或 WebP 才留得住）。",
    build() {
      const opts = { format: "png", quality: 0.92 };
      let sh = ws.shape;
      // 留透明时把上次的色值记住，切回填底色还能用
      let lastColor = sh.background || DEFAULT.background;
      const info = el("div.stats");

      const shapeBox = chips(SHAPES, sh.shape, (key) => {
        sh.shape = key;
        apply();
      });

      const radius = slider({
        min: 0, max: 50, step: 1, value: sh.radius,
        format: (v) => (v === 0 ? "直角" : `圆角 ${v}%`),
        onInput: (v) => { sh.radius = v; apply(); },
      });
      const points = slider({
        min: 3, max: 12, step: 1, value: sh.points,
        format: (v) => `${v} 个尖`,
        onInput: (v) => { sh.points = v; apply(); },
      });
      const inner = slider({
        min: 10, max: 90, step: 1, value: sh.inner,
        format: (v) => `谷到尖 ${v}%`,
        onInput: (v) => { sh.inner = v; apply(); },
      });
      const feather = slider({
        min: 0, max: 40, step: 1, value: sh.feather,
        format: (v) => (v === 0 ? "硬边" : `虚 ${v}`),
        onInput: (v) => { sh.feather = v; apply(); },
      });

      const color = el("input.color-input", {
        type: "color", "aria-label": "自定义裁切底色",
        value: sh.background || lastColor,
        oninput: () => {
          lastColor = color.value;
          sh.background = color.value;
          fillSeg.set("bg");
          apply();
        },
      });
      const fillSeg = seg(FILLS, sh.background ? "bg" : "clear", (k) => {
        sh.background = k === "clear" ? null : lastColor;
        apply();
      });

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
        const o = normalize(sh);
        shapeBox.set(o.shape);
        radius.set(o.radius);
        points.set(o.points);
        inner.set(o.inner);
        feather.set(o.feather);
        fillSeg.set(o.background ? "bg" : "clear");
        if (o.background) {
          color.value = o.background;
          lastColor = o.background;
        }
        color.disabled = !o.background;
      }

      function syncInfo() {
        if (!ws.doc) {
          info.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const o = normalize(sh);
        const off = o.shape === "none";
        const uses = o.shape === "rounded" ? "圆角" : o.shape === "star" ? "星尖与内径" : o.shape === "squircle" ? "只按方框拉满" : "只按短边内接";
        info.replaceChildren(
          statRow("形状", LABEL.get(o.shape) ?? "不裁"),
          statRow("参数", off ? "—" : `按${uses}`),
          statRow("边缘", off ? "—" : o.feather === 0 ? "硬边（没有过渡）" : `往外虚 ${o.feather}`),
          statRow("剪掉的地方", off ? "—" : o.background ? `填 ${o.background}` : "留透明"),
          statRow("输出尺寸", `${ws.preview.out.width} × ${ws.preview.out.height}`),
        );
      }

      const exportBtn = primaryBtn("按轮廓导出", async () => {
        if (!ws.doc) return;
        if (sh.shape === "none") {
          ws.toast("还没选形状，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        exportBtn.disabled = true;
        try {
          await ws.export({ ...opts, suffix: "shape" });
        } finally {
          exportBtn.disabled = false;
        }
      });

      const resetBtn = ghostBtn("不裁", () => {
        Object.assign(sh, { ...DEFAULT });
        apply();
      });

      function apply() {
        syncSliders();
        ws.render();
        syncInfo();
      }

      const onImage = () => {
        sh = ws.shape;
        syncSliders();
        syncInfo();
      };
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", onImage);
      onImage();

      return {
        nodes: [
          group("形状", shapeBox, hint("圆形、星形这些都是按短边内接的，宽图两边会被剪掉；圆角矩形和超椭圆按整幅画框来，四个角才切得整齐。")),
          group(
            "轮廓参数",
            field("圆角", radius.input, radius.out),
            field("星尖", points.input, points.out),
            field("内径", inner.input, inner.out),
            hint("圆角只对「圆角矩形」有用；星尖与内径只对「星形」有用；其它形状这两组不起作用。"),
          ),
          group("边缘", field("羽化", feather.input, feather.out), hint("羽化越大，边上那一圈越软，往轮廓里外各摊一半。")),
          group(
            "剪掉的地方",
            fillSeg,
            color,
            hint("留透明只有存 PNG、WebP 才保得住；存 JPG 的话透明处会变成白底。"),
          ),
          group("输出格式", fmtSeg, qualityField),
          group("结果", info),
          group("带走", exportBtn, resetBtn, hint("轮廓只改画面边界，不动图片本身的像素。")),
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

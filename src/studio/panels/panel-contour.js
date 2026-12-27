// 等高线地形图：把明暗当海拔，切出等间隔的线，再分层设色 + 山体阴影。
// 它不是「滤镜」而是一张重画的图：原来的照片只剩下「哪里高、哪里低」这一件事。

import { DEFAULT, MAX_LEVELS, MAX_SMOOTH, MIN_LEVELS, contourMap, isIdentity, normalize } from "../../core/contour.js";
import { el } from "../../ui/dom.js";
import { field, group, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const W = 260;
const H = 176;
const DEMO = { ...DEFAULT, amount: 100 };

/** 小样用的底图：一条山脊 + 一个山头 + 一片缓坡平地，够看出等高线的疏密与设色 */
function paintSource() {
  const c = el("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d");
  const img = ctx.createImageData(W, H);
  const d = img.data;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = x / (W - 1);
      const v = y / (H - 1);
      // 一条斜着走的山脊：离山脊线越远越低
      const ridge = 1 - Math.min(1, Math.abs(v - (0.3 + u * 0.42)) * 2.4);
      // 左上角一个山头
      const peak = Math.max(0, 1 - Math.hypot(u - 0.22, v - 0.24) * 2.1);
      // 右下角一片平地
      const flat = Math.max(0, 1 - Math.hypot(u - 0.86, v - 0.86) * 3.2);
      let h = 0.16 + ridge * 0.62 + Math.pow(peak, 0.7) * 0.5 - flat * 0.1;
      h = Math.min(1, Math.max(0, h));
      // 一点点起伏噪声，线才不会像尺子画出来的
      h += (Math.sin(u * 31 + v * 17) + Math.sin(u * 11 - v * 27)) * 0.008;
      const g = Math.round(20 + h * 225);
      const p = (y * W + x) * 4;
      d[p] = g;
      d[p + 1] = g;
      d[p + 2] = g;
      d[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** 左右分屏：左原图，右地形图。两边取同一块源像素，只差这一个效果 */
function paintSample(canvas, source, o) {
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, W, H);
  const half = W >> 1;
  ctx.drawImage(source, 0, 0, half, H, 0, 0, half, H);
  const buf = ctx.getImageData(0, 0, half, H);
  contourMap(buf.data, half, H, o);
  ctx.putImageData(buf, half, 0);
  ctx.fillStyle = "rgba(246,248,252,0.9)";
  ctx.fillRect(half - 1, 0, 2, H);
  ctx.font = "11px system-ui, sans-serif";
  ctx.fillStyle = "rgba(255,255,255,0.72)";
  ctx.fillText("原图", 8, H - 9);
  ctx.fillText("地形图", half + 8, H - 9);
}

export function contourPanel(ws) {
  return {
    title: "等高线地形图",
    desc: "把明暗当海拔：等间隔切出等高线，按高度分层设色，再加一层山体阴影。风光照、航拍、微观纹理都能变成地图。",
    build() {
      let ct = { ...ws.contour };
      let fmt = "png";
      let source = paintSource();

      const sample = el("canvas.px-pic");
      sample.width = W;
      sample.height = H;

      const amountSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: ct.amount,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          ct.amount = v;
          apply();
        },
      });

      const levelSlider = slider({
        min: MIN_LEVELS,
        max: MAX_LEVELS,
        step: 1,
        value: ct.levels,
        format: (v) => `${v} 层`,
        onInput: (v) => {
          ct.levels = v;
          apply();
        },
      });

      const widthSlider = slider({
        min: 0.5,
        max: 4,
        step: 0.5,
        value: ct.width,
        format: (v) => (v <= 0.5 ? "一像素细线" : `${v} 像素`),
        onInput: (v) => {
          ct.width = v;
          apply();
        },
      });

      const tintSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: ct.tint,
        format: (v) => (v === 0 ? "只画线，不改色" : `${v}%`),
        onInput: (v) => {
          ct.tint = v;
          apply();
        },
      });

      const shadeSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: ct.shade,
        format: (v) => (v === 0 ? "不要阴影" : `${v}%`),
        onInput: (v) => {
          ct.shade = v;
          apply();
        },
      });

      const smoothSlider = slider({
        min: 0,
        max: MAX_SMOOTH,
        step: 1,
        value: ct.smooth,
        format: (v) => (v === 0 ? "不糊（噪点会切出碎线）" : `先糊 ${v} 像素`),
        onInput: (v) => {
          ct.smooth = v;
          apply();
        },
      });

      const formatBox = formatSeg(["png", "jpeg", "webp"], fmt, (f) => {
        fmt = f;
      });

      const info = el("div.stats");

      const exportBtn = primaryBtn("这样导出", () => {
        if (isIdentity(ct)) {
          ws.toast("强度是 0，导出还是原来那张图");
          return;
        }
        ws.export({ format: fmt, quality: 0.92, suffix: "contour" });
      });

      const resetBtn = ghostBtn("恢复原样", () => {
        ct = { ...DEFAULT };
        syncSliders();
        apply();
      });

      // 拿一张缩到长边 640 的采样图：只为了数线有多密、海拔范围多宽
      function samplePlane() {
        const doc = ws.doc;
        if (!doc) return null;
        const k = Math.min(1, 640 / Math.max(doc.width, doc.height));
        const w = Math.max(1, Math.round(doc.width * k));
        const h = Math.max(1, Math.round(doc.height * k));
        const c = el("canvas");
        c.width = w;
        c.height = h;
        const ctx = c.getContext("2d");
        ctx.drawImage(doc.source, 0, 0, w, h);
        return { data: ctx.getImageData(0, 0, w, h).data, width: w, height: h };
      }

      // 线占多少：这个数太大会糊成一片，太小又看不出是地形
      function lineShare() {
        const plane = samplePlane();
        if (!plane) return null;
        const res = contourMap(plane.data, plane.width, plane.height, { ...normalize(ct), amount: 100 });
        const total = plane.width * plane.height;
        return { share: total ? res.lines / total : 0, lines: res.lines, levels: res.levels };
      }

      function syncSliders() {
        amountSlider.set(ct.amount);
        levelSlider.set(ct.levels);
        widthSlider.set(ct.width);
        tintSlider.set(ct.tint);
        shadeSlider.set(ct.shade);
        smoothSlider.set(ct.smooth);
      }

      function syncInfo() {
        const o = normalize(ct);
        const active = !isIdentity(ct);
        paintSample(sample, source, active ? o : DEMO);
        const m = lineShare();
        info.replaceChildren(
          statRow("状态", active ? `切成地形图 ${o.amount}%` : "未改动"),
          statRow("等高线", `${o.levels} 层`),
          statRow("线宽", o.width <= 0.5 ? "一像素" : `${o.width} 像素`),
          statRow("分层设色", o.tint === 0 ? "不上色，只画线" : `${o.tint}%`),
          statRow("线占画面", m ? `${(m.share * 100).toFixed(1)}%（${m.lines} 个像素）` : "载入图后算"),
          statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "还没有图"),
        );
      }

      function apply() {
        ws.contour = { ...ct };
        syncInfo();
        ws.render();
      }

      function onImage() {
        ct = { ...ws.contour };
        source = paintSource();
        syncSliders();
        syncInfo();
      }

      const offLoad = ws.on("load", onImage);
      const offSelect = ws.on("select", onImage);
      const offHistory = ws.on("history", onImage);

      syncSliders();
      syncInfo();

      return {
        nodes: [
          group(
            "小样",
            sample,
            hint("左边原图，右边地形图。等高线只在海拔跨过整数层的地方出现，所以平地上一条线也没有 —— 那是正常的。"),
          ),
          group("强度", amountSlider.input, amountSlider.out),
          group(
            "等高线",
            field("层数", levelSlider.input, levelSlider.out),
            field("线宽", widthSlider.input, widthSlider.out),
            hint("层数越多线越密。线宽超过一像素时会向两边各摊开，别调太粗，否则整片山坡糊成黑块。"),
          ),
          group(
            "设色与阴影",
            field("分层设色", tintSlider.input, tintSlider.out),
            field("山体阴影", shadeSlider.input, shadeSlider.out),
            hint("设色把低处涂蓝、高处涂白，中间过草绿与土黄；阴影按坡面朝向算，光源一律来自左上。"),
          ),
          group(
            "平滑",
            smoothSlider.input,
            smoothSlider.out,
            hint("照片的噪点会被当成一格一格的假海拔，切出一地碎线。先糊几像素再切，线才连得起来。"),
          ),
          group("输出格式", formatBox, hint("默认 PNG：等高线是一像素细线，JPEG 会在斜线上糊出彩边。")),
          group("结果", info),
          group("带走", exportBtn, resetBtn),
        ],
        dispose() {
          offLoad();
          offSelect();
          offHistory();
        },
      };
    },
  };
}

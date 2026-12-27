import {
  normalMap,
  DEFAULT,
  normalize,
  isIdentity,
  radiusOf,
  slopeOf,
  MAX_BLUR,
} from "../../core/normalmap.js";
import { field, group, slider, chips, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";
import { el } from "../../ui/dom.js";

const W = 260;
const H = 176;
const DEMO = { ...DEFAULT, amount: 100 };

// 小样：一块「有所有常见起伏」的浮雕面 —— 两个球、一道斜脊、一个方台，
// 外加极淡的噪点（真实照片都有，正好检验「先糊一遍」有没有起效）。
function paintSource() {
  const canvas = el("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  const img = ctx.createImageData(W, H);
  const d = img.data;
  let seed = 17;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4;
      let v = 96;
      // 大球（左上）
      const dx1 = x - 74;
      const dy1 = y - 62;
      const r1 = Math.sqrt(dx1 * dx1 + dy1 * dy1);
      if (r1 < 42) v = 96 + Math.sqrt(Math.max(0, 42 * 42 - r1 * r1)) * 2.6;
      // 小球（右下）
      const dx2 = x - 196;
      const dy2 = y - 118;
      const r2 = Math.sqrt(dx2 * dx2 + dy2 * dy2);
      if (r2 < 30) v = Math.max(v, 88 + Math.sqrt(Math.max(0, 30 * 30 - r2 * r2)) * 3.1);
      // 方台（右上）
      if (x > 148 && x < 232 && y > 34 && y < 74) v = 214;
      // 斜脊
      const ridge = y - (150 - x * 0.34);
      if (Math.abs(ridge) < 15) v = Math.max(v, 60 + Math.sqrt(Math.max(0, 225 - ridge * ridge)) * 5.2);
      // 一点噪点，模拟真实照片
      v += (rnd() - 0.5) * 7;
      d[p] = v;
      d[p + 1] = v;
      d[p + 2] = v;
      d[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

// 小样：左半原图，右半法线图。法线图颜色本来就怪，所以中缝要留白，别让人以为是原图变色了。
function paintSample(canvas, source, o) {
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, W, H);
  const half = W >> 1;
  ctx.drawImage(source, 0, 0, half, H, 0, 0, half, H);
  const buf = ctx.getImageData(0, 0, half, H);
  normalMap(buf.data, half, H, o);
  ctx.putImageData(buf, half, 0);
  ctx.fillStyle = "rgba(246,248,252,0.9)";
  ctx.fillRect(half - 1, 0, 2, H);
  ctx.font = "11px system-ui, sans-serif";
  ctx.fillStyle = "rgba(255,255,255,0.7)";
  ctx.fillText("原图", 8, H - 9);
  ctx.fillText("法线图", half + 8, H - 9);
}

export function normalmapPanel(ws) {
  return {
    title: "法线图",
    desc: "把照片的明暗起伏变成三维渲染器能用的法线贴图：R/G 记坡度方向，B 记坡度陡不陡，可以直接贴到模型上当凹凸。",
    build() {
      let nm = { ...ws.normalmap };
      let fmt = "png";
      let source = paintSource();

      const sample = el("canvas.px-pic");
      sample.width = W;
      sample.height = H;

      const amountSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: nm.amount,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          nm.amount = v;
          apply();
        },
      });

      const blurSlider = slider({
        min: 1,
        max: MAX_BLUR,
        step: 1,
        value: nm.blur,
        format: (v) => `${radiusOf(v, W, H)} 像素`,
        onInput: (v) => {
          nm.blur = v;
          apply();
        },
      });

      const heightSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: nm.height,
        format: (v) => `×${slopeOf(v).toFixed(2)}`,
        onInput: (v) => {
          nm.height = v;
          apply();
        },
      });

      const flipBox = chips(
        [
          [0, "不翻"],
          [1, "上下翻"],
        ],
        nm.flip,
        (v) => {
          nm.flip = Number(v);
          apply();
        },
      );

      const formatBox = formatSeg(["png", "jpeg", "webp"], fmt, (f) => {
        fmt = f;
      });

      const info = el("div.stats");

      const exportBtn = primaryBtn("这样导出", () => {
        if (isIdentity(nm)) {
          ws.toast("强度是 0，还是原来那张图，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality: 0.92, suffix: "normalmap" });
      });

      const resetBtn = ghostBtn("恢复原样", () => {
        nm = { ...DEFAULT };
        syncSliders();
        apply();
      });

      // 取一份处理前的像素：把当前图缩到长边 640，够量坡度又不至于慢
      function samplePlane() {
        const doc = ws.doc;
        if (!doc) return null;
        const maxEdge = 640;
        const k = Math.min(1, maxEdge / Math.max(doc.width, doc.height));
        const w = Math.max(1, Math.round(doc.width * k));
        const h = Math.max(1, Math.round(doc.height * k));
        const c = el("canvas");
        c.width = w;
        c.height = h;
        const ctx = c.getContext("2d");
        ctx.drawImage(doc.source, 0, 0, w, h);
        const img = ctx.getImageData(0, 0, w, h);
        return { data: img.data, width: w, height: h };
      }

      // 「平」指法线几乎正朝上：蓝通道接近 255、红绿都接近 128
      function flatShare(d) {
        let flat = 0;
        let total = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] === 0) continue;
          total += 1;
          if (Math.abs(d[i] - 128) <= 6 && Math.abs(d[i + 1] - 128) <= 6) flat += 1;
        }
        return total ? flat / total : 0;
      }

      function syncSliders() {
        amountSlider.set(nm.amount);
        blurSlider.set(nm.blur);
        heightSlider.set(nm.height);
        flipBox.set(nm.flip);
      }

      function syncInfo() {
        const o = normalize(nm);
        const active = !isIdentity(nm);
        paintSample(sample, source, active ? o : DEMO);
        const rows = [
          statRow("状态", active ? `转法线 ${o.amount}%` : "未改动"),
          statRow("平滑半径", `${radiusOf(o.blur, W, H)} 像素（小样；大图按短边等比）`),
          statRow("起伏高度", `×${slopeOf(o.height).toFixed(2)}`),
          statRow("上下翻", o.flip === 1 ? "已翻（DirectX 约定）" : "不翻（OpenGL 约定）"),
          statRow("这张图", "载入后看看平坦处占多少"),
          statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "还没有图"),
        ];
        info.replaceChildren(...rows);
      }

      function measure() {
        if (!ws.doc) return;
        const plane = samplePlane();
        if (!plane) return;
        const copy = plane.data.slice();
        normalMap(copy, plane.width, plane.height, { ...normalize(nm), amount: 100 });
        const share = Math.round(flatShare(copy) * 100);
        const rows = info.children;
        if (rows[4]) {
          rows[4].lastChild.textContent =
            share >= 85
              ? `平坦处占 ${share}%，这张图起伏很少，可以调高「起伏高度」`
              : `平坦处占 ${share}%，其余都是坡`;
        }
      }

      function apply() {
        ws.normalmap = { ...nm };
        syncInfo();
        measure();
        ws.render();
      }

      function onImage() {
        nm = { ...ws.normalmap };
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
            hint("左边原图，右边法线图。法线图不是「效果」，它是数据：平坦处是 (128,128,255)，坡往哪边倒，R/G 就往哪边偏。"),
          ),
          group("强度", amountSlider.input, amountSlider.out),
          group(
            "平滑半径",
            blurSlider.input,
            blurSlider.out,
            hint("照片的噪点会被当成满屏的假凹凸，所以先糊一遍再算坡度。半径越大越只看大起伏，细节越少。"),
          ),
          group(
            "起伏高度",
            heightSlider.input,
            heightSlider.out,
            hint("管坡有多陡。渲染器默认按「明暗差就是高度差」来用，照片上普通的明暗过渡已经足够，调太高会出现满脸麻点。"),
          ),
          group(
            "绿通道方向",
            flipBox,
            hint("OpenGL 系的渲染器把绿通道朝上算，DirectX 系朝下。贴上去凹凸看着反了，就换一个再来。"),
          ),
          group("输出格式", formatBox, hint("默认 PNG：法线分量是有损压缩的重灾区，JPEG 会把坡抹出彩边。")),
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

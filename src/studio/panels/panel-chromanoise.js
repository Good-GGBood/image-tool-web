import {
  chromaDenoise,
  DEFAULT,
  normalize,
  isIdentity,
  radiusPx,
  epsFor,
} from "../../core/chromanoise.js";
import { field, group, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";
import { el } from "../../ui/dom.js";

const W = 260;
const H = 176;
const DEMO = { ...DEFAULT, amount: 100 };

const lumaOf = (d, p) => 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];

// 数「色度离群」的像素：|r−y| + |b−y| 超过 18 就认为这个像素的色不正常
function blotches(d, w, h) {
  let n = 0;
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    if (d[p + 3] === 0) continue;
    const y = lumaOf(d, p);
    if (Math.abs(d[p] - y) + Math.abs(d[p + 2] - y) > 18) n += 1;
  }
  return n;
}

// 小样：夜色灰墙 + 暖色招牌 + 一排窗格，叠上成团的色噪（亮度守恒，只抖颜色）
function paintSource() {
  const canvas = el("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  const img = ctx.createImageData(W, H);
  const d = img.data;
  let seed = 91;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const blobs = [];
  for (let i = 0; i < 90; i++) {
    blobs.push({ x: rnd() * W, y: rnd() * H, r: 3 + rnd() * 7, s: rnd() < 0.5 ? -1 : 1 });
  }
  for (let y = 0; y < H; y++) {
    for (let xx = 0; xx < W; xx++) {
      const p = (y * W + xx) * 4;
      let r = 62;
      let g = 66;
      let b = 78;
      if (xx > 150 && xx < 236 && y > 26 && y < 74) {
        r = 205;
        g = 138;
        b = 62;
      }
      if (xx < 130 && xx > 14 && y > 96 && y < 158 && xx % 30 > 4 && y % 26 > 4) {
        r = 132;
        g = 128;
        b = 96;
      }
      let a = 0;
      for (let i = 0; i < blobs.length; i++) {
        const dx = xx - blobs[i].x;
        const dy = y - blobs[i].y;
        const q = 1 - Math.sqrt(dx * dx + dy * dy) / blobs[i].r;
        if (q > 0) a += blobs[i].s * 26 * q;
      }
      d[p] = r + a;
      d[p + 1] = g - (a * (0.299 + 0.114)) / 0.587;
      d[p + 2] = b + a;
      d[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function paintSample(canvas, source, o) {
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, W, H);
  const half = W >> 1;
  ctx.drawImage(source, 0, 0, half, H, 0, 0, half, H);
  const buf = ctx.getImageData(0, 0, half, H);
  chromaDenoise(buf.data, half, H, o);
  ctx.putImageData(buf, half, 0);
  ctx.fillStyle = "rgba(246,248,252,0.85)";
  ctx.fillRect(half - 1, 0, 2, H);
  ctx.font = "11px system-ui, sans-serif";
  ctx.fillStyle = "rgba(255,255,255,0.7)";
  ctx.fillText("原图", 8, H - 9);
  ctx.fillText("降色噪", half + 8, H - 9);
}

export function chromanoisePanel(ws) {
  return {
    title: "色度降噪",
    desc: "高感光度拍的夜景、暗部里成团的彩色斑：只糊色差，亮度结构一个数不改，字和轮廓都不软。",
    build() {
      let cn = { ...ws.chromanoise };
      let fmt = "jpeg";
      let quality = 0.92;
      let source = paintSource();

      const sample = el("canvas.px-pic");
      sample.width = W;
      sample.height = H;

      const amountSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: cn.amount,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          cn.amount = v;
          apply();
        },
      });

      const radiusSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: cn.radius,
        format: (v) => `${radiusPx(v, W, H)} 像素`,
        onInput: (v) => {
          cn.radius = v;
          apply();
        },
      });

      const edgeSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: cn.edge,
        format: (v) => (v >= 90 ? "几乎不保边" : v <= 10 ? "只糊最平的" : `ε ${Math.round(epsFor(v))}`),
        onInput: (v) => {
          cn.edge = v;
          apply();
        },
      });

      const lumaSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: cn.luma,
        format: (v) => (v === 0 ? "只动色" : `${v}%`),
        onInput: (v) => {
          cn.luma = v;
          apply();
        },
      });

      const qualitySlider = slider({
        min: 30,
        max: 95,
        step: 1,
        value: quality * 100,
        format: (v) => `${v}%`,
        onInput: (v) => {
          quality = v / 100;
        },
      });

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);
      qualityField.hidden = fmt === "png";

      const formatBox = formatSeg(["jpeg", "png", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });

      const info = el("div.stats");

      const exportBtn = primaryBtn("这样导出", () => {
        if (isIdentity(cn)) {
          ws.toast("强度是 0，一点色噪都没压，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "chromanoise" });
      });

      const resetBtn = ghostBtn("恢复原样", () => {
        cn = { ...DEFAULT };
        syncSliders();
        apply();
      });

      const guessBtn = ghostBtn("估一个半径", () => {
        if (!ws.doc) {
          ws.toast("先载入一张图");
          return;
        }
        const plane = samplePlane();
        if (!plane) return;
        const base = blotches(plane.data, plane.width, plane.height);
        let best = 20;
        let bestGain = -1;
        for (const r of [20, 40, 60, 80]) {
          const copy = plane.data.slice();
          chromaDenoise(copy, plane.width, plane.height, { ...normalize(cn), amount: 100, radius: r, luma: 0 });
          const left = blotches(copy, plane.width, plane.height);
          const gain = base > 0 ? (base - left) / base : 0;
          if (gain > bestGain) {
            bestGain = gain;
            best = r;
          }
        }
        cn.radius = best;
        syncSliders();
        apply();
        ws.toast(`半径定在 ${best}%，再大也压不出更多了`);
      });

      // 取一份「处理前」的像素：把当前图按强度 0 画到离屏画布上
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

      function syncSliders() {
        amountSlider.set(cn.amount);
        radiusSlider.set(cn.radius);
        edgeSlider.set(cn.edge);
        lumaSlider.set(cn.luma);
      }

      function syncInfo() {
        const o = normalize(cn);
        const active = !isIdentity(cn);
        paintSample(sample, source, active ? o : DEMO);
        const px = radiusPx(o.radius, W, H);
        const rows = [
          statRow("状态", active ? `压色噪 ${o.amount}%${o.luma > 0 ? ` / 亮度 ${o.luma}%` : ""}` : "未改动"),
          statRow("取样半径", `${px} 像素（小样；大图按短边等比）`),
          statRow("保边", o.edge >= 90 ? "几乎不保边" : o.edge <= 10 ? "只糊最平的" : `ε ${Math.round(epsFor(o.edge))}`),
          statRow("顺带降亮度", o.luma === 0 ? "不动（只糊颜色）" : `${o.luma}%`),
          statRow("这张图", "点「估一个半径」看看"),
          statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "还没有图"),
        ];
        info.replaceChildren(...rows);
      }

      function measure() {
        if (!ws.doc) return;
        const plane = samplePlane();
        if (!plane) return;
        const before = blotches(plane.data, plane.width, plane.height);
        if (before === 0) {
          const rows = info.children;
          if (rows[4]) rows[4].lastChild.textContent = "几乎找不到成团的彩斑（这张图本来就很干净）";
          return;
        }
        const copy = plane.data.slice();
        chromaDenoise(copy, plane.width, plane.height, { ...normalize(cn), amount: 100, luma: 0 });
        const after = blotches(copy, plane.width, plane.height);
        const drop = Math.round((1 - after / before) * 100);
        const rows = info.children;
        if (rows[4]) rows[4].lastChild.textContent = `彩斑像素 ≈ ${before} 个，强度拉满能压掉 ${drop}%`;
      }

      function apply() {
        ws.chromanoise = { ...cn };
        syncInfo();
        measure();
        ws.render();
      }

      function onImage() {
        cn = { ...ws.chromanoise };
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
            hint("左边原样，右边降过色噪。色噪是「亮度一样、颜色在抖」的斑点，所以只糊颜色不动亮度，字与轮廓不会被磨软。"),
          ),
          group("强度", amountSlider.input, amountSlider.out),
          group(
            "取样半径",
            radiusSlider.input,
            radiusSlider.out,
            hint("色斑团有多大就取多大。一团色噪通常有 6–14 像素，比这更小的半径压不掉，太大的半径会让相邻的不同颜色互相串。"),
          ),
          group(
            "保边",
            edgeSlider.input,
            edgeSlider.out,
            hint("向导是图像自己的亮度：亮度一变的地方（字、线、发丝）滤波自动收手。越往右越保边，留下的色噪也越多。"),
          ),
          group(
            "顺带降亮度噪",
            lumaSlider.input,
            lumaSlider.out,
            hint("只糊颜色时，亮度里的噪点还在，会显得「干净但沙」。这一项单独控制亮度去噪量，0 就是一点不碰。"),
          ),
          group("输出格式", formatBox, qualityField),
          group("结果", info),
          group("带走", exportBtn, resetBtn, guessBtn),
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

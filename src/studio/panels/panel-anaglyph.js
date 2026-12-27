// 红蓝立体：一张平面图拆成左右两份，红分量往一只眼、青分量往另一只眼，水平错开一段叠回去。
// 戴上红青眼镜就能看出立体。位移由亮度当深度算，所以亮的地方浮起来、暗的地方沉下去。

import { DEFAULT, MAX_AMOUNT, MAX_BLUR, MIN_BLUR, MODES, anaglyph, focusOf, isIdentity, normalize, radiusOf } from "../../core/anaglyph.js";
import { el } from "../../ui/dom.js";
import { field, group, slider, chips, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const W = 260;
const H = 176;
const DEMO = { ...DEFAULT, amount: 18, depth: 80 };

/** 小样底图：前景一块亮牌子、背景一片渐变、两侧各一条暗柱 —— 亮暗差足够大才看得出起伏 */
function paintSource() {
  const c = el("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d");
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, "#4a5a70");
  sky.addColorStop(0.62, "#8d7f6a");
  sky.addColorStop(1, "#3b3630");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);
  // 两侧暗柱：远处
  ctx.fillStyle = "rgba(28,30,36,0.92)";
  ctx.fillRect(0, 40, 26, H - 40);
  ctx.fillRect(W - 26, 52, 26, H - 52);
  // 中间亮牌子：近处
  const plate = ctx.createLinearGradient(0, 58, 0, 130);
  plate.addColorStop(0, "#f6f0e2");
  plate.addColorStop(1, "#d9c9a8");
  ctx.fillStyle = plate;
  ctx.beginPath();
  ctx.ellipse(W * 0.5, 96, 54, 38, 0, 0, Math.PI * 2);
  ctx.fill();
  // 一串小球，走不同的深度
  for (let i = 0; i < 5; i++) {
    const t = i / 4;
    ctx.fillStyle = `rgb(${Math.round(240 - t * 130)},${Math.round(210 - t * 120)},${Math.round(180 - t * 110)})`;
    ctx.beginPath();
    ctx.arc(44 + t * (W - 88), 150 - Math.sin(t * Math.PI) * 26, 9 - t * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  return c;
}

/** 左右分屏：左原图，右立体。两边取同一块源像素，只差这一个效果 */
function paintSample(canvas, source, o) {
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, W, H);
  const half = W >> 1;
  ctx.drawImage(source, 0, 0, half, H, 0, 0, half, H);
  const buf = ctx.getImageData(0, 0, half, H);
  anaglyph(buf.data, half, H, o);
  ctx.putImageData(buf, half, 0);
  ctx.fillStyle = "rgba(246,248,252,0.9)";
  ctx.fillRect(half - 1, 0, 2, H);
  ctx.font = "11px system-ui, sans-serif";
  ctx.fillStyle = "rgba(255,255,255,0.72)";
  ctx.fillText("原图", 8, H - 9);
  ctx.fillText("红青", half + 8, H - 9);
}

const MODE_NOTE = {
  redcyan: "红青：左眼红、右眼青。最通用，彩色图上颜色还原最准。",
  redblue: "红蓝：蓝代替了青的绿，颜色偏得更多，但红蓝镜片最容易找到。",
  greenmagenta: "绿品红：对红绿色弱的人更友好，代价是整体偏绿。",
};

export function anaglyphPanel(ws) {
  return {
    title: "红蓝立体",
    desc: "把一张平面图拆成两只眼睛看的两份，按亮度当深度左右错开。戴上红青眼镜，亮的地方浮起来、暗的地方沉下去。",
    build() {
      let ag = { ...ws.anaglyph };
      let fmt = "png";
      let source = paintSource();

      const sample = el("canvas.px-pic");
      sample.width = W;
      sample.height = H;

      const amountSlider = slider({
        min: 0,
        max: MAX_AMOUNT,
        step: 1,
        value: ag.amount,
        format: (v) => (v === 0 ? "不动" : `错开 ${v} 像素`),
        onInput: (v) => {
          ag.amount = v;
          apply();
        },
      });

      const depthSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: ag.depth,
        format: (v) => (v === 0 ? "全在一个平面上" : `${v}%`),
        onInput: (v) => {
          ag.depth = v;
          apply();
        },
      });

      const focusSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: ag.focus,
        format: (v) => `亮度 ${Math.round(focusOf(v))} 处不位移`,
        onInput: (v) => {
          ag.focus = v;
          apply();
        },
      });

      const blurSlider = slider({
        min: MIN_BLUR,
        max: MAX_BLUR,
        step: 1,
        value: ag.blur,
        format: (v) => (v === 0 ? "不糊（噪点会抖）" : `先糊 ${v}%`),
        onInput: (v) => {
          ag.blur = v;
          apply();
        },
      });

      const modeBox = chips(MODES, ag.mode, (key) => {
        ag.mode = key;
        syncMode();
        apply();
      });

      const flipBox = chips(
        [
          [0, "亮处在前"],
          [1, "暗处在前"],
        ],
        ag.flip,
        (v) => {
          ag.flip = v;
          apply();
        },
      );

      const formatBox = formatSeg(["png", "jpeg", "webp"], fmt, (f) => {
        fmt = f;
      });

      const info = el("div.stats");
      const noteEl = el("p.muted");

      const exportBtn = primaryBtn("这样导出", () => {
        if (isIdentity(ag)) {
          ws.toast("错开是 0，导出来跟原图一样");
          return;
        }
        ws.export({ format: fmt, quality: 0.94, suffix: "anaglyph" });
      });

      const resetBtn = ghostBtn("恢复原样", () => {
        ag = { ...DEFAULT };
        syncSliders();
        syncMode();
        apply();
      });

      // 拿一张缩到长边 640 的采样图：算错开后的色差有多大，判断眼镜吃不吃得住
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

      // 数「红青分离」的像素：红蓝差超过 40 的位置就是戴上眼镜会有重影的地方
      function measure() {
        const plane = samplePlane();
        if (!plane) return null;
        const res = anaglyph(plane.data, plane.width, plane.height, { ...normalize(ag), amount: Math.max(6, ag.amount) });
        const total = plane.width * plane.height;
        let split = 0;
        let peak = 0;
        for (let i = 0; i < plane.data.length; i += 4) {
          const d = Math.abs(plane.data[i] - plane.data[i + 2]);
          if (d > 40) split++;
          if (d > peak) peak = d;
        }
        // 位移量按真实尺寸算
        const shift = Math.round((Math.max(6, ag.amount) / 1000) * Math.min(plane.width, plane.height));
        return { split, total, peak, shift };
      }

      function syncSliders() {
        amountSlider.set(ag.amount);
        depthSlider.set(ag.depth);
        focusSlider.set(ag.focus);
        blurSlider.set(ag.blur);
        flipBox.set(ag.flip);
      }

      function syncMode() {
        modeBox.set(ag.mode);
        noteEl.textContent = MODE_NOTE[ag.mode] ?? "";
      }


      function syncInfo() {
        const o = normalize(ag);
        const active = !isIdentity(ag);
        paintSample(sample, source, active ? o : DEMO);
        const m = measure();
        info.replaceChildren(
          statRow("状态", active ? `错开 ${o.amount} 像素` : "未改动"),
          statRow("分色", MODES.find(([k]) => k === o.mode)?.[1] ?? o.mode),
          statRow("深度", o.depth === 0 ? "全在一个平面上" : `${o.depth}%（亮处${o.flip ? "往后" : "往前"}）`),
          statRow("零点", `亮度 ${Math.round(focusOf(o.focus))} 附近不动`),
          statRow("先糊", o.blur === 0 ? "不糊" : `${radiusOf(o.blur, W, H)} 像素`),
          statRow("重影", m ? `${((m.split / m.total) * 100).toFixed(1)}% 的像素分开（峰值 ${m.peak}），图上约 ${m.shift} 像素` : "载入图后算"),
          statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "还没有图"),
        );
      }

      function apply() {
        ws.anaglyph = { ...ag };
        syncInfo();
        ws.render();
      }

      function onImage() {
        ag = { ...ws.anaglyph };
        source = paintSource();
        syncSliders();
        syncMode();
        syncInfo();
      }

      const offLoad = ws.on("load", onImage);
      const offSelect = ws.on("select", onImage);
      const offHistory = ws.on("history", onImage);

      syncSliders();
      syncMode();
      syncInfo();

      return {
        nodes: [
          group(
            "小样",
            sample,
            hint("左边原图，右边立体。要拿红青眼镜看，屏幕上直接看只是一片彩色重影 —— 那是正常的。"),
          ),
          group("错开多少", amountSlider.input, amountSlider.out, hint("小图上几像素就够，大图按短边等比放大。错开太多会晕，太少看不出立体。")),
          group(
            "深度",
            field("起伏", depthSlider.input, depthSlider.out),
            field("零点", focusSlider.input, focusSlider.out),
            hint("亮度当深度：以零点为分界，比它亮的往前、比它暗的往后。零点调到哪里，哪里重重合、不动。"),
          ),
          group(
            "分色",
            modeBox,
            noteEl,
            flipBox,
            hint("翻过来会让原本凹下去的地方凸起来 —— 拿不准的时候两种都看看，哪边看着舒服就用哪边。"),
          ),
          group("先糊", blurSlider.input, blurSlider.out, hint("照片的噪点会被当成一格一格的假深度，先糊几像素，起伏才连成片。")),
          group("格式", formatBox, hint("默认 PNG：JPEG 的色度下采样会把红青边界糊在一起，戴上眼镜就串色。")),
          group("导出", exportBtn, resetBtn),
          info,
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

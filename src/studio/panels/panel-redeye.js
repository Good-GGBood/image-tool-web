import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { DEFAULT, PRESETS, detectRedeye, isIdentity, keyOf, normalize, redeye } from "../../core/redeye.js";

const SAMPLE = 236;
const SAMPLE_H = 132;
const HALF = SAMPLE >> 1;
const DEMO = { amount: 86, tolerance: 34 };

// 小样是「同一张脸画两遍」：左半不动、右半修过。
// 半幅里放一只眼，两半拼起来正好是一对眼睛 —— 这样左右两半内容完全一致，
// 差别只可能来自修正本身。
// 眼白给到 236 左右、红瞳给到 [200,40,46]：红瞳比眼白暗得多，但红通道比绿蓝高得多，
// 检测判的就是这个差，所以小样必须照真瞳孔的明暗关系画。
const EYE = { cx: HALF * 0.5, cy: 60, r: 13 };

/** 画半幅脸，返回半幅像素（宽 HALF）。 */
function paintFace() {
  const d = new Uint8ClampedArray(HALF * SAMPLE_H * 4);
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < HALF; x++) {
      const i = (y * HALF + x) * 4;
      const across = x / (HALF - 1);
      let r = 226 - across * 16;
      let g = 186 - across * 12;
      let b = 168 - across * 9;
      const dx = x - EYE.cx;
      const dy = (y - EYE.cy) * 1.15;
      const dd = Math.hypot(dx, dy);
      // 眼白：横向拉长成杏仁形，纵向压到 1.75 倍半径以内
      if (dd <= EYE.r * 1.62 && Math.abs(dx) <= EYE.r * 2.3) {
        r = 238;
        g = 236;
        b = 232;
      }
      if (dd <= EYE.r) {
        if (dd <= EYE.r * 0.62) {
          r = 200;
          g = 40;
          b = 46;
        } else {
          r = 96;
          g = 74;
          b = 60;
        }
      }
      // 上眼睑的一道暗边，给眼睛一点立体感
      const lidY = y - (EYE.cy - EYE.r * 1.9);
      if (Math.abs(dx) < EYE.r * 2.1 && lidY >= 0 && lidY < 3) {
        r *= 0.8;
        g *= 0.8;
        b *= 0.8;
      }
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  return d;
}

/** 把半幅贴到画布的第 k 半（0 左 1 右）。 */
function blit(d, half, k) {
  const off = k * HALF;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < HALF; x++) {
      const from = (y * HALF + x) * 4;
      const to = (y * SAMPLE + off + x) * 4;
      d[to] = half[from];
      d[to + 1] = half[from + 1];
      d[to + 2] = half[from + 2];
    }
  }
}

/** 按当前设置把右半修一遍。空态用 DEMO 演示，但不写进状态。 */
function paintSample(canvas, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const img = ctx.createImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  blit(d, paintFace(), 0);
  const right = paintFace();
  redeye(right, HALF, SAMPLE_H, isIdentity(o) ? DEMO : o);
  blit(d, right, 1);
  for (let y = 0; y < SAMPLE_H; y++) {
    const i = (y * SAMPLE + HALF) * 4;
    d[i] = 250;
    d[i + 1] = 250;
    d[i + 2] = 250;
  }
  ctx.putImageData(img, 0, 0);
}

export function redeyePanel(ws) {
  return {
    title: "红眼修正",
    desc: "把闪光灯打在视网膜上反回来的那块红压掉：只认又红又小又成团的块，红衣服和口红不会被误伤。",
    build() {
      let cfg = { ...ws.redeye };
      let fmt = "jpeg";
      let quality = 0.92;

      const sample = el("canvas.px-pic", { width: SAMPLE, height: SAMPLE_H });
      const info = el("div.stats");

      const amount = slider({
        min: 0,
        max: 100,
        step: 1,
        value: cfg.amount,
        format: (v) => (v === 0 ? "不修" : `${v}%`),
        onInput: (v) => {
          cfg.amount = v;
          apply();
        },
      });

      const tolerance = slider({
        min: 0,
        max: 120,
        step: 1,
        value: cfg.tolerance,
        format: (v) => (v === 0 ? "只认纯红" : `${v} 级`),
        onInput: (v) => {
          cfg.tolerance = v;
          apply();
        },
      });

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        isIdentity(ws.redeye) ? "off" : "",
        (key) => {
          const preset = PRESETS.find((p) => p.key === key);
          if (!preset) return;
          Object.assign(cfg, { amount: preset.amount, tolerance: preset.tolerance });
          syncSliders();
          apply();
        },
      );

      const qualitySlider = slider({
        min: 30,
        max: 95,
        step: 1,
        value: quality * 100,
        format: (v) => `${v}%`,
        onInput: (v) => {
          quality = v / 100;
          syncInfo();
        },
      });

      const formatBox = formatSeg(["jpeg", "png", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });

      const exportBtn = primaryBtn("这样导出", () => {
        if (isIdentity(cfg)) {
          ws.toast("强度是 0，红眼一点没修，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "redeye" });
      });

      const resetBtn = ghostBtn("不修", () => {
        Object.assign(cfg, DEFAULT);
        syncSliders();
        ws.redeye = { ...cfg };
        apply();
      });

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      function syncSliders() {
        amount.set(cfg.amount);
        tolerance.set(cfg.tolerance);
      }

      function syncPresets() {
        presetBox.set(keyOf(cfg));
      }

      /** 拿半幅脸跑一遍检测，数出认出几只眼 —— 容差到底调多松，看这个数最直观。 */
      function probe() {
        return detectRedeye(paintFace(), HALF, SAMPLE_H, cfg).length;
      }

      function syncInfo() {
        paintSample(sample, cfg);
        if (!ws.doc) {
          info.replaceChildren(statRow("尺寸", "还没有图"));
          return;
        }
        const o = normalize(cfg);
        info.replaceChildren(
          statRow("状态", isIdentity(cfg) ? "未改动" : `${o.amount}% · 容差 ${o.tolerance}`),
          statRow("小样认出", isIdentity(cfg) ? "—" : `${probe()} 只眼睛`),
          statRow("动到的通道", isIdentity(cfg) ? "—" : "只压红，绿蓝不动"),
        );
      }

      function apply() {
        ws.redeye = { ...cfg };
        syncPresets();
        syncInfo();
        ws.render();
      }

      function onImage() {
        cfg = { ...ws.redeye };
        syncSliders();
        syncPresets();
        syncInfo();
      }

      const offLoad = ws.on("load", onImage);
      const offSelect = ws.on("select", onImage);
      const offHistory = ws.on("history", onImage);

      syncPresets();
      syncInfo();

      return {
        nodes: [
          group(
            "小样",
            sample,
            hint("左半是原样，右半是修过之后：瞳孔里的红没了，虹膜和眼白一点没动。"),
          ),
          group(
            "预设",
            presetBox,
            hint("闪光灯打在视网膜上反回来的红，一般用「一般」就够；红得发紫的用「深红」。"),
          ),
          group(
            "修多少",
            field("强度", amount.input, amount.out),
            field("容差", tolerance.input, tolerance.out),
            hint("容差是「红得比绿蓝高出多少才算红眼」：调低只认最纯的红（安全，也可能漏），调高连偏红的嘴唇都会算进去。"),
          ),
          group("输出格式", formatBox, qualityField),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("只改纯红的小块：红衣服、口红、夕阳都被挡在检测之外，所以没认出来的时候先看「小样认出」那行。"),
          ),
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

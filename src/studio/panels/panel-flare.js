import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { DEFAULT, MAX_COUNT, PRESETS, findSource, flare, isIdentity, normalize, presetOf, radiusOf, strideOf } from "../../core/flare.js";

const SAMPLE = 236;
const SAMPLE_H = 132;
const SHAPE = 52;

// 小样：夜里的一盏灯。要有强光源、要暗背景，鬼影那一串光圈才看得见。
// 光源故意放在右上角而不是正中 —— 鬼影沿「光源 → 中心」排开，光源在正中时
// 那一串全叠成一坨，看不出是鬼影。
function makeSample() {
  const d = new Uint8ClampedArray(SAMPLE * SAMPLE_H * 4);
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      // 夜空：上暗下略亮的渐变
      const t = y / (SAMPLE_H - 1);
      d[i] = 12 + t * 10;
      d[i + 1] = 16 + t * 12;
      d[i + 2] = 30 + t * 16;
      // 远处几栋楼的剪影，给鬼影一个能压上去的暗底
      const bx = (x * 7) % SAMPLE;
      if (y > SAMPLE_H * 0.62 && (bx < 18 || (bx > 44 && bx < 62) || bx > 92)) {
        d[i] *= 0.45;
        d[i + 1] *= 0.45;
        d[i + 2] *= 0.5;
      }
      d[i + 3] = 255;
    }
  }
  // 路灯：核心是纯白，外面一圈暖黄的光晕
  const lx = SAMPLE * 0.79;
  const ly = SAMPLE_H * 0.26;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const dd = Math.hypot(x - lx, y - ly);
      if (dd > 26) continue;
      const i = (y * SAMPLE + x) * 4;
      const core = dd <= 4.2 ? 1 : 0;
      const glow2 = Math.max(0, 1 - dd / 26) ** 2;
      const add = core * 255 + glow2 * 120 * (1 - core);
      d[i] = Math.min(255, d[i] + add);
      d[i + 1] = Math.min(255, d[i + 1] + add * 0.96);
      d[i + 2] = Math.min(255, d[i + 2] + add * 0.82);
    }
  }
  return d;
}

const SAMPLE_BASE = makeSample();

function paintSample(canvas, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const img = ctx.createImageData(SAMPLE, SAMPLE_H);
  img.data.set(SAMPLE_BASE);
  // 空态也看得出长什么样：跑一档演示参数
  const opts = isIdentity(o) ? { amount: 62, size: 46, count: 5, halo: 46, blades: 6, threshold: 68 } : o;
  flare(img.data, SAMPLE, SAMPLE_H, opts);
  ctx.putImageData(img, 0, 0);
}

// 光路示意：光源在右上，鬼影沿「光源 → 中心」往外排、一团比一团大
function paintShape(canvas, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const n = SHAPE;
  ctx.clearRect(0, 0, n, n);
  ctx.fillStyle = "#0e1218";
  ctx.fillRect(0, 0, n, n);
  const sx = n * 0.79;
  const sy = n * 0.26;
  const cx = n / 2;
  const cy = n / 2;
  const vx = cx - sx;
  const vy = cy - sy;
  const idle = isIdentity(o);
  const ap = 3 + (o.size / 100) * n * 0.2;
  ctx.strokeStyle = idle ? "#2c3a50" : "#4b5a72";
  ctx.lineWidth = 0.7;
  ctx.setLineDash([2, 3]);
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  ctx.lineTo(cx + vx * 1.9, cy + vy * 1.9);
  ctx.stroke();
  ctx.setLineDash([]);
  for (let g = 0; g < o.count; g++) {
    const t = [0.42, 0.63, 0.86, 1.12, 1.46, 1.92][g];
    const gx = cx + vx * t;
    const gy = cy + vy * t;
    const r = ap * (0.55 + 0.3 * g);
    if (gx < -r || gx > n + r || gy < -r || gy > n + r) continue;
    ctx.beginPath();
    for (let k = 0; k <= 6; k++) {
      const a = (k / 6) * Math.PI * 2 + 0.4;
      const px = gx + Math.cos(a) * r;
      const py = gy + Math.sin(a) * r;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = idle ? "rgba(94,110,134,.35)" : `rgba(178,224,255,${0.18 + 0.1 * (5 - g) / 5})`;
    ctx.fill();
  }
  ctx.fillStyle = idle ? "#5f6d82" : "#fffdf2";
  ctx.beginPath();
  ctx.arc(sx, sy, 2.8, 0, Math.PI * 2);
  ctx.fill();
}

export function flarePanel(ws) {
  return {
    title: "镜头光晕",
    desc: "对着太阳、路灯、舞台灯拍的时候，光在镜片之间来回反射，在画面里留下一串光圈形状的鬼影和一层薄雾。",
    build() {
      let fl = { ...ws.flare };
      let fmt = "jpeg";
      let quality = 0.92;

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const shape = el("canvas.star-pic");
      shape.width = SHAPE;
      shape.height = SHAPE;

      const amount = slider({
        min: 0,
        max: 100,
        step: 1,
        value: fl.amount,
        format: (v) => (v === 0 ? "不叠" : `${v}%`),
        onInput: (v) => {
          fl.amount = v;
          apply();
        },
      });

      const size = slider({
        min: 0,
        max: 100,
        step: 1,
        value: fl.size,
        format: (v) => (v === 0 ? "没有光斑" : `${v}%`),
        onInput: (v) => {
          fl.size = v;
          apply();
        },
      });

      const count = slider({
        min: 0,
        max: MAX_COUNT,
        step: 1,
        value: fl.count,
        format: (v) => (v === 0 ? "只有雾" : `${v} 团`),
        onInput: (v) => {
          fl.count = v;
          apply();
        },
      });

      const halo = slider({
        min: 0,
        max: 100,
        step: 1,
        value: fl.halo,
        format: (v) => (v === 0 ? "没有光环" : `${v}%`),
        onInput: (v) => {
          fl.halo = v;
          apply();
        },
      });

      const blades = slider({
        min: 3,
        max: 9,
        step: 1,
        value: fl.blades,
        format: (v) => `${v} 片`,
        onInput: (v) => {
          fl.blades = v;
          apply();
        },
      });

      const threshold = slider({
        min: 0,
        max: 100,
        step: 1,
        value: fl.threshold,
        format: (v) => `亮度 ${v}%`,
        onInput: (v) => {
          fl.threshold = v;
          apply();
        },
      });

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        isIdentity(ws.flare) ? "none" : "",
        (key) => {
          const preset = presetOf(key);
          if (!preset) return;
          Object.assign(fl, preset);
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
        },
      });

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);
      const formatBox = formatSeg(["jpeg", "png", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });

      const info = el("div.stats");

      const exportBtn = primaryBtn("这样导出", () => {
        if (isIdentity(fl)) {
          ws.toast("强度是 0，一点光都没叠，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "flare" });
      });

      const resetBtn = ghostBtn("不叠", () => {
        Object.assign(fl, DEFAULT);
        syncSliders();
        ws.flare = { ...fl };
        apply();
      });

      function syncSliders() {
        amount.set(fl.amount);
        size.set(fl.size);
        count.set(fl.count);
        halo.set(fl.halo);
        blades.set(fl.blades);
        threshold.set(fl.threshold);
      }

      function syncPresets() {
        const o = normalize(fl);
        const hit = PRESETS.find(
          (p) =>
            p.amount === o.amount &&
            p.size === o.size &&
            p.count === o.count &&
            p.halo === o.halo &&
            p.blades === o.blades &&
            p.threshold === o.threshold,
        );
        presetBox.set(hit ? hit.key : "");
      }

      function syncInfo() {
        paintSample(sample, fl);
        paintShape(shape, normalize(fl));
        syncPresets();
        if (!ws.doc) {
          info.replaceChildren(statRow("尺寸", "还没有图"));
          return;
        }
        const o = normalize(fl);
        const r = radiusOf(o.size, ws.doc.width, ws.doc.height);
        const scale = strideOf(ws.doc.width, ws.doc.height);
        // 小样扫一遍就够，不必为这一行重跑整幅
        const hit = findSource(SAMPLE_BASE, SAMPLE, SAMPLE_H, o.threshold);
        info.replaceChildren(
          statRow("状态", isIdentity(fl) ? "未改动" : `${o.amount}% · ${o.count} 团鬼影`),
          statRow("光斑半径", r > 0 ? `约 ${Math.round(r)} 像素` : "—"),
          statRow("光圈形状", `${o.blades} 边形`),
          statRow("小样里的光源", hit ? `(${Math.round(hit.x)}, ${Math.round(hit.y)})` : "没找到够亮的地方"),
          statRow("找光源的步长", scale > 1 ? `每 ${scale} 像素取一个` : "逐像素"),
        );
      }

      function apply() {
        ws.flare = { ...fl };
        syncInfo();
        ws.render();
      }

      function onImage() {
        fl = { ...ws.flare };
        syncSliders();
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
            hint("夜里的一盏路灯：雾把整片天抬亮一档，一串光斑沿「灯 → 画面中心」排开，越往后越大越淡。"),
          ),
          group("预设", presetBox, hint("「逆光太阳」最常用；「广角大光斑」的鬼影特别大，「夜景路灯」会多排几团。")),
          group(
            "叠多少",
            field("强度", amount.input, amount.out),
            field("光斑大小", size.input, size.out),
            hint("强度是整体加多少光，光斑大小按短边折算 —— 预览和全分辨率导出的光斑是同一个相对大小。"),
          ),
          group(
            "鬼影",
            field("团数", count.input, count.out),
            field("光圈叶片", blades.input, blades.out),
            hint("每一团是一个多边形，叶片数就是它的边数：三片是三角光斑，九片几乎是个圆。"),
          ),
          group(
            "光环与雾",
            field("光环", halo.input, halo.out),
            field("谁算光源", threshold.input, threshold.out),
            hint("雾和光环是镜头的散光，不挑光源位置；阈值决定多亮才算光源 —— 画面里没有够亮的地方就一点不叠，这不算出错。"),
          ),
          group("光路", shape),
          group("输出格式", formatBox, qualityField),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("光晕是加光，只会更亮不会更暗；它排在丁达尔光束之后、移轴散景之前 —— 该被景深糊掉才对。"),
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

import { field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import {
  DEFAULT,
  MAX_BLOCK,
  MIN_BLOCK,
  deblock,
  detectPhase,
  isIdentity,
  maxStepOf,
  normalize,
} from "../../core/deblock.js";

const W = 260;
const H = 168;
const DEMO = { ...DEFAULT, amount: 100 };

/**
 * 小样：一张低码率压过的照片 —— 底色有渐变、细节有纹理，外面套一层 8×8 的方格。
 * 左半原样、右半去过块效应。
 */
function paintSample(canvas, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const img = ctx.createImageData(W, H);
  const d = img.data;
  const half = W >> 1;
  const b = Math.max(MIN_BLOCK, Math.round(o.block || DEFAULT.block));

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      // 底色：一块斜向渐变 + 一个亮斑，就是一张普通照片的主体
      const dx = (x - W * 0.52) / (W * 0.5);
      const dy = (y - H * 0.5) / (H * 0.55);
      const spot = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy));
      const base = 82 + (x / W) * 46 + (y / H) * 26 + spot * 62;
      // 斑马纹块：每块各自偏一档亮度，这才是块效应
      const bx = Math.floor((x - o.phase) / b);
      const by = Math.floor(y / b);
      const t = ((bx * 5 + by * 11) % 7) / 6 - 0.5;
      const v = base + t * 26 + spot * 10;
      d[i] = v;
      d[i + 1] = v + spot * 10;
      d[i + 2] = v + spot * 20;
      d[i + 3] = 255;
    }
  }

  const buf = new Uint8ClampedArray(half * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < half; x++) {
      const from = (y * W + half + x) * 4;
      const to = (y * half + x) * 4;
      buf[to] = d[from];
      buf[to + 1] = d[from + 1];
      buf[to + 2] = d[from + 2];
      buf[to + 3] = 255;
    }
  }
  const out = deblock(buf, half, H, o);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < half; x++) {
      const to = (y * W + half + x) * 4;
      const from = (y * half + x) * 4;
      d[to] = buf[from];
      d[to + 1] = buf[from + 1];
      d[to + 2] = buf[from + 2];
    }
  }
  for (let y = 0; y < H; y++) {
    const i = (y * W + half) * 4;
    d[i] = 250;
    d[i + 1] = 250;
    d[i + 2] = 250;
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

export function deblockPanel(ws) {
  return {
    title: "去块效应",
    desc: "抹掉低码率 JPEG 那层 8×8 的方格：只认「块内平、跨边界跳」的格子，真实边缘与纹理都不动。",
    build() {
      let db = { ...ws.deblock };
      let fmt = "jpeg";
      let quality = 0.92;

      const sample = el("canvas.px-pic");
      sample.width = W;
      sample.height = H;

      const amountSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: db.amount,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          db.amount = v;
          apply();
        },
      });

      const blockSlider = slider({
        min: MIN_BLOCK,
        max: MAX_BLOCK,
        step: 1,
        value: db.block,
        format: (v) => `${v} 像素`,
        onInput: (v) => {
          db.block = v;
          db.phase = Math.min(db.phase, v - 1);
          syncSliders();
          apply();
        },
      });

      const thresholdSlider = slider({
        min: 1,
        max: 40,
        step: 1,
        value: db.threshold,
        format: (v) => `${v} 级以上（不高于 ${maxStepOf(v)} 级）`,
        onInput: (v) => {
          db.threshold = v;
          apply();
        },
      });

      const phaseSlider = slider({
        min: 0,
        max: 31,
        step: 1,
        value: db.phase,
        format: (v) => `第 ${v} 格起`,
        onInput: (v) => {
          db.phase = Math.min(v, db.block - 1);
          syncSliders();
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
          syncInfo();
        },
      });

      const formatBox = formatSeg(["jpeg", "png", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });

      const info = el("div.stats");

      const detectBtn = ghostBtn("自动找网格", () => {
        if (!ws.doc) {
          ws.toast("先载一张图再找网格");
          return;
        }
        const src = sample;
        const ctx = src.getContext("2d");
        const data = ctx.getImageData(0, 0, src.width, src.height).data;
        const r = detectPhase(data, src.width, src.height, db.block);
        db.phase = r.phase;
        syncSliders();
        apply();
        ws.toast(
          r.contrast > 0.6
            ? `网格从第 ${r.phase} 格起（对比 ${r.contrast} 级）`
            : "没找到明显的网格边，这张图可能没有块效应",
        );
      });

      const exportBtn = primaryBtn("这样导出", () => {
        if (isIdentity(db)) {
          ws.toast("强度是 0，一个格子都没动，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "deblock" });
      });

      const resetBtn = ghostBtn("恢复原样", () => {
        Object.assign(db, DEFAULT);
        syncSliders();
        ws.deblock = { ...db };
        apply();
      });

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      function syncSliders() {
        amountSlider.set(db.amount);
        blockSlider.set(db.block);
        thresholdSlider.set(db.threshold);
        phaseSlider.input.max = String(db.block - 1);
        phaseSlider.set(Math.min(db.phase, db.block - 1));
      }

      function syncInfo() {
        const o = normalize(db);
        const out = paintSample(sample, isIdentity(db) ? DEMO : o);
        const rows = [
          statRow("状态", isIdentity(db) ? "未改动" : `压 ${o.amount}%`),
          statRow("块大小", `${o.block} × ${o.block}`),
          statRow("起修门槛", `${o.threshold} 级 ~ ${maxStepOf(o.threshold)} 级`),
          statRow("网格起点", `第 ${o.phase} 格（边界在 x = ${o.phase + o.block - 1} + k×${o.block}）`),
          statRow("小样命中", out && out.touched ? `${out.touched} 像素 / ${out.lines} 条线` : "一个格子都没认出来"),
          statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "还没有图"),
        ];
        info.replaceChildren(...rows);
      }

      function apply() {
        ws.deblock = { ...db };
        syncInfo();
        ws.render();
      }

      function onImage() {
        db = { ...ws.deblock };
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
            hint("左边原样，右边去过块效应。方格是编码器按 8×8 切块压出来的，所以边界准准地落在网格上。"),
          ),
          group("强度", amountSlider.input, amountSlider.out),
          group(
            "块大小",
            blockSlider.input,
            blockSlider.out,
            hint("JPEG 一直是 8；某些视频帧、截图工具、老式扫描仪会是 4 或 16。选错了只会压不动。"),
          ),
          group(
            "起修门槛",
            thresholdSlider.input,
            thresholdSlider.out,
            hint("只修「比这级台阶高、又不至于像真边缘」的那一段。上限自动跟着走，所以拉得再高也不会把真正的轮廓磨掉。"),
          ),
          group(
            "网格起点",
            phaseSlider.input,
            phaseSlider.out,
            hint("有的软件裁切过、或图被拼过，网格不一定从第 0 格开始。拿不准就点下面的自动找。"),
          ),
          group("找网格", detectBtn, hint("在缩略图上量一遍：哪条候选线的跨边界跳变最大，哪里就是网格。")),
          group("输出格式", formatBox, qualityField),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("存 JPEG 时把质量抬到 90 以上，别让刚修好的地方又被压出格子。"),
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

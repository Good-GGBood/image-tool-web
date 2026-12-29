// 图像差异面板：拿另一张图跟当前画布逐像素比，回答「哪里变了、变了多少」。
//
// 为什么不在像素管线里：它要第二张图的像素，管线只认当前画布 —— 跟「曝光合成」「时间合成」
// 「去鬼影」同一类，面板自己「取画布 → 可选对齐 → 比 → 编码 → 下载」。
//
// 演示小窗左右分屏：左半是「没动过的原图」，右半是差异结果。看这种图最要紧的是「跟原图对得
// 上位置」，只给一张热力图反而对不准哪儿是哪儿。

import { el } from "../../ui/dom.js";
import { baseName, formatBytes, stripExt } from "../../core/format.js";
import { makeCanvas, ctx2d, encodeOutput, EXT } from "../../core/encode.js";
import { renderToCanvas } from "../../core/pipeline.js";
import { createState, fitPreview, outputSize, paint as paintSource } from "../../core/transform.js";
import { batchSource, limitOutput } from "../batch-source.js";
import { exportJob } from "../export-job.js";
import { releaseSource } from "../../core/decode.js";
import { createImagePicker } from "../../core/image-import.js";
import {
  DEFAULT,
  MODES,
  MIN_GAIN,
  MAX_GAIN,
  MIN_THRESHOLD,
  MAX_THRESHOLD,
  compareFrames,
} from "../../core/imgdiff.js";
import { effectOptsOf } from "../workspace.js";
import { field, group, chips, slider, formatSeg, ghostBtn, statRow, hint } from "../controls.js";

const FORMATS = ["png", "jpeg", "webp"];
const SAMPLE = 236;
const SAMPLE_H = 150;
const MAX_BYTES = 40 * 1024 * 1024;

/** 演示用的「干净」底图：斜纹底 + 一个圆盘，够复杂才能看出对齐有没有生效。 */
function paintClean(ctx, w, h) {
  const img = ctx.createImageData(w, h);
  const d = img.data;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const p = (y * w + x) * 4;
      const base = 62 + (y / h) * 54;
      const stripe = ((x >> 3) + (y >> 3)) % 2 === 0 ? 10 : 0;
      const disc = (x - 78) * (x - 78) + (y - 96) * (y - 96) < 22 * 22 ? 34 : 0;
      d[p] = base + stripe + disc;
      d[p + 1] = base + 12 + stripe * 0.6 + disc;
      d[p + 2] = base + 30 + stripe * 0.3 + disc * 0.4;
      d[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

/** 同一张底图上改三处，难度不同：方块一眼可见、细线要靠门槛、整体偏蓝要靠增益。 */
function paintEdited(ctx, w, h) {
  paintClean(ctx, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const p = (y * w + x) * 4;
      if (x >= 132 && x < 168 && y >= 34 && y < 66) {
        d[p] = 236;
        d[p + 1] = 232;
        d[p + 2] = 224;
        continue;
      }
      if (Math.abs(y - (108 + (x - 20) * 0.34)) < 1.6 && x > 20 && x < 190) {
        d[p] = 226;
        d[p + 1] = 66;
        d[p + 2] = 58;
        continue;
      }
      d[p + 2] = Math.min(255, d[p + 2] + 3);
    }
  }
  ctx.putImageData(img, 0, 0);
}

// 当前图可能已被 GPU 缓存，而对照图还没有。两边从创建上下文时就使用相同的
// 读回模式，避免浏览器选择不同的缩放采样路径，误报半透明边缘。
const READBACK = { alpha: true, willReadFrequently: true };

function pixelsOf(src, sw, sh, w, h, edge = 0) {
  const c = makeCanvas(w, h);
  try {
    // 保留透明底。给参考图单独铺黑会让两张相同的半透明 PNG 也出现差异。
    const ctx = ctx2d(c, READBACK);
    // 与当前画布共用变换和两轴取整，真正不同比例的对照图仍然居中铺满。
    const fit = edge && fitPreview(sw, sh, edge);
    if (sw * h === sh * w || (fit && fit.width === w && fit.height === h)) {
      paintSource(ctx, src, createState(sw, sh), { width: w, height: h });
    } else {
      ctx.imageSmoothingQuality = "high";
      const k = Math.max(w / sw, h / sh);
      ctx.drawImage(src, (w - sw * k) / 2, (h - sh * k) / 2, sw * k, sh * k);
    }
    return ctx.getImageData(0, 0, w, h).data;
  } finally {
    c.width = c.height = 0;
  }
}

function referencePixels(ws, other, w, h, edge) {
  if (!other.doc) return pixelsOf(other.source, other.width, other.height, w, h, edge);
  const { doc } = other;
  if (!ws.docs.includes(doc) || doc === ws.doc) throw new Error("请重新选择对照图片");
  const { state, edits } = batchSource(ws, doc, edge);
  if (!edits) return pixelsOf(doc.source, doc.width, doc.height, w, h, edge);
  const { canvas } = renderToCanvas(doc.source, state, effectOptsOf(edits, { state }), READBACK);
  try {
    if (canvas.width === w && canvas.height === h) return ctx2d(canvas).getImageData(0, 0, w, h).data;
    return pixelsOf(canvas, canvas.width, canvas.height, w, h);
  } finally {
    canvas.width = canvas.height = 0;
  }
}

function readPair(ws, other, edge = 0) {
  const state = limitOutput(ws.state, edge);
  const { canvas } = renderToCanvas(ws.doc.source, state, effectOptsOf(ws, { state }), READBACK);
  const { width: w, height: h } = canvas;
  let a;
  try {
    a = ctx2d(canvas).getImageData(0, 0, w, h).data;
  } finally {
    canvas.width = canvas.height = 0;
  }
  return { a, b: other && referencePixels(ws, other, w, h, edge), w, h };
}

export function imgdiffPanel(ws) {
  const state = { ...DEFAULT };
  let other = null; // 列表图片只借用 doc，单独选择的外部文件由面板负责释放。
  let reading = false;
  let pair = null;
  let disposed = false;
  let fmt = "png";
  let quality = 92;
  let last = null;

  const picker = createImagePicker();
  const pick = el("input", { type: "file", accept: "image/*", hidden: true });
  const pickBtn = ghostBtn("选择本地对照图", () => pick.click());
  const choose = el("select", { onchange() {
    if (choose.value === "") return replace(null);
    const doc = ws.docs[Number(choose.value)];
    if (doc && doc !== ws.doc) replace({ doc, name: doc.file.name });
  } });
  const chooseField = field("从列表选择对照图", choose);
  const list = el("div", { class: "hint" });
  const preview = el("canvas", { class: "mf-pic", width: SAMPLE, height: SAMPLE_H });
  const stats = el("div", { class: "stats" });
  const note = el("div", { class: "hint" });

  const modeChips = chips(MODES, state.mode, (key) => {
    state.mode = key;
    paint();
  });

  const gain = slider({
    min: MIN_GAIN, max: MAX_GAIN, step: 5, value: state.gain,
    format: (v) => (v === 100 ? "按峰值铺满" : `${v}%`),
    onInput: (v) => { state.gain = v; paint(); },
  });
  const threshold = slider({
    min: MIN_THRESHOLD, max: MAX_THRESHOLD, step: 1, value: state.threshold,
    format: (v) => (v === 0 ? "全都要" : `${v} 级以下当没变`),
    onInput: (v) => { state.threshold = v; paint(); },
  });
  const strength = slider({
    min: 0, max: 100, step: 1, value: state.strength,
    format: (v) => (v === 0 ? "不比" : `${v}%`),
    onInput: (v) => { state.strength = v; paint(); },
  });

  const alignChips = chips(
    [[1, "先对齐"], [0, "直接比"]],
    state.align,
    (key) => {
      state.align = Number(key);
      paint();
    },
  );

  const qualitySlider = slider({
    min: 30, max: 95, step: 1, value: 92,
    format: (v) => `${v}%`,
    onInput: (v) => { quality = v; job.cancel(); },
  });
  const qualityField = field("质量", qualitySlider.input, qualitySlider.out);
  const fmtSeg = formatSeg(FORMATS, fmt, (f) => {
    job.cancel();
    fmt = f;
    qualityField.hidden = f === "png";
  });
  qualityField.hidden = fmt === "png";

  const job = exportJob(ws, {
    title: "导出差异图",
    enabled: () => !!ws.doc && !!other && !!pair?.b && !reading,
    async execute({ signal, update }) {
      const format = fmt;
      const stem = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
      update("正在按输出尺寸逐像素比较…");
      const { a, b, w, h } = readPair(ws, other);
      const result = compareFrames(a, b, w, h, state);
      const out = makeCanvas(w, h);
      try {
        ctx2d(out).putImageData(new ImageData(result.data, w, h), 0, 0);
        const { blob } = await encodeOutput(out, { format, quality: quality / 100, signal });
        return {
          blob, name: stem + "-diff." + EXT[format],
          note: `成品 ${w} × ${h}，改动 ${result.changed} / ${result.total} 个像素（${(result.ratio * 100).toFixed(2)}%），${formatBytes(blob.size)}`,
        };
      } finally {
        out.width = out.height = 0;
      }
    },
  });
  const clearBtn = ghostBtn("清掉第二张", () => replace(null));

  function replace(next) {
    picker.cancel();
    reading = false;
    if (other?.source) releaseSource(other.source);
    other = next;
    onImage();
  }

  function syncNote() {
    const parts = [
      state.align
        ? "先对齐：用平移把第二张挪回来再比，手持重拍错开十几像素也能对上。"
        : "直接比：两张必须本来就在同一位置，错一点整幅轮廓都会变成双线。",
    ];
    if (state.threshold === 0) parts.push("门槛是 0，连传感器噪点都会算成改动。");
    if (state.gain >= 300) parts.push("增益拉得很高，最弱的一点差异也会被染成满色。");
    strength.input.disabled = state.mode === "mask";
    gain.input.disabled = state.mode === "mask";
    if (state.mode === "mask") parts.push("改动区域按门槛显示黑白图，增益和混合强度不参与计算。");
    if (state.mode === "opacity") parts.push("原图叠红：没改动的地方就是原图本身，方便对位置。");
    note.textContent = parts.join(" ");
  }

  /** 演示：同一张图改三处，左右分屏画到 preview 上。 */
  function paintDemo() {
    const ctx = ctx2d(preview);
    preview.width = SAMPLE;
    preview.height = SAMPLE_H;
    const clean = makeCanvas(SAMPLE, SAMPLE_H);
    paintClean(ctx2d(clean), SAMPLE, SAMPLE_H);
    const edited = makeCanvas(SAMPLE, SAMPLE_H);
    paintEdited(ctx2d(edited), SAMPLE, SAMPLE_H);
    const a = ctx2d(clean).getImageData(0, 0, SAMPLE, SAMPLE_H).data;
    const b = ctx2d(edited).getImageData(0, 0, SAMPLE, SAMPLE_H).data;
    const res = compareFrames(a, b, SAMPLE, SAMPLE_H, state);
    last = res;
    ctx.putImageData(new ImageData(res.data, SAMPLE, SAMPLE_H), 0, 0);
    const half = Math.floor(SAMPLE / 2);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, half, SAMPLE_H);
    ctx.clip();
    ctx.drawImage(clean, 0, 0);
    ctx.restore();
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.fillRect(half - 1, 0, 2, SAMPLE_H);
    clean.width = clean.height = edited.width = edited.height = 0;
    sync();
  }

  function paint() {
    job.cancel();
    syncNote();
    if (!ws.doc) return paintDemo();
    try {
      pair ??= readPair(ws, other, SAMPLE);
      const { a, b, w, h } = pair;
      preview.width = w;
      preview.height = h;
      last = b ? compareFrames(a, b, w, h, state) : null;
      ctx2d(preview).putImageData(new ImageData(last?.data ?? a, w, h), 0, 0);
    } catch (err) {
      pair = last = null;
      preview.width = preview.height = 0;
      ws.toast("无法比较图片。" + err.message, { type: "error" });
    }
    sync();
  }

  function sync() {
    const output = ws.doc && outputSize(ws.state);
    const rows = [statRow("预览尺寸", preview.width + " × " + preview.height)];
    if (ws.doc && last) {
      rows.push(
        statRow("预览改动", `${last.changed} / ${last.total} 个像素`),
        statRow("占比", (last.ratio * 100).toFixed(2) + "%"),
        statRow("最强处", last.peak.toFixed(1) + " 级"),
        statRow("预览改动范围", last.box ? `${last.box.w} × ${last.box.h} 在 (${last.box.x}, ${last.box.y})` : "—"),
        statRow("对齐", last.shift?.ok ? `平移 ${last.shift.dx}, ${last.shift.dy}` : state.align ? "未估到位移" : "直接比"),
      );
    }
    if (output) rows.push(statRow("输出尺寸", output.width + " × " + output.height));
    stats.replaceChildren(...rows);
    clearBtn.disabled = !other && !reading;
    job.sync();
  }

  function onImage() {
    if (disposed) return;
    if (other?.doc && (other.doc === ws.doc || !ws.docs.includes(other.doc))) other = null;
    const options = [el("option", { value: "", text: "请选择另一张图片" })];
    ws.docs.forEach((doc, i) => {
      if (doc !== ws.doc) options.push(el("option", { value: i, text: `#${i + 1} ${doc.file.name}` }));
    });
    chooseField.hidden = options.length < 2;
    choose.replaceChildren(...options);
    choose.value = other?.doc ? String(ws.docs.indexOf(other.doc)) : "";
    list.textContent = reading ? "正在读取对照图…" : other
      ? "正在比较「" + other.name + "」" + (other.doc ? "，含该图的编辑。" : "。")
      : ws.doc ? "未选择对照图，预览显示当前画布。" : "先打开图片。下方为演示效果。";
    pair = null;
    paint();
  }

  pick.onchange = async () => {
    const file = pick.files?.[0];
    pick.value = "";
    if (!file) return;
    if (file.size > MAX_BYTES) {
      ws.toast(file.name + " 超过 40 MiB，请缩小后再试", { type: "error" });
      return;
    }
    reading = true;
    job.cancel();
    list.textContent = "正在读取对照图…";
    sync();
    try {
      const img = await picker.read(file);
      if (img) replace({ source: img.source, width: img.width, height: img.height, name: file.name });
    } catch (err) {
      if (disposed) return;
      reading = false;
      ws.toast("无法读取对照图。" + err.message, { type: "error" });
      onImage();
    }
  };

  return {
    title: "图像差异",
    desc: "拿另一张图跟当前画布逐像素比，标出哪里变了、变了多少。修图前后核对、压缩前后画质、截图有没有改，一眼看明白。",
    build() {
      onImage();
      const offs = ["load", "select", "docs"].map(event => ws.on(event, onImage));
      return {
        keepOnDocChange: true,
        nodes: [
          group(
            "第二张",
            chooseField,
            pickBtn,
            pick,
            list,
            hint("两图比例不同时，对照图按当前画布居中铺满，超出边缘的部分会被裁掉。"),
          ),
          group("看哪种", modeChips, hint("热力图看强弱、放大灰阶看微弱差异、原图叠红看位置、改动区域只看有没有变。")),
          group(
            "判据",
            field("增益", gain.input, gain.out),
            field("门槛", threshold.input, threshold.out),
            hint("增益把最弱的那一点差异拉到满色：压缩损失最大只有几级时，不放大就一片黑。门槛以下直接当没变。"),
          ),
          group("对齐", alignChips, hint("手持重拍的两张差十几像素，不对齐直接比时整幅轮廓都是双线，看起来「全都变了」。")),
          group("混合", field("强度", strength.input, strength.out)),
          group("输出", fmtSeg, qualityField),
          group("结果", preview, stats),
          group(
            "带走",
            job.progress,
            job.button,
            clearBtn,
            hint("预览最长边 236 像素。导出按当前编辑后的实际尺寸重新比较，细微改动数量可能不同。"),
          ),
          note,
        ],
        dispose() {
          disposed = true;
          job.dispose();
          pair = last = null;
          preview.width = preview.height = 0;
          picker.cancel();
          offs.forEach((off) => off());
          if (other?.source) releaseSource(other.source);
          other = null;
        },
      };
    },
  };
}

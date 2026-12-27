// 图像差异面板：拿另一张图跟当前画布逐像素比，回答「哪里变了、变了多少」。
//
// 为什么不在像素管线里：它要第二张图的像素，管线只认当前画布 —— 跟「曝光合成」「时间合成」
// 「去鬼影」同一类，面板自己「取画布 → 可选对齐 → 比 → 编码 → 下载」。
//
// 演示小窗左右分屏：左半是「没动过的原图」，右半是差异结果。看这种图最要紧的是「跟原图对得
// 上位置」，只给一张热力图反而对不准哪儿是哪儿。

import { el } from "../../ui/dom.js";
import { baseName, formatBytes, stripExt } from "../../core/format.js";
import { makeCanvas, ctx2d, encodeCanvas } from "../../core/encode.js";
import { releaseSource } from "../../core/decode.js";
import { createImagePicker } from "../../core/image-import.js";
import {
  DEFAULT,
  MODES,
  MIN_GAIN,
  MAX_GAIN,
  MIN_THRESHOLD,
  MAX_THRESHOLD,
  normalize,
  compareFrames,
} from "../../core/imgdiff.js";
import { currentCanvas, download } from "../workspace.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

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

function pixelsOf(src, sw, sh, w, h) {
  const c = makeCanvas(w, h);
  const c2 = ctx2d(c);
  // 铺满而不是拉伸：两张比例不一样时拉伸会把「换了个镜头」判成「整幅都变了」。
  c2.fillStyle = "#000000";
  c2.fillRect(0, 0, w, h);
  const k = Math.max(w / sw, h / sh);
  c2.drawImage(src, (w - sw * k) / 2, (h - sh * k) / 2, sw * k, sh * k);
  return c2.getImageData(0, 0, w, h).data;
}

export function imgdiffPanel(ws) {
  const state = { ...DEFAULT };
  let other = null; // { source, width, height, name, owns }
  let fmt = "png";
  let quality = 92;
  let last = { changed: 0, ratio: 0, peak: 0, box: null, shift: null, total: 0 };

  const picker = createImagePicker();
  const pick = el("input", { type: "file", accept: "image/*", hidden: true });
  const pickBtn = ghostBtn("选另一张来比", () => pick.click());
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
    onInput: (v) => { quality = v; },
  });
  const qualityField = field("质量", qualitySlider.input, qualitySlider.out);
  const fmtSeg = formatSeg(FORMATS, fmt, (f) => {
    fmt = f;
    qualityField.hidden = f === "png";
  });
  qualityField.hidden = fmt === "png";

  const saveBtn = primaryBtn("导出差异图", save);
  const clearBtn = ghostBtn("清掉第二张", () => {
    picker.cancel();
    if (other && other.owns) releaseSource(other.source);
    other = null;
    syncList();
    paint();
  });

  function syncNote() {
    const parts = [
      state.align
        ? "先对齐：用平移把第二张挪回来再比，手持重拍错开十几像素也能对上。"
        : "直接比：两张必须本来就在同一位置，错一点整幅轮廓都会变成双线。",
    ];
    if (state.threshold === 0) parts.push("门槛是 0，连传感器噪点都会算成改动。");
    if (state.gain >= 300) parts.push("增益拉得很高，最弱的一点差异也会被染成满色。");
    if (state.mode === "mask") parts.push("改动区域只回答「变没变」，强度滑杆在这一档只有开和关。");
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
    sync();
  }

  function paint() {
    syncNote();
    if (!ws.doc) {
      paintDemo();
      return;
    }
    const src = currentCanvas(ws, SAMPLE);
    const w = src.width;
    const h = src.height;
    const ctx = ctx2d(preview);
    preview.width = w;
    preview.height = h;
    const a = ctx2d(src).getImageData(0, 0, w, h).data;
    if (!other) {
      last = { changed: 0, ratio: 0, peak: 0, box: null, shift: null, total: w * h };
      ctx.putImageData(new ImageData(new Uint8ClampedArray(a), w, h), 0, 0);
      sync();
      return;
    }
    const b = pixelsOf(other.source, other.width, other.height, w, h);
    const res = compareFrames(a, b, w, h, state);
    last = res;
    ctx.putImageData(new ImageData(res.data, w, h), 0, 0);
    sync();
  }

  function sync() {
    const rows = [
      statRow("改动", ws.doc && other ? `${last.changed} 个像素` : "还没选第二张"),
      statRow("占比", `${(last.ratio * 100).toFixed(1)}%`),
      statRow("最强处", last.peak > 0 ? `${last.peak.toFixed(1)} 级` : "没有差异"),
      statRow("改动范围", last.box ? `${last.box.w} × ${last.box.h} 在 (${last.box.x}, ${last.box.y})` : "—"),
      statRow(
        "对齐",
        last.shift && last.shift.ok
          ? `挪回 ${last.shift.dx.toFixed(1)}, ${last.shift.dy.toFixed(1)}`
          : state.align
            ? "没估到位移"
            : "没做",
      ),
      statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "—"),
    ];
    stats.replaceChildren(...rows);
    saveBtn.disabled = !ws.doc || !other;
  }

  function syncList() {
    list.textContent = other
      ? `正在跟「${other.name || "第二张"}」比`
      : "还没选第二张 —— 小窗用「同一张图改了三处」演示这项在做什么。";
    sync();
  }

  pick.onchange = async () => {
    const file = (pick.files ?? [])[0];
    pick.value = "";
    if (!file) return;
    if (file.size > MAX_BYTES) {
      ws.status.error(`${file.name} 太大了，先缩一下`);
      return;
    }
    ws.status.show(`正在读 ${file.name}…`);
    try {
      const img = await picker.read(file);
      if (!img) { ws.status.done(); return; }
      if (other && other.owns) releaseSource(other.source);
      other = { source: img.source, width: img.width, height: img.height, name: file.name, owns: true };
      ws.status.done("第二张已就位");
    } catch (err) {
      ws.status.error(`读不了：${err?.message ?? err}`);
    }
    syncList();
    paint();
  };

  async function save() {
    if (!ws.doc || !other) return;
    saveBtn.disabled = true;
    const label = saveBtn.textContent;
    saveBtn.textContent = "正在比…";
    ws.status.show("正在比…");
    try {
      const canvas = currentCanvas(ws);
      const w = canvas.width;
      const h = canvas.height;
      const a = ctx2d(canvas).getImageData(0, 0, w, h).data;
      const b = pixelsOf(other.source, other.width, other.height, w, h);
      const res = compareFrames(a, b, w, h, normalize(state));
      const out = makeCanvas(w, h);
      ctx2d(out).putImageData(new ImageData(res.data, w, h), 0, 0);
      const blob = await encodeCanvas(out, { format: fmt, quality: quality / 100 });
      const ext = fmt === "jpeg" ? "jpg" : fmt;
      const stem = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
      download(blob, `${stem}-diff.${ext}`);
      ws.status.done(`改动 ${res.changed} 个像素 · ${formatBytes(blob.size)}`);
    } catch (err) {
      ws.status.error(`比对失败：${err?.message ?? err}`);
    } finally {
      saveBtn.textContent = label;
      sync();
    }
  }

  // 第二张图是面板自己拿着的一份像素，跟「当前打开了哪些图」无关；换图只要重画。
  const onImage = () => paint();

  return {
    title: "图像差异",
    desc: "拿另一张图跟当前画布逐像素比，标出哪里变了、变了多少。修图前后核对、压缩前后画质、截图有没有改，一眼看明白。",
    build() {
      syncNote();
      syncList();
      paint();
      const offs = [ws.on("load", onImage), ws.on("select", onImage), ws.on("history", onImage)];
      return {
        nodes: [
          group(
            "第二张",
            pickBtn,
            pick,
            list,
            hint("比的时候按铺满对齐（不拉伸）：两张比例不一样时以当前画布为准，多出来的裁掉。"),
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
            saveBtn,
            clearBtn,
            hint("导出的是全分辨率结果，不是小窗那张。没选第二张时小窗用的是演示素材，不会进导出。"),
          ),
          note,
        ],
        dispose() {
          picker.cancel();
          offs.forEach((off) => off());
          if (other && other.owns) releaseSource(other.source);
          other = null;
        },
      };
    },
  };
}

// 曝光合成面板：同一场景不同快门的几张叠成一张，暗部取曝光足的、亮部取没溢出的。
//
// 为什么单开而不是塞进「多帧合成」：那边的界面围着「第二帧 + 增益」转，是「同一曝光多拍几张
// 换降噪」；这里是「二三张不同曝光互相补盲区」，参数是三项判据的权重和一个低中频过渡层数。
//
// 为什么不在像素管线里：它要另外几张图的像素，管线只认当前画布 —— 跟「多帧合成」「对齐堆栈」
// 同一类，面板自己「取画布 → 对齐 → 融合 → 编码 → 下载」。
//
// 对齐是可选的：真实拍这组片子常常手持，错开十几像素直接融合会出现一圈鬼影。勾上之后先用
// `align.js` 估位移、挪回来，再做融合 —— 两件事分开做，是因为对齐好坏和融合权重互不影响。

import { el } from "../../ui/dom.js";
import { baseName, formatBytes, stripExt } from "../../core/format.js";
import { makeCanvas, ctx2d, encodeCanvas } from "../../core/encode.js";
import { decodeImage, releaseSource } from "../../core/decode.js";
import { DEFAULT as ALIGN_DEFAULT, alignFrames } from "../../core/align.js";
import {
  DEFAULT,
  normalize,
  isIdentity,
  fuseExposures,
  MIN_LEVELS,
  MAX_LEVELS,
  MIN_PIVOT,
  MAX_PIVOT,
} from "../../core/exposurefusion.js";
import { currentCanvas, download } from "../workspace.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const FORMATS = ["jpeg", "png", "webp"];
const PREVIEW_W = 236;
const PREVIEW_H = 140;
const MAX_BYTES = 30 * 1024 * 1024;
const MAX_FRAMES = 9;

const PRESETS = [
  ["natural", "自然", { contrast: 100, saturation: 100, exposure: 100, pivot: 50, levels: 4 }],
  ["interior", "室内逆光", { contrast: 70, saturation: 80, exposure: 120, pivot: 45, levels: 5 }],
  ["landscape", "风光宽容", { contrast: 110, saturation: 90, exposure: 90, pivot: 55, levels: 4 }],
  ["soft", "柔和不抢眼", { contrast: 55, saturation: 70, exposure: 100, pivot: 50, levels: 3 }],
];

/** 按 cover 铺满：换过镜头比例会不一样，拉伸会把树拍成电线杆 */
function drawCover(ctx, src, sw, sh, w, h) {
  const k = Math.max(w / sw, h / sh);
  const dw = sw * k;
  const dh = sh * k;
  ctx.drawImage(src, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

function pixelsOf(src, sw, sh, w, h) {
  const ctx = ctx2d(makeCanvas(w, h));
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, w, h);
  drawCover(ctx, src, sw, sh, w, h);
  return { data: ctx.getImageData(0, 0, w, h).data, width: w, height: h };
}

/** 小窗演示：用当前画布造两组不同曝光的「照片」，让人一眼看出这项在做什么 */
function demoFrames(base) {
  const dim = new Uint8ClampedArray(base.data.length);
  const hot = new Uint8ClampedArray(base.data.length);
  for (let i = 0; i < base.data.length; i += 4) {
    dim[i] = base.data[i] * 0.42;
    dim[i + 1] = base.data[i + 1] * 0.42;
    dim[i + 2] = base.data[i + 2] * 0.42;
    dim[i + 3] = base.data[i + 3];
    hot[i] = base.data[i] * 2.4;
    hot[i + 1] = base.data[i + 1] * 2.4;
    hot[i + 2] = base.data[i + 2] * 2.4;
    hot[i + 3] = base.data[i + 3];
  }
  return [
    { data: base.data, width: base.width, height: base.height },
    { data: dim, width: base.width, height: base.height },
    { data: hot, width: base.width, height: base.height },
  ];
}

export function exposurefusionPanel(ws) {
  const state = { ...DEFAULT };
  let extras = []; // { source, width, height, name, owns, doc }
  let fmt = "jpeg";
  let quality = 92;
  let alignOn = true;
  let lastUsed = 0;
  let lastLevels = 1;

  const pick = el("input", { type: "file", accept: "image/*", multiple: true, hidden: true });
  const pickBtn = ghostBtn("加几张不同曝光的", () => pick.click());
  const list = el("div", { class: "hint", text: "还没加别的曝光档 —— 只有当前这一张时，小窗用「中间档 + 压暗 + 过曝」演示这项在做什么。" });
  const preview = el("canvas", { class: "mf-pic", width: PREVIEW_W, height: PREVIEW_H });
  const stats = el("div", { class: "stats" });

  const presetChips = chips(PRESETS.map(([k, l]) => [k, l]), "natural", (k) => {
    const preset = PRESETS.find(([key]) => key === k);
    if (!preset) return;
    Object.assign(state, preset[2]);
    contrast.set(state.contrast);
    saturation.set(state.saturation);
    exposure.set(state.exposure);
    pivot.set(state.pivot);
    levels.set(state.levels);
    paint();
  });

  const contrast = slider({
    min: 0, max: 100, step: 1, value: state.contrast,
    format: (v) => (v === 0 ? "不看纹理" : `${v}%`),
    onInput: (v) => {
      state.contrast = v;
      paint();
    },
  });
  const saturation = slider({
    min: 0, max: 100, step: 1, value: state.saturation,
    format: (v) => (v === 0 ? "不看彩度" : `${v}%`),
    onInput: (v) => {
      state.saturation = v;
      paint();
    },
  });
  const exposure = slider({
    min: 0, max: 200, step: 5, value: state.exposure,
    format: (v) => (v === 0 ? "不看亮度" : `${v}%`),
    onInput: (v) => {
      state.exposure = v;
      paint();
    },
  });
  const pivot = slider({
    min: MIN_PIVOT, max: MAX_PIVOT, step: 1, value: state.pivot,
    format: (v) => `${v}% 处`,
    onInput: (v) => {
      state.pivot = v;
      paint();
    },
  });
  const levels = slider({
    min: MIN_LEVELS, max: MAX_LEVELS, step: 1, value: state.levels,
    format: (v) => (v === 1 ? "1 层（不分层）" : `${v} 层`),
    onInput: (v) => {
      state.levels = v;
      paint();
    },
  });
  const strength = slider({
    min: 0, max: 100, step: 1, value: state.strength,
    format: (v) => (v === 0 ? "0%（等于简单平均）" : `${v}%`),
    onInput: (v) => {
      state.strength = v;
      paint();
    },
  });

  // 「要不要先把帧对齐」只有两档，seg 的文字直接换成中文
  const alignBox = el("div.seg", { role: "group" });
  const mkAlign = (value, label) => {
    const b = el("button", { type: "button", text: label, "aria-pressed": String(value === alignOn) });
    b.addEventListener("click", () => {
      alignOn = value;
      for (const n of alignNodes) n.setAttribute("aria-pressed", String(n === b));
      paint();
    });
    return b;
  };
  const alignNodes = [mkAlign(true, "先对齐"), mkAlign(false, "直接叠")];
  alignBox.append(...alignNodes);

  const fmtSeg = formatSeg(FORMATS, fmt, (v) => {
    fmt = v;
    qualityField.hidden = v === "png";
    sync();
  });
  const qualitySlider = slider({
    min: 40, max: 95, step: 1, value: quality,
    format: (v) => String(v),
    onInput: (v) => {
      quality = v;
    },
  });
  const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

  const saveBtn = primaryBtn("合成并导出", () => save());
  const clearBtn = ghostBtn("清空", () => {
    dropAll();
    syncList();
    paint();
  });

  function alignOpts(w) {
    // 小窗是缩过的：搜索上限也得跟着缩，不然窄图上「±40 像素」等于放开整幅乱找
    const k = ws.doc && ws.doc.width ? w / ws.doc.width : 1;
    return { maxShift: Math.max(2, Math.round(ALIGN_DEFAULT.maxShift * k)) };
  }

  /** 对齐一叠帧；失败的那张原样留下（融合时权重会自己把它压下去） */
  function prepFrames(base, others, w) {
    if (!alignOn) return others;
    const res = alignFrames(base, others, alignOpts(w));
    return res.frames.map((f, i) => f ?? others[i]);
  }

  function paint() {
    const ctx = ctx2d(preview);
    const w = PREVIEW_W;
    const h = PREVIEW_H;
    ctx.fillStyle = "#0e1218";
    ctx.fillRect(0, 0, w, h);
    if (!ws.doc) {
      ctx.fillStyle = "#7a8496";
      ctx.font = "12px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("先选一张图片", w / 2, h / 2);
      lastUsed = 0;
      lastLevels = 1;
      sync();
      return;
    }
    const base = pixelsOf(ws.doc.source, ws.doc.width, ws.doc.height, w, h);
    const pool = extras.length
      ? extras.map((f) => pixelsOf(f.source, f.width, f.height, w, h))
      : demoFrames(base).slice(1);
    const frames = [base, ...prepFrames(base, pool, w)];
    const res = fuseExposures(frames, w, h, { ...normalize(state), strength: extras.length ? state.strength : 100 });
    ctx.putImageData(new ImageData(res.data, w, h), 0, 0);
    lastUsed = res.count;
    lastLevels = res.levels;
    sync();
  }

  function sync() {
    const without = ws.doc ? extras.length : 0;
    const rows = [
      statRow("叠了几张", `${without + 1} 张${extras.length ? "" : "（演示）"}`),
      statRow("分层", `${lastLevels} 层${lastLevels === 1 ? "（只有一层，等于按权重逐像素加权）" : ""}`),
      statRow("对齐", alignOn ? (extras.length ? "先估平移再叠" : "演示里没别的帧") : "直接叠"),
      statRow("混合", state.strength === 0 ? "等于简单平均" : `${state.strength}%`),
      statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "—"),
    ];
    stats.replaceChildren(...rows);
    saveBtn.disabled = !ws.doc || !extras.length;
  }

  function syncList() {
    const names = extras.map((f, i) => `${i + 1}. ${f.name || "已载入的图"}`);
    list.textContent = names.length
      ? `除当前这张之外：${names.join("、")}`
      : "还没加别的曝光档 —— 只有当前这一张时，小窗用「中间档 + 压暗 + 过曝」演示这项在做什么。";
    sync();
  }

  function dropAll() {
    for (const f of extras) if (f.owns) releaseSource(f.source);
    extras = [];
  }

  pick.onchange = async () => {
    const files = Array.from(pick.files ?? []);
    pick.value = "";
    if (!files.length) return;
    ws.status.show(`正在读 ${files.length} 张…`);
    let added = 0;
    for (const file of files) {
      if (extras.length >= MAX_FRAMES) {
        ws.status.error(`最多叠 ${MAX_FRAMES} 张，多的没读`);
        break;
      }
      if (file.size > MAX_BYTES) {
        ws.status.error(`${file.name} 太大了，先缩一下`);
        continue;
      }
      try {
        const img = await decodeImage(file);
        extras.push({ source: img.source, width: img.width, height: img.height, name: file.name, owns: true, doc: null });
        added += 1;
      } catch (err) {
        ws.status.error(`读不了 ${file.name}：${err?.message ?? err}`);
      }
    }
    if (added) ws.status.done(`已读入 ${added} 张`);
    syncList();
    paint();
  };

  async function save() {
    if (!ws.doc || !extras.length) return;
    saveBtn.disabled = true;
    const label = saveBtn.textContent;
    saveBtn.textContent = "正在融合…";
    ws.status.show("正在合成…");
    try {
      const canvas = currentCanvas(ws);
      const w = canvas.width;
      const h = canvas.height;
      const ctx = ctx2d(canvas);
      const base = ctx.getImageData(0, 0, w, h);
      const pool = extras.map((f) => pixelsOf(f.source, f.width, f.height, w, h));
      const frames = [base, ...prepFrames(base, pool, w)];
      const res = fuseExposures(frames, w, h, normalize(state));
      ctx.putImageData(new ImageData(res.data, w, h), 0, 0);
      const blob = await encodeCanvas(canvas, { format: fmt, quality: quality / 100 });
      const ext = fmt === "jpeg" ? "jpg" : fmt;
      const stem = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
      download(blob, `${stem}-hdr.${ext}`);
      ws.status.done(
        isIdentity(state)
          ? `强度是 0，等于简单平均 · ${formatBytes(blob.size)}`
          : `已融合 ${res.count + 1} 张 · ${res.levels} 层 · ${formatBytes(blob.size)}`,
      );
    } catch (err) {
      ws.status.error(`合成失败：${err?.message ?? err}`);
    } finally {
      saveBtn.textContent = label;
      sync();
    }
  }

  const onImage = () => {
    // 载入的图被关掉之后，引用的 ImageBitmap 就失效了
    const alive = (ws.docs ?? []);
    extras = extras.filter((f) => {
      if (f.doc && !alive.includes(f.doc)) {
        if (f.owns) releaseSource(f.source);
        return false;
      }
      return true;
    });
    syncList();
    paint();
  };

  return {
    title: "曝光合成",
    desc: "同一场景、不同快门的几张：暗部取曝光足的，亮部取没溢出的，按对比度/彩度/亮度合适度加权，再分层融合避免交界出光晕。",
    build() {
      syncList();
      paint();
      const offs = [ws.on("load", onImage), ws.on("select", onImage), ws.on("history", onImage)];
      return {
        nodes: [
          group(
            "要叠的曝光档",
            pickBtn,
            pick,
            list,
            hint("拍这组片时尽量别动位置。手持也不要紧 —— 下面的「先对齐」会把平移估出来挪回去。"),
          ),
          group("预设", presetChips),
          group(
            "判据",
            hint("三项各占多少分量：纹理清晰的、颜色饱和的、亮度合适的更受宠。全关掉就退化成一刀切的平均。"),
            field("看纹理", contrast.input, contrast.out),
            field("看彩度", saturation.input, saturation.out),
            field("看亮度合适度", exposure.input, exposure.out),
            field("合适的位置", pivot.input, pivot.out),
            hint("「合适的位置」是高斯权重的顶点：50% 表示偏爱中间调的帧，往下调就更偏爱偏暗的那张。"),
          ),
          group(
            "融合方式",
            field("分层", levels.input, levels.out),
            hint("分层是为了防止交界处出光晕：低频（整体亮度）用大范围权重过渡，高频（边缘）用小范围，光晕就没了。1 层就是不分层。"),
            field("混合", strength.input, strength.out),
          ),
          group("对齐", alignBox, hint("先对齐：用平移把每帧挪回来再合并。转了一点点的图排不干净，那得靠裁掉边缘。")),
          group("输出", fmtSeg, qualityField),
          group("结果", preview, stats),
          group("带走", saveBtn, clearBtn, hint("导出的是全分辨率结果，不是小窗那张。小窗没加图时用的是演示素材，不会进导出。")),
        ],
        dispose() {
          offs.forEach((off) => off());
          dropAll();
        },
      };
    },
  };
}

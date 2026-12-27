// 对齐堆栈：手持拍的一串图先估出各自偏了多少像素，挪回来再平均。
//
// 为什么单开一个面板而不是塞进「多帧合成」：那个面板的界面是「第二帧」一件事，参数、增益、
// 小窗都围着两帧转；这里要的是一串帧 + 每帧一个位移 + 一个合并方式，是另一套交互。
//
// 为什么不在像素管线里：它要另外几张图的像素，管线只认当前画布。跟「多帧合成」一样，面板
// 自己完成「取画布 → 对齐 → 合并 → 编码 → 下载」，工作区状态和撤销栈都不掺和。
//
// 小窗里画的是真结果（缩到 236 宽真算一遍）：对齐的好坏全在细结构上，示意图看不出。

import { el } from "../../ui/dom.js";
import { baseName, formatBytes, stripExt } from "../../core/format.js";
import { makeCanvas, ctx2d, encodeCanvas } from "../../core/encode.js";
import { decodeImage, releaseSource } from "../../core/decode.js";
import { MODES, mergeFrames } from "../../core/multiframe.js";
import { DEFAULT as ALIGN_DEFAULT, alignFrames } from "../../core/align.js";
import { currentCanvas, download } from "../workspace.js";
import { field, group, chips, seg, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const FORMATS = ["jpeg", "png", "webp"];
const PREVIEW_W = 236;
const PREVIEW_H = 140;
const MAX_BYTES = 30 * 1024 * 1024;
const MAX_FRAMES = 12;

/** 按 cover 铺满：换过镜头比例会不一样，拉伸会把树拍成电线杆。 */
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

export function alignPanel(ws) {
  const state = { mode: MODES[0][0], strength: 100, maxShift: ALIGN_DEFAULT.maxShift };
  let extras = []; // { source, width, height, name, owns, doc }
  let fmt = "jpeg";
  let quality = 92;
  let lastAvg = 0;
  let lastShifts = [];

  const pick = el("input", { type: "file", accept: "image/*", multiple: true, hidden: true });
  const pickBtn = ghostBtn("加几张图", () => pick.click());
  const list = el("div", { class: "hint", text: "还没加别的图 —— 只有当前这一张的时候，堆栈等于不做。" });
  const preview = el("canvas", { class: "mf-pic", width: PREVIEW_W, height: PREVIEW_H });
  const stats = el("div", { class: "stats" });

  const modeBox = seg(MODES, state.mode, (v) => {
    state.mode = v;
    paint();
  });
  const strength = slider({
    min: 0, max: 100, step: 1, value: state.strength,
    format: (v) => (v === 0 ? "0%（只预览对齐）" : `${v}%`),
    onInput: (v) => {
      state.strength = v;
      paint();
    },
  });
  const range = slider({
    min: 2, max: 60, step: 1, value: state.maxShift,
    format: (v) => `±${v} 像素`,
    onInput: (v) => {
      state.maxShift = v;
      paint();
    },
  });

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

  const saveBtn = primaryBtn("对齐并合并导出", () => save());
  const clearBtn = ghostBtn("清空", () => {
    dropAll();
    syncList();
    paint();
  });

  function frameOpts(w) {
    // 小窗是缩过的：搜索上限也得跟着缩，不然窄图上「±40 像素」等于放开整幅乱找
    const k = ws.doc && ws.doc.width ? w / ws.doc.width : 1;
    return { maxShift: Math.max(2, Math.round(state.maxShift * k)) };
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
      lastAvg = 0;
      lastShifts = [];
      sync();
      return;
    }
    const base = pixelsOf(ws.doc.source, ws.doc.width, ws.doc.height, w, h);
    if (extras.length) {
      const k = PREVIEW_W / ws.doc.width;
      const others = extras.map((f) => pixelsOf(f.source, f.width, f.height, w, h));
      const res = alignFrames(base, others, frameOpts(w));
      lastShifts = res.shifts.map((s) => ({ dx: s.dx / k, dy: s.dy / k, score: s.score }));
      lastAvg = res.shifts.length
        ? res.shifts.reduce((sum, s) => sum + (s.ok ? s.score : 0), 0) / res.shifts.length
        : 0;
      const good = res.frames.filter(Boolean);
      if (good.length) {
        mergeFrames(base, good, { mode: state.mode, strength: state.strength, gain: null });
      }
    } else {
      lastShifts = [];
      lastAvg = 0;
    }
    ctx.putImageData(new ImageData(base.data, w, h), 0, 0);
    sync();
  }

  function sync() {
    const rows = [
      statRow("堆了几张", `${ws.doc ? extras.length + 1 : 0} 张`),
      statRow("平均相关", extras.length ? `${(lastAvg * 100).toFixed(1)}%` : "—"),
      statRow("偏移", lastShifts.length ? shiftLine(lastShifts) : "—"),
      statRow("当前方式", MODES.find(([k]) => k === state.mode)?.[1] ?? state.mode),
      statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "—"),
    ];
    stats.replaceChildren(...rows);
    saveBtn.disabled = !ws.doc || !extras.length;
  }

  function shiftLine(shifts) {
    const shown = shifts.slice(0, 3).map((s) => (s.score < 0.5 ? "没对上" : `${s.dx >= 0 ? "+" : ""}${s.dx.toFixed(1)}, ${s.dy >= 0 ? "+" : ""}${s.dy.toFixed(1)}`));
    return shifts.length > 3 ? `${shown.join(" / ")} 等 ${shifts.length} 张` : shown.join(" / ");
  }

  function syncList() {
    const names = extras.map((f, i) => `${i + 1}. ${f.name || "已载入的图"}`);
    list.textContent = names.length ? `除当前这张之外：${names.join("、")}` : "还没加别的图 —— 只有当前这一张的时候，堆栈等于不做。";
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
        ws.status.error(`最多堆 ${MAX_FRAMES} 张，多的没读`);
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
    saveBtn.textContent = "正在对齐…";
    ws.status.show("正在对齐并合并…");
    try {
      const canvas = currentCanvas(ws);
      const w = canvas.width;
      const h = canvas.height;
      const ctx = ctx2d(canvas);
      const base = ctx.getImageData(0, 0, w, h);
      const others = extras.map((f) => pixelsOf(f.source, f.width, f.height, w, h));
      const res = alignFrames(base, others, { maxShift: state.maxShift });
      const good = res.frames.filter(Boolean);
      if (!good.length) {
        ws.status.error("一张都对不上，把搜索范围放宽试试");
        return;
      }
      const merged = mergeFrames(base, good, { mode: state.mode, strength: state.strength, gain: null });
      ctx.putImageData(base, 0, 0);
      const blob = await encodeCanvas(canvas, { format: fmt, quality: quality / 100 });
      const ext = fmt === "jpeg" ? "jpg" : fmt;
      const stem = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
      download(blob, `${stem}-stack.${ext}`);
      const avg = res.shifts.reduce((s, v) => s + (v.ok ? v.score : 0), 0) / res.shifts.length;
      ws.status.done(`已合并 ${merged.count + 1} 张 · 平均相关 ${(avg * 100).toFixed(1)}% · ${formatBytes(blob.size)}`);
    } catch (err) {
      ws.status.error(`对齐失败：${err?.message ?? err}`);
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
    title: "对齐堆栈",
    desc: "手持拍的一串图：先估出每张偏了多少像素（只做平移），挪回来再按选的方式合并。相机架稳的时候对齐结果是 0, 0，等于直接平均。",
    build() {
      syncList();
      paint();
      const offs = [ws.on("load", onImage), ws.on("select", onImage), ws.on("history", onImage)];
      return {
        nodes: [
          group(
            "要堆的图",
            pickBtn,
            pick,
            list,
            hint("同一场景、同一次拍摄的一串图最有效。曝光不一样也没关系，合并时增益会自动对齐。"),
          ),
          group(
            "怎么合并",
            modeBox,
            hint("多帧平均：随机噪声按 1/√张数 掉下去。按亮度取最佳：逐像素挑曝光最合适的那张。"),
          ),
          group("强度", field("混合", strength.input, strength.out)),
          group("对齐范围", field("最远找多远", range.input, range.out), hint("手抖越大给越大。放太宽会在没有纹理的地方乱对，那时候把范围收窄些。")),
          group("输出", fmtSeg, qualityField),
          group("结果", preview, stats),
          group("带走", saveBtn, clearBtn, hint("导出的是全分辨率结果，不是小窗那张。对齐只做平移，转了一点点的图还会有残影。")),
        ],
        dispose() {
          offs.forEach((off) => off());
          dropAll();
        },
      };
    },
  };
}

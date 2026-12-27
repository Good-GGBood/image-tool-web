// 多帧合成：把另一张（同场景、不同曝光或不同瞬间）的图与当前这张合成一张。
//
// 为什么不在像素管线里：它要第二张图的像素，而管线只认当前画布。跟「元数据写回」一样，
// 面板自己完成「取画布 → 合成 → 编码 → 下载」，工作区状态和撤销栈都不掺和。
//
// 小窗里画的是真结果（缩到 236 宽算一遍），不是示意图 —— 这个操作的差别全在暗部噪声和
// 高光细节上，用示意图看不出任何东西。

import { el } from "../../ui/dom.js";
import { baseName, formatBytes, stripExt } from "../../core/format.js";
import { makeCanvas, ctx2d, encodeCanvas } from "../../core/encode.js";
import { releaseSource } from "../../core/decode.js";
import { createImagePicker } from "../../core/image-import.js";
import { DEFAULT, MODES, autoGain, meanLuma, mergeFrames } from "../../core/multiframe.js";
import { currentCanvas, download } from "../workspace.js";
import { field, group, chips, seg, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const FORMATS = ["jpeg", "png", "webp"];
const PREVIEW_W = 236;
const PREVIEW_H = 140;
const MAX_BYTES = 30 * 1024 * 1024;

/** 按 cover 铺满：两张比例多半不同，拉伸会把树拍成电线杆。 */
function drawCover(ctx, src, sw, sh, w, h) {
  const k = Math.max(w / sw, h / sh);
  const dw = sw * k;
  const dh = sh * k;
  ctx.drawImage(src, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

/** 把一帧按目标尺寸铺成像素（cover，边缘裁掉）。 */
function pixelsOf(src, sw, sh, w, h) {
  const ctx = ctx2d(makeCanvas(w, h));
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, w, h);
  drawCover(ctx, src, sw, sh, w, h);
  return { data: ctx.getImageData(0, 0, w, h).data, width: w, height: h };
}

export function multiframePanel(ws) {
  const state = { mode: DEFAULT.mode, strength: DEFAULT.strength, manual: false, gain: 1 };
  let frame = null; // { source, width, height, name, doc }
  let ownsFrame = false; // 自己解码出来的要负责释放，从已载入的图里选的不动
  let autoShown = 1;
  let fmt = "jpeg";

  const picker = createImagePicker();
  const pick = el("input", { type: "file", accept: "image/*", hidden: true });
  const pickBtn = ghostBtn("选第二张图", () => pick.click());
  let srcChips = el("div", { class: "chips" });
  const frameName = el("div", { class: "hint", text: "还没选第二帧" });
  const preview = el("canvas", { class: "mf-pic", width: PREVIEW_W, height: PREVIEW_H });
  const stats = el("div", { class: "stats" });

  const modeBox = seg(MODES, state.mode, (v) => {
    state.mode = v;
    paint();
  });
  const strength = slider({
    min: 0, max: 100, step: 1, value: state.strength,
    format: (v) => `${v}%`,
    onInput: (v) => {
      state.strength = v;
      paint();
    },
  });
  const gain = slider({
    min: 0.25, max: 4, step: 0.05, value: 1,
    format: (v) => `×${v.toFixed(2)}`,
    onInput: (v) => {
      state.gain = v;
      paint();
    },
  });
  const gainField = field("手动增益", gain.input, gain.out);
  gainField.hidden = true;
  const gainSeg = seg([["auto", "自动"], ["manual", "手动"]], "auto", (v) => {
    state.manual = v === "manual";
    gainField.hidden = !state.manual;
    paint();
  });

  const fmtSeg = formatSeg(FORMATS, fmt, (v) => {
    fmt = v;
    qualityField.hidden = v === "png";
    sync();
  });
  let qualityValue = 92;
  const qualitySlider = slider({
    min: 40, max: 95, step: 1, value: qualityValue,
    format: (v) => String(v),
    onInput: (v) => {
      qualityValue = v;
    },
  });
  const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

  const saveBtn = primaryBtn("合成并导出", () => save());

  function optsFor(w, h) {
    return {
      mode: state.mode,
      strength: state.strength,
      gain: state.manual ? state.gain : autoShown,
    };
  }

  /** 小窗里真算一遍缩略合成。 */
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
      sync();
      return;
    }
    const base = pixelsOf(ws.doc.source, ws.doc.width, ws.doc.height, w, h);
    if (frame) {
      const other = pixelsOf(frame.source, frame.width, frame.height, w, h);
      autoShown = autoGain(meanLuma(base.data, w, h), meanLuma(other.data, w, h));
      mergeFrames(base, [other], optsFor(w, h));
    }
    ctx.putImageData(new ImageData(base.data, w, h), 0, 0);
    sync();
  }

  function sync() {
    stats.replaceChildren(
      statRow("第二帧", frame ? `${frame.width} × ${frame.height}` : "—"),
      statRow("自动增益", frame ? `×${autoShown.toFixed(2)}` : "—"),
      statRow("当前方式", state.manual ? `手动 ×${state.gain.toFixed(2)}` : "自动"),
      statRow("强度", `${state.strength}%`),
      statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "—"),
    );
    saveBtn.disabled = !ws.doc || !frame;
  }

  /** 别的已载入图可以一点就用，不用每次去硬盘找。 */
  function syncSources() {
    const others = (ws.docs ?? []).filter((d) => d !== ws.doc);
    const picked = frame?.doc ? others.indexOf(frame.doc) : -1;
    const next = chips(
      others.length ? others.map((d, i) => [String(i), d.name || d.file?.name || `图 ${i + 1}`]) : [["", "没有别的图"]],
      picked >= 0 ? String(picked) : "",
      (value) => {
        const doc = others[Number(value)];
        if (doc) useDoc(doc);
      },
    );
    srcChips.replaceWith(next);
    srcChips = next;
    sync();
  }

  function useDoc(doc) {
    dropFrame();
    frame = { source: doc.source, width: doc.width, height: doc.height, name: doc.name, doc };
    frameName.textContent = `第二帧：${doc.name || doc.file?.name || "已载入的图"}`;
    paint();
  }

  function dropFrame() {
    picker.cancel();
    if (frame && ownsFrame) releaseSource(frame.source);
    frame = null;
    ownsFrame = false;
  }

  pick.onchange = async () => {
    const file = pick.files?.[0];
    pick.value = "";
    if (!file) return;
    if (file.size > MAX_BYTES) {
      ws.status.error("这张图太大了，先缩一下再合成");
      return;
    }
    ws.status.show("正在读第二帧…");
    try {
      const img = await picker.read(file);
      if (!img) { ws.status.done(); return; }
      dropFrame();
      frame = { source: img.source, width: img.width, height: img.height, name: file.name, doc: null };
      ownsFrame = true;
      frameName.textContent = `第二帧：${file.name}`;
      ws.status.done(`已读入 ${img.width} × ${img.height}`);
      syncSources();
      paint();
    } catch (err) {
      ws.status.error(`读不了这张图：${err?.message ?? err}`);
    }
  };

  async function save() {
    if (!ws.doc || !frame) return;
    saveBtn.disabled = true;
    const label = saveBtn.textContent;
    saveBtn.textContent = "正在合成…";
    ws.status.show("正在合成…");
    try {
      const canvas = currentCanvas(ws);
      const w = canvas.width;
      const h = canvas.height;
      const ctx = ctx2d(canvas);
      const base = ctx.getImageData(0, 0, w, h);
      const other = pixelsOf(frame.source, frame.width, frame.height, w, h);
      const res = mergeFrames(base, [other], optsFor(w, h));
      ctx.putImageData(base, 0, 0);
      const blob = await encodeCanvas(canvas, { format: fmt, quality: qualityValue / 100 });
      const ext = fmt === "jpeg" ? "jpg" : fmt;
      const stem = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
      download(blob, `${stem}-merge.${ext}`);
      ws.status.done(`已合成 ${formatBytes(blob.size)} · 增益 ×${(res.gains[0] ?? 1).toFixed(2)}`);
    } catch (err) {
      ws.status.error(`合成失败：${err?.message ?? err}`);
    } finally {
      saveBtn.textContent = label;
      sync();
    }
  }

  const onImage = () => {
    // 选的那帧如果被关掉了，清干净，免得拿着失效的 ImageBitmap 去画
    if (frame?.doc && !(ws.docs ?? []).includes(frame.doc)) dropFrame();
    syncSources();
    paint();
  };

  return {
    title: "多帧合成",
    desc: "同一场景拍了两张：平均能让随机噪声掉一半，按亮度取最佳能让暗部借亮帧的曝光。两张曝光不一样也没关系，增益会自动对齐。",
    build() {
      syncSources();
      paint();
      const offs = [ws.on("load", onImage), ws.on("select", onImage)];
      return {
        nodes: [
          group(
            "第二帧",
            srcChips,
            pickBtn,
            pick,
            frameName,
            hint("机位不动、同一场景拍的两张最有效。错开了会有重影 —— 这里不做对齐。"),
          ),
          group(
            "怎么合成",
            modeBox,
            hint("多帧平均：噪声按 1/√2 掉下去，画面结构不动。按亮度取最佳：逐像素挑曝光最合适的那帧，暗部借亮帧、亮部借暗帧。"),
          ),
          group("强度", field("混合", strength.input, strength.out), gainSeg, gainField),
          group("输出", fmtSeg, qualityField),
          group("结果", preview, stats),
          group("带走", saveBtn, hint("合成要读两整张像素，图大了会停一下。导出的是全分辨率结果，不是小窗那张。")),
        ],
        dispose() {
          offs.forEach((off) => off());
          dropFrame();
        },
      };
    },
  };
}

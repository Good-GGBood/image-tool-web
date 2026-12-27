// 时间合成：把同一机位的连拍压成一张，留下「这几十秒里出现过的东西」。
//
// 为什么不塞进「多帧合成」：那个面板的活是把随机噪声按 1/√2 压掉（所以它要平均），
// 这里的活正相反 —— 平均会把车灯、星星、云丝一起抹平，要的是「这段时间里最亮的那个样子」。
// 判据、模式、失败模式都不一样，混在一个面板里用户没法分别调。
//
// 为什么不在像素管线里：它要另外几张图的像素，管线只认当前画布。跟「多帧合成」「对齐堆栈」
// 「曝光合成」「去鬼影」一样，面板自己完成「取画布 → 合成 → 编码 → 下载」，工作区状态和
// 撤销栈都不掺和。
//
// 小窗里画的是真结果（缩到 236 宽真算一遍）：一叠图叠出来是什么样，只看小窗。

import { el } from "../../ui/dom.js";
import { baseName, formatBytes, stripExt } from "../../core/format.js";
import { makeCanvas, ctx2d, encodeCanvas } from "../../core/encode.js";
import { decodeImage, releaseSource } from "../../core/decode.js";
import { MODES, DEFAULT, MIN_THRESHOLD, MAX_THRESHOLD, normalize, stackFrames } from "../../core/timestack.js";
import { currentCanvas, download } from "../workspace.js";
import { field, group, seg, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const FORMATS = ["jpeg", "png", "webp"];
const PREVIEW_W = 236;
const PREVIEW_H = 140;
const MAX_BYTES = 30 * 1024 * 1024;
const MAX_FRAMES = 16;

/** 按 cover 铺满：机位没动时比例本来一样，拉伸只是保险。 */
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

/**
 * 没加图时的小窗演示：在基准图上凭空点几颗「移动中的灯」，做成一条斜穿画面的轨迹。
 *
 * 这不只是摆样子 —— 它正好是「取最亮」唯一能出效果的那类素材（星轨、车灯、焰火），
 * 用户一看就知道这个面板是干什么的。
 */
function demoFrames(base, w, h) {
  const COUNT = 6;
  const out = [];
  for (let f = 0; f < COUNT; f += 1) {
    const data = base.data.slice();
    const t = f / (COUNT - 1);
    const cx = w * (0.1 + t * 0.8);
    const cy = h * (0.78 - t * 0.55);
    for (let k = 0; k < 5; k += 1) {
      const x = Math.round(cx - k * 2.5);
      const y = Math.round(cy + k * 1.6);
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const fall = 1 - k / 5;
      const i = (y * w + x) * 4;
      const add = [240, 190, 120].map((c) => Math.round(c * fall));
      data[i] = Math.min(255, data[i] + add[0]);
      data[i + 1] = Math.min(255, data[i + 1] + add[1]);
      data[i + 2] = Math.min(255, data[i + 2] + add[2]);
    }
    out.push({ data, width: w, height: h });
  }
  return out;
}

export function timestackPanel(ws) {
  const state = { mode: DEFAULT.mode, threshold: DEFAULT.threshold, fade: DEFAULT.fade, strength: DEFAULT.strength };
  let extras = []; // { source, width, height, name, owns, doc }
  let fmt = "jpeg";
  let quality = 92;
  let lastKept = 0;
  let lastCount = 0;

  const pick = el("input", { type: "file", accept: "image/*", multiple: true, hidden: true });
  const pickBtn = ghostBtn("加几张图", () => pick.click());
  const list = el("div", { class: "hint", text: "还没加别的图 —— 两张起才叠得起来。" });
  const preview = el("canvas", { class: "mf-pic", width: PREVIEW_W, height: PREVIEW_H });
  const stats = el("div", { class: "stats" });

  const modeBox = seg(
    MODES.map(([key, label]) => [key, label]),
    state.mode,
    (v) => {
      state.mode = v;
      sync();
      paint();
    }
  );
  const threshold = slider({
    min: MIN_THRESHOLD, max: MAX_THRESHOLD, step: 1, value: state.threshold,
    format: (v) => (v === 0 ? "比底色亮一点就算" : `比底色亮 ${v} 级`),
    onInput: (v) => {
      state.threshold = v;
      paint();
    },
  });
  const fade = slider({
    min: 0, max: 100, step: 1, value: state.fade,
    format: (v) => (v === 0 ? "整段一样重" : `头尾各 ${v}%`),
    onInput: (v) => {
      state.fade = v;
      paint();
    },
  });
  const fadeField = field("淡入淡出", fade.input, fade.out);
  const strength = slider({
    min: 0, max: 100, step: 1, value: state.strength,
    format: (v) => (v === 0 ? "0%（只看不改）" : `${v}%`),
    onInput: (v) => {
      state.strength = v;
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

  const saveBtn = primaryBtn("合成并导出", () => save());
  const clearBtn = ghostBtn("清空", () => {
    dropAll();
    syncList();
    paint();
  });

  /** 小窗与导出用同一套流程，只有分辨率不同。 */
  function stackOf(base, others) {
    const res = stackFrames([base, ...others], base.width, base.height, {
      mode: state.mode,
      threshold: state.threshold,
      fade: state.fade,
      strength: state.strength,
    });
    return res;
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
      lastKept = 0;
      lastCount = 0;
      sync();
      return;
    }
    const base = pixelsOf(ws.doc.source, ws.doc.width, ws.doc.height, w, h);
    const others = extras.length
      ? extras.map((f) => pixelsOf(f.source, f.width, f.height, w, h))
      : demoFrames(base, w, h);
    const res = stackOf(base, others);
    lastKept = res.touched;
    lastCount = res.count;
    ctx.putImageData(new ImageData(res.data, w, h), 0, 0);
    sync();
  }

  function modeText() {
    const found = MODES.find((m) => m[0] === state.mode);
    return found ? found[1] : state.mode;
  }

  function sync() {
    const demo = ws.doc && !extras.length;
    const rows = [
      statRow("叠了几张", ws.doc ? `${lastCount || extras.length + 1} 张${demo ? "（演示）" : ""}` : "—"),
      statRow("留下了多少", lastKept ? `${lastKept} 个像素` : "没有变化"),
      statRow("当前方式", modeText()),
      statRow("门槛", `比底色亮 ${state.threshold} 级以上`),
      statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "—"),
    ];
    stats.replaceChildren(...rows);
    fadeField.hidden = state.mode === "brightest";
    saveBtn.disabled = !ws.doc || !extras.length;
    saveBtn.textContent = extras.length ? "合成并导出" : "合成并导出（要两张）";
  }

  function syncList() {
    const names = extras.map((f, i) => `${i + 1}. ${f.name || "已载入的图"}`);
    list.textContent = names.length
      ? `除当前这张之外：${names.join("、")}`
      : "还没加别的图 —— 两张起才叠得起来。";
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
        ws.status.error(`最多 ${MAX_FRAMES} 张，多的没读`);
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
    saveBtn.textContent = "正在叠…";
    ws.status.show("正在把这一叠压成一张…");
    try {
      const canvas = currentCanvas(ws);
      const w = canvas.width;
      const h = canvas.height;
      const ctx = ctx2d(canvas);
      const base = ctx.getImageData(0, 0, w, h);
      const others = extras.map((f) => ({
        ...pixelsOf(f.source, f.width, f.height, w, h),
      }));
      const res = stackOf({ data: base.data, width: w, height: h }, others);
      const out = ctx2d(makeCanvas(w, h));
      out.putImageData(new ImageData(res.data, w, h), 0, 0);
      const blob = await encodeCanvas(out.canvas, { format: fmt, quality: quality / 100 });
      const ext = fmt === "jpeg" ? "jpg" : fmt;
      const stem = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
      download(blob, `${stem}-timestack.${ext}`);
      ws.status.done(
        res.touched
          ? `叠了 ${res.count} 张，改了 ${res.touched} 个像素 · ${formatBytes(blob.size)}`
          : `这一叠没有可叠的东西，导出的是原样 · ${formatBytes(blob.size)}`
      );
    } catch (err) {
      ws.status.error(`时间合成失败：${err?.message ?? err}`);
    } finally {
      saveBtn.textContent = label;
      sync();
    }
  }

  const onImage = () => {
    // 载入的图被关掉之后，引用的 ImageBitmap 就失效了
    const alive = ws.docs ?? [];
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
    title: "时间合成",
    desc: "同一机位的连拍压成一张：星轨、车灯、云丝这些只在时间里存在的东西会留下来，中间走过的路人反而被最亮那张盖掉。",
    build() {
      syncList();
      paint();
      const offs = [ws.on("load", onImage), ws.on("select", onImage), ws.on("history", onImage)];
      return {
        nodes: [
          group(
            "这一叠",
            pickBtn,
            pick,
            list,
            hint("机位别动：动了的话先过一遍「对齐堆栈」，这个面板不做配准。")
          ),
          group(
            "合成方式",
            modeBox,
            hint("取最亮给星轨和车灯；累积叠加给光绘（越叠越亮）；平均给云彩拉丝。"),
          ),
          group(
            "判据",
            field("多亮才算", threshold.input, threshold.out),
            hint("门槛量的是「比这片地方的底色亮多少」，不是绝对亮度 —— 夜空本身就有二十几级。"),
          ),
          group("权重", fadeField, hint("只在累积和平均里生效：头尾各轻一点，免得轨迹两头硬切。")),
          group("强度", field("混合", strength.input, strength.out), hint("0% 时逐字节等于第一张。")),
          group("输出", fmtSeg, qualityField),
          group("结果", preview, stats),
          group("带走", saveBtn, clearBtn, hint("导出的是全分辨率结果，不是小窗那张。")),
        ],
        dispose() {
          offs.forEach((off) => off());
          dropAll();
        },
      };
    },
  };
}

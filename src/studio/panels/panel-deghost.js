// 去鬼影：同一场景拍了一叠，中间有人走过、树叶被风吹动。直接叠起来是半透明的人影。
//
// 为什么不塞进「曝光合成」：那个面板的活是把不同曝光的盲区互补，输出一张宽容度更高的图；
// 这里的活是「把不属于这个场景的东西择出去」。判据、参数、失败模式都不一样，混在一个面板里
// 用户没法分别调。两个面板都把帧的处理交给 core，可以先后用：先曝光合成，再拿去鬼影。
//
// 为什么不在像素管线里：它要另外几张图的像素，管线只认当前画布。跟「多帧合成」「对齐堆栈」
// 一样，面板自己完成「取画布 → 对齐 → 去鬼影 → 编码 → 下载」，工作区状态和撤销栈都不掺和。
//
// 小窗里画的是真结果（缩到 236 宽真算一遍）：鬼影有没有去掉，只看小窗。

import { el } from "../../ui/dom.js";
import { baseName, formatBytes, stripExt } from "../../core/format.js";
import { makeCanvas, ctx2d, encodeCanvas } from "../../core/encode.js";
import { decodeImage, releaseSource } from "../../core/decode.js";
import { DEFAULT as ALIGN_DEFAULT, alignFrames } from "../../core/align.js";
import { DEFAULT as DEGHOST_DEFAULT, removeGhosts } from "../../core/deghost.js";
import { currentCanvas, download } from "../workspace.js";
import { field, group, seg, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const FORMATS = ["jpeg", "png", "webp"];
const PREVIEW_W = 236;
const PREVIEW_H = 140;
const MAX_BYTES = 30 * 1024 * 1024;
const MAX_FRAMES = 12;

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

export function deghostPanel(ws) {
  const state = { tolerance: DEGHOST_DEFAULT.tolerance, strength: DEGHOST_DEFAULT.strength, alignOn: true, maxShift: ALIGN_DEFAULT.maxShift };
  let extras = []; // { source, width, height, name, owns, doc }
  let fmt = "jpeg";
  let quality = 92;
  let lastGhosts = 0;
  let lastDonor = "—";

  const pick = el("input", { type: "file", accept: "image/*", multiple: true, hidden: true });
  const pickBtn = ghostBtn("加几张图", () => pick.click());
  const list = el("div", { class: "hint", text: "还没加别的图 —— 至少要有三张才能判断谁对。" });
  const preview = el("canvas", { class: "mf-pic", width: PREVIEW_W, height: PREVIEW_H });
  const stats = el("div", { class: "stats" });

  const alignBox = seg(
    [
      [1, "先对齐"],
      [0, "直接叠"],
    ],
    state.alignOn ? 1 : 0,
    (v) => {
      state.alignOn = v === 1;
      paint();
    }
  );
  const tolerance = slider({
    min: 2, max: 60, step: 1, value: state.tolerance,
    format: (v) => `差 ${v} 级`,
    onInput: (v) => {
      state.tolerance = v;
      paint();
    },
  });
  const strength = slider({
    min: 0, max: 100, step: 1, value: state.strength,
    format: (v) => (v === 0 ? "0%（只看不改）" : `${v}%`),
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
  const rangeField = field("最远找多远", range.input, range.out);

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

  const saveBtn = primaryBtn("去鬼影并导出", () => save());
  const clearBtn = ghostBtn("清空", () => {
    dropAll();
    syncList();
    paint();
  });

  /** 两张有多大比例对得上（每 4 个像素抽一个，够用且快）。 */
  function agreeRatio(a, b, tolerance) {
    let same = 0;
    let total = 0;
    for (let i = 0; i < a.length; i += 16) {
      total += 1;
      const d = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
      if (d <= tolerance * 3) same += 1;
    }
    return total ? same / total : 0;
  }

  /**
   * 小窗与导出用同一套流程：先把帧对齐，再交给 core 判谁不对劲。
   *
   * 对不齐就退货。参考帧上有个人挡着的时候，位移估计会被那一大块亮内容带偏 ——
   * 实测一张干净图和它错开 3 像素能对上九成多，被亮块带偏之后只剩两成还越对越糟。
   * 所以要求「对上五成以上，而且比不对齐明显更好」，否则就当这张没挪。
   */
  function stackOf(base, others, opts) {
    const tol = state.tolerance;
    let frames = others.map((f) => f.data);
    if (state.alignOn && others.length) {
      // alignFrames 交回来的是 {data,width,height}，去鬼影只要像素
      const res = alignFrames(base, others, opts);
      frames = others.map((f, i) => {
        const got = res.frames[i];
        if (!got) return f.data;
        const before = agreeRatio(base.data, f.data, tol);
        const after = agreeRatio(base.data, got.data, tol);
        return after >= 0.5 && after >= before + 0.05 ? got.data : f.data;
      });
    }
    const res = removeGhosts(base.data, frames, base.width, base.height, {
      tolerance: tol,
      strength: state.strength,
    });
    return { res };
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
      lastGhosts = 0;
      lastDonor = "—";
      sync();
      return;
    }
    const base = pixelsOf(ws.doc.source, ws.doc.width, ws.doc.height, w, h);
    if (extras.length) {
      const k = ws.doc.width ? ws.doc.width / w : 1;
      const others = extras.map((f) => pixelsOf(f.source, f.width, f.height, w, h));
      const { res } = stackOf(base, others, {
        maxShift: Math.max(2, Math.round(state.maxShift / k)),
      });
      lastGhosts = res.replaced;
      lastDonor = donorLine(res.donor);
      ctx.putImageData(new ImageData(res.data, w, h), 0, 0);
    } else {
      lastGhosts = 0;
      lastDonor = "—";
      ctx.putImageData(new ImageData(base.data, w, h), 0, 0);
    }
    sync();
  }

  function donorLine(donor) {
    const parts = [];
    for (let i = 1; i < donor.length; i += 1) {
      if (donor[i] > 0) parts.push(`第 ${i + 1} 张 ${donor[i]} 处`);
    }
    return parts.length ? parts.join("、") : "没用到别人的像素";
  }

  function sync() {
    const rows = [
      statRow("一共几张", `${ws.doc ? extras.length + 1 : 0} 张`),
      statRow("去掉了多少", lastGhosts ? `${lastGhosts} 个像素` : "没找到鬼影"),
      statRow("谁补上的", lastDonor),
      statRow("判据", `差 ${state.tolerance} 级以上才算`),
      statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "—"),
    ];
    stats.replaceChildren(...rows);
    rangeField.hidden = !state.alignOn;
    saveBtn.disabled = !ws.doc || !extras.length;
    saveBtn.textContent = extras.length + 1 < 3 ? "去鬼影并导出（要三张）" : "去鬼影并导出";
  }

  function syncList() {
    const names = extras.map((f, i) => `${i + 1}. ${f.name || "已载入的图"}`);
    list.textContent = names.length
      ? `除当前这张之外：${names.join("、")}`
      : "还没加别的图 —— 至少要有三张才能判断谁对。";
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
    saveBtn.textContent = "正在算…";
    ws.status.show("正在对齐并去掉鬼影…");
    try {
      const canvas = currentCanvas(ws);
      const w = canvas.width;
      const h = canvas.height;
      const ctx = ctx2d(canvas);
      const base = ctx.getImageData(0, 0, w, h);
      const others = extras.map((f) => pixelsOf(f.source, f.width, f.height, w, h));
      const { res } = stackOf(base, others, { maxShift: state.maxShift });
      const out = ctx2d(makeCanvas(w, h));
      out.putImageData(new ImageData(res.data, w, h), 0, 0);
      const blob = await encodeCanvas(out.canvas, { format: fmt, quality: quality / 100 });
      const ext = fmt === "jpeg" ? "jpg" : fmt;
      const stem = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
      download(blob, `${stem}-deghost.${ext}`);
      ws.status.done(
        res.replaced
          ? `去掉了 ${res.replaced} 个像素 · ${formatBytes(blob.size)}`
          : `没找到鬼影，导出的是原样 · ${formatBytes(blob.size)}`
      );
    } catch (err) {
      ws.status.error(`去鬼影失败：${err?.message ?? err}`);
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
    title: "去鬼影",
    desc: "同一场景拍了一叠，中间有人走过或者树叶动了：先对齐，再逐像素看「是不是只有这一张这么说」，是的话换成多数派那一张的像素。",
    build() {
      syncList();
      paint();
      const offs = [ws.on("load", onImage), ws.on("select", onImage), ws.on("history", onImage)];
      return {
        nodes: [
          group(
            "要去的图",
            pickBtn,
            pick,
            list,
            hint("至少三张：两张的时候分不出谁对。手持拍的话打开下面的「先对齐」。"),
          ),
          group(
            "机位",
            alignBox,
            rangeField,
            hint("帧之间错开了就选「先对齐」。只做平移，转了一点的图还会有残影。"),
          ),
          group(
            "判据",
            field("差多少才算", tolerance.input, tolerance.out),
            hint("按亮度差看：其余几张彼此对得上、只有这张不一样，才算鬼影。其余几张自己也吵起来的地方不动。"),
          ),
          group("强度", field("混合", strength.input, strength.out)),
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

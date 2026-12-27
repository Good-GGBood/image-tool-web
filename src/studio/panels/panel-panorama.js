// 全景拼接：把一串有重叠的照片接成一张宽图（柱面展开 + 剖面相关 + 羽化融合）。
//
// 为什么单开一个面板，不塞进「拼接」：那个是排版（并排放，不认内容），这个要
// 先估出相邻两张差多少像素，再按估出来的位置叠上去、在重叠区里羽化。两者的
// 参数、失败条件、结果都不重合。
//
// 为什么不在像素管线里：它吃的是**几张**图的像素，管线只认当前画布。跟「拼接」
// 「对齐堆栈」一样，面板自己完成「取图 → 投影 → 对齐 → 融合 → 编码 → 下载」，
// 工作区状态和撤销栈都不掺和。
//
// 小窗里画的是真结果（缩到 220 宽真算一遍）：对齐的好坏全在细结构上，
// 画个示意图看不出接缝对不对。

import { el } from "../../ui/dom.js";
import { baseName, formatBytes, stripExt } from "../../core/format.js";
import { makeCanvas, ctx2d, encodeCanvas } from "../../core/encode.js";
import {
  DEFAULT as PANO_DEFAULT,
  MIN_FOV,
  MAX_FOV,
  MAX_BLEND,
  cylinderWidth,
  stitchFrames,
  describe,
} from "../../core/panorama.js";
import { download } from "../workspace.js";
import { field, group, chips, seg, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const FORMATS = ["jpeg", "png", "webp"];
const PREVIEW_W = 220;
const MAX_FRAMES = 8;
/** 输出像素上限：再大浏览器先崩，用户看到的是白屏而不是报错。 */
const MAX_OUT_PIXELS = 60e6;

/** 按 cover 铺满目标框：同机位连拍的比例本来就一样，比例不同时裁掉边比拉伸好看。 */
function drawCover(ctx, src, sw, sh, w, h) {
  const k = Math.max(w / sw, h / sh);
  const dw = sw * k;
  const dh = sh * k;
  ctx.drawImage(src, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

/** 把一张图取成 w×h 的像素（cover 裁切，背景黑）。 */
function pixelsOf(src, sw, sh, w, h) {
  const ctx = ctx2d(makeCanvas(w, h));
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, w, h);
  drawCover(ctx, src, sw, sh, w, h);
  return { data: ctx.getImageData(0, 0, w, h).data, width: w, height: h };
}

export function panoramaPanel(ws) {
  const opts = { ...PANO_DEFAULT, format: "jpeg", quality: 92, frameEdge: 0 };
  const info = el("div.stats");
  const orderHost = el("div.batch-list");

  let cache = null; // { key, result, scale }
  let lastShifts = [];

  const fovSlider = slider({
    min: MIN_FOV, max: MAX_FOV, step: 1, value: opts.fov,
    format: (v) => `${v}°`,
    onInput: (v) => {
      opts.fov = v;
      invalidate();
    },
  });
  const blendSlider = slider({
    min: 0, max: MAX_BLEND, step: 1, value: opts.blend,
    format: (v) => `${v} px`,
    onInput: (v) => {
      opts.blend = v;
      invalidate();
    },
  });
  const exposureSeg = seg(
    [["on", "开"], ["off", "关"]],
    opts.exposure ? "on" : "off",
    (v) => {
      opts.exposure = v === "on";
      invalidate();
    },
  );
  const edgeChips = chips(
    [[0, "原尺寸"], [2400, "2400"], [1600, "1600"]],
    opts.frameEdge,
    (v) => {
      opts.frameEdge = v;
      invalidate();
    },
  );
  const fmtSeg = formatSeg(FORMATS, opts.format, (v) => {
    opts.format = v;
    qualityField.hidden = v === "png";
  });
  const qualitySlider = slider({
    min: 40, max: 95, step: 1, value: Math.round(opts.quality),
    format: (v) => String(v),
    onInput: (v) => {
      opts.quality = v;
    },
  });
  const qualityField = field("质量", qualitySlider.input, qualitySlider.out);
  qualityField.hidden = false;

  const saveBtn = primaryBtn("拼接并下载", () => save());
  const clearBtn = ghostBtn("清空列表", () => {
    ws.clearDocs();
  });

  function invalidate() {
    cache = null;
    draw();
    sync();
  }

  /** 预览帧的尺寸：按第一张的比例定，所有帧取成同一尺寸 —— 算法要求同尺寸。 */
  function previewSize() {
    const d = ws.docs[0];
    const h = Math.max(80, Math.round((PREVIEW_W * d.height) / d.width));
    return { w: PREVIEW_W, h };
  }

  function previewFrames() {
    const { w, h } = previewSize();
    return ws.docs.map((d) => pixelsOf(d.source, d.width, d.height, w, h));
  }

  function computePreview() {
    const key = `${ws.docs.map((d) => `${d.width}x${d.height}`).join(",")}|${opts.fov}|${opts.blend}|${opts.exposure}`;
    if (cache && cache.key === key) return cache;
    const frames = previewFrames();
    const result = stitchFrames(frames, opts);
    lastShifts = result && !result.failed ? result.shifts : [];
    cache = { key, result, frames };
    return cache;
  }

  function draw() {
    ws.drawCustom = () => {
      if (!ws.docs.length) {
        lastShifts = [];
        ws.render();
        return;
      }
      const { result } = computePreview();
      const c = ws.canvas;
      if (!result) {
        // 只有一张：画它自己
        const { w, h } = previewSize();
        c.width = w;
        c.height = h;
        c.style.width = `${w}px`;
        c.style.height = `${h}px`;
        ctx2d(c).putImageData(new ImageData(previewFrames()[0].data, w, h), 0, 0);
        ws.preview = { width: w, height: h, out: { width: ws.docs[0].width, height: ws.docs[0].height }, scale: 1 };
        return;
      }
      const src = result.failed ? cache.frames[0] : result;
      const srcW = result.failed ? previewSize().w : result.width;
      const srcH = result.failed ? previewSize().h : result.height;
      const boxW = Math.max(80, ws.stage.clientWidth - 40);
      const boxH = Math.max(80, ws.stage.clientHeight - 40);
      const k = Math.min(1, boxW / srcW, boxH / srcH);
      c.width = Math.max(1, Math.round(srcW * k));
      c.height = Math.max(1, Math.round(srcH * k));
      c.style.width = `${c.width}px`;
      c.style.height = `${c.height}px`;
      const ctx = ctx2d(c);
      const tmp = makeCanvas(srcW, srcH);
      ctx2d(tmp).putImageData(new ImageData(src.data, srcW, srcH), 0, 0);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(tmp, 0, 0, c.width, c.height);
      ws.preview = { width: c.width, height: c.height, out: { width: srcW, height: srcH }, scale: k };
    };
    ws.render();
    renderOrder();
  }

  function renderOrder() {
    orderHost.replaceChildren();
    if (!ws.docs.length) {
      orderHost.append(el("div.doc-empty", { text: "还没有图片 —— 先拖几张图到画布上" }));
      return;
    }
    ws.docs.forEach((d, i) => {
      const up = el("button.doc-del", { type: "button", text: "↑", title: "往前挪", "aria-label": `把 ${d.file.name} 往前挪` });
      const down = el("button.doc-del", { type: "button", text: "↓", title: "往后挪", "aria-label": `把 ${d.file.name} 往后挪` });
      up.addEventListener("click", (e) => {
        e.stopPropagation();
        move(i, i - 1);
      });
      down.addEventListener("click", (e) => {
        e.stopPropagation();
        move(i, i + 1);
      });
      orderHost.append(
        el("div.batch-row", {},
          el("span.batch-name", { text: `${i + 1}. ${d.file.name}` }),
          el("span.batch-size", { text: `${d.width} × ${d.height}` }),
          up,
          down,
        ),
      );
    });
  }

  function move(from, to) {
    if (to < 0 || to >= ws.docs.length) return;
    const order = ws.docs.map((_, i) => i);
    order.splice(to, 0, order.splice(from, 1)[0]);
    ws.reorderDocs(order);
  }

  function shiftLine() {
    if (!lastShifts.length) return "—";
    const shown = lastShifts.slice(0, 3).map((s) => `${s.dx >= 0 ? "+" : ""}${s.dx.toFixed(1)}, ${s.dy >= 0 ? "+" : ""}${s.dy.toFixed(1)}`);
    return lastShifts.length > 3 ? `${shown.join(" / ")} 等 ${lastShifts.length} 段` : shown.join(" / ");
  }

  function sync() {
    if (!ws.docs.length) {
      info.replaceChildren(statRow("提示", "先拖几张图片进来"));
      saveBtn.disabled = true;
      return;
    }
    const { w, h } = previewSize();
    const fw = cylinderWidth(w, opts.fov);
    const outW = lastShifts.length ? fw + lastShifts.reduce((s, v) => s + Math.round(v.dx), 0) : fw;
    const failed = cache?.result?.failed;
    const rows = [
      statRow("张数", `${ws.docs.length} 张`),
      statRow("每帧柱面", `${fw} × ${h}（预览尺度）`),
      statRow("每段位移", shiftLine()),
      statRow("相关", lastShifts.length ? `${(Math.min(...lastShifts.map((s) => s.score)) * 100).toFixed(1)}%（最差一段）` : "—"),
      statRow("重叠", lastShifts.length ? `${(Math.min(...lastShifts.map((s) => s.overlap)) * 100).toFixed(0)}%（最少一段）` : "—"),
      statRow("输出尺寸", ws.docs.length > 1 ? `约 ${outW} × ${h}` : "—"),
    ];
    if (failed) {
      rows.push(statRow("接不上", `第 ${cache.result.index + 1} 张和第 ${cache.result.index} 张对不上（相关 ${(cache.result.score * 100).toFixed(0)}%）`));
    }
    info.replaceChildren(...rows);
    saveBtn.disabled = ws.docs.length < 2;
  }

  async function save() {
    if (ws.docs.length < 2) return;
    if (ws.docs.length > MAX_FRAMES) {
      ws.status.error("最多接 " + MAX_FRAMES + " 张，再多内存先撑不住");
      return;
    }
    saveBtn.disabled = true;
    const label = saveBtn.textContent;
    saveBtn.textContent = "正在拼接…";
    ws.status.show("正在投影并对齐…");
    try {
      const d0 = ws.docs[0];
      let tw = d0.width;
      let th = d0.height;
      if (opts.frameEdge) {
        const k = Math.min(1, opts.frameEdge / Math.max(tw, th));
        tw = Math.max(2, Math.round(tw * k));
        th = Math.max(2, Math.round(th * k));
      }
      const frames = ws.docs.map((d) => pixelsOf(d.source, d.width, d.height, tw, th));
      const res = stitchFrames(frames, opts);
      if (!res) {
        ws.status.error("至少要有两张图");
        return;
      }
      if (res.failed) {
        ws.status.error(
          `第 ${res.index + 1} 张和第 ${res.index} 张对不上（相关 ${(res.score * 100).toFixed(0)}%、峰独占 ${(res.pnr * 100).toFixed(0)}%），把这两张去掉或者换一对相邻的`,
        );
        return;
      }
      const mp = (res.width * res.height) / 1e6;
      if (res.width * res.height > MAX_OUT_PIXELS) {
        ws.status.error(`输出 ${mp.toFixed(1)} MP 太大，把「每帧尺寸」调小一档再试`);
        return;
      }
      const canvas = makeCanvas(res.width, res.height);
      const ctx = ctx2d(canvas);
      ctx.putImageData(new ImageData(res.data, res.width, res.height), 0, 0);
      const blob = await encodeCanvas(canvas, { format: opts.format, quality: opts.quality / 100 });
      const ext = opts.format === "jpeg" ? "jpg" : opts.format;
      const stem = stripExt(baseName(d0.file?.name || "image")) || "image";
      download(blob, `${stem}-panorama.${ext}`);
      const minScore = Math.min(...res.shifts.map((s) => s.score));
      ws.status.done(
        `已接 ${ws.docs.length} 张 · ${res.width} × ${res.height}（${mp.toFixed(1)} MP）· 最差一段相关 ${(minScore * 100).toFixed(1)}% · ${formatBytes(blob.size)}`,
      );
    } catch (err) {
      ws.status.error(`拼接失败：${err?.message ?? err}`);
    } finally {
      saveBtn.textContent = label;
      sync();
    }
  }

  const onDocs = () => invalidate();
  const offDocs = ws.on("docs", onDocs);
  const offLoad = ws.on("load", onDocs);

  return {
    title: "全景拼接",
    desc: "把绕竖轴转拍的一串照片接成一张宽图：先按视角把每张展开到柱面（这样转动就只剩平移），再估出相邻两张差多少像素、叠上去、在重叠区羽化。跟「拼接」的区别是它认内容，跟「对齐堆栈」的区别是它认几百像素的位移和镜头转动。",
    build() {
      draw();
      sync();
      return {
        nodes: [
          group("顺序", hint("按拍摄顺序排。↑ ↓ 调整，第 1 张是基准。"), orderHost),
          group(
            "镜头",
            field("视角", fovSlider.input, fovSlider.out),
            hint("每张水平覆盖多少度。设小了接缝对不齐（图被拉长），设大了内容被压扁；不确定就从 60° 起，一档一档试到接缝对上。"),
          ),
          group(
            "融合",
            field("羽化", blendSlider.input, blendSlider.out),
            field("曝光对齐", exposureSeg),
            hint("羽化只作用在重叠区：重叠越窄给越小。曝光对齐按重叠区的平均亮度补增益。"),
          ),
          group(
            "输出",
            fmtSeg,
            qualityField,
            field("每帧尺寸", edgeChips),
            hint("原尺寸最清楚也最吃内存；接五六张大图时先降到 2400 看一眼，满意了再出原尺寸。"),
          ),
          group("结果", info, hint(describe(opts))),
          group("带走", saveBtn, clearBtn, hint("导出的是全分辨率结果。柱面展开会让上下边缘轻微拉伸，出图后可以用裁剪工具切掉。")),
        ],
        dispose() {
          offDocs();
          offLoad();
          ws.drawCustom = null;
          ws.render();
        },
      };
    },
  };
}

// 长截图拼接：手机滚动截的一串图，自动找到重叠区，去掉重复再竖着接起来。
//
// 跟另外两个"接图"的分工：
//   stitch    按顺序硬拼，有重叠就会重复一截
//   panorama  绕竖轴转拍的照片，柱面展开 + 横向位移
//   longshot  纯竖直滚动：宽度必须一致、位移是整数行、重叠按签名找 + 逐像素复核
//
// 检测在降采样副本上做（宽度 ≤900，签名只要这个精度），导出用原图：
// 宽图先找出候选位置，再用保留原始行号的像素重新定位接缝。
//
// 粘性导航条不猜：给一个「每张顶部裁掉多少」，只作用于第 2 张及以后。

import { el } from "../../ui/dom.js";
import { encodeCanvas, makeCanvas, ctx2d } from "../../core/encode.js";
import { formatBytes } from "../../core/format.js";
import { MAX_CROP, MIN_OVERLAP, detectChrome, plan, seamDiff, stitchShots } from "../../core/longshot.js";
import { field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { download } from "../workspace.js";

const EDGE = 900;

const REASONS = {
  width: "宽度不一致 —— 滚动截图必须同宽（同一台设备、同一档缩放）",
  flat: "重叠区是纯色，认不出对得上哪里 —— 换有内容的截图，或者调小最小重叠",
  weak: "重叠区相关度不够 —— 两张可能根本没重叠，或者顺序放错了",
  diff: "签名对上了但像素对不上 —— 那一段看着像、其实是两处不同内容",
  "no-overlap": "在设定的重叠范围里没找到重叠 —— 把最小重叠调小一点试试",
  "need-two": "至少两张",
};

export function longshotPanel(ws) {
  return {
    title: "长截图拼接",
    desc: "滚动截的一串图自动找重叠、去重复、接成一张 —— 位移按整数行算，重叠区逐像素复核过才接。",
    build() {
      const opts = { minOverlap: 0.15, maxOverlap: 0.9, cols: 64, tolerance: 8, cropTop: 0 };
      const out = { format: "png", quality: 0.92 };
      const stats = el("div.stats");
      const seamHost = el("div.stats");
      const chromeHost = el("div.stats");
      const note = el("div.hint");
      let report = null;
      let outputLayout = null;
      let busy = false;
      let shots = [];
      let suggest = { height: 0 };

      const minOv = slider({
        min: Math.round(MIN_OVERLAP * 100),
        max: 60,
        value: Math.round(opts.minOverlap * 100),
        format: (v) => `${v}%`,
        onInput: (v) => {
          opts.minOverlap = v / 100;
          analyse();
        },
      });

      const cropTop = slider({
        min: 0,
        max: MAX_CROP,
        step: 4,
        value: opts.cropTop,
        format: (v) => (v ? `${v} px` : "不裁"),
        onInput: (v) => {
          opts.cropTop = v;
          analyse();
        },
      });

      /** 检测：缩到 EDGE 宽做签名，重叠行数记下来 */
      function analyse() {
        const docs = ws.docs;
        outputLayout = null;
        saveBtn.disabled = true;
        if (docs.length < 2) {
          report = null;
          shots = [];
          stats.replaceChildren(statRow("提示", "至少两张 —— 滚动截的截图按顺序拖进来"));
          seamHost.replaceChildren();
          chromeHost.replaceChildren();
          note.textContent = "";
          drawPreview();
          return;
        }
        const mismatch = docs.findIndex((doc) => doc.width !== docs[0].width);
        if (mismatch !== -1) {
          shots = [];
          report = { failed: true, reason: "width", index: mismatch };
          suggest = { height: 0 };
          paintReport();
          stats.append(statRow("尺寸", "第 1 张宽 " + docs[0].width + " px，第 "
            + (mismatch + 1) + " 张宽 " + docs[mismatch].width + " px"));
          paintChrome();
          drawPreview();
          return;
        }
        shots = docs.map(sampleOf);
        // cropTop 是原图像素：检测时按 scale 折过去
        const k = shots[0].scale;
        suggest = detectChrome(shots);
        report = stitchShots(
          shots,
          { ...opts, cropTop: Math.round(opts.cropTop * k) },
        );
        if (!report.failed) {
          const sizes = docs.map(({ width, height }) => ({ width, height }));
          if (k < 1) {
            const strips = docs.map(readOriginalRows);
            report.seams = report.seams.map((seam) => {
              const previous = docs[seam.index - 1];
              const next = docs[seam.index];
              return refineSeam(seam, strips[seam.index - 1], strips[seam.index],
                previous.height, next.height, k, opts.cropTop);
            });
          }
          report.overlaps = report.seams.map((seam) => seam.dy);
          outputLayout = plan(sizes, report.overlaps, { cropTop: opts.cropTop });
          saveBtn.disabled = busy;
        }
        paintReport();
        paintChrome();
        drawPreview();
      }

      /** 固定栏建议：认出来就给一个按钮，点一下把「顶部裁掉」设成它 */
      function paintChrome() {
        chromeHost.replaceChildren();
        if (!suggest.height) return;
        const px = Math.max(1, Math.round(suggest.height / shots[0].scale));
        const use = ghostBtn(`顶部 ${px} px 每次都一样 —— 用这个值`, () => {
          opts.cropTop = Math.min(MAX_CROP, px);
          cropTop.set(opts.cropTop);
          analyse();
        });
        chromeHost.append(
          statRow("固定栏", `${px} px（${suggest.votes}/${suggest.pairs} 对一致）`),
          use,
        );
      }

      function paintReport() {
        if (!report || report.failed) {
          stats.replaceChildren(statRow("接不了", REASONS[report?.reason] || "未知原因"));
          if (report?.found) {
            stats.append(
              statRow("第几张", String(report.index + 1)),
              statRow("最佳重叠", `${report.found.dy} px（相关 ${report.found.score.toFixed(3)}）`),
              statRow("逐像素差", report.diff === undefined ? "—" : report.diff.toFixed(1)),
            );
          }
          seamHost.replaceChildren();
          note.textContent = "接不了就不接 —— 宁可让你看见原因，也不给一张错的拼图。";
          return;
        }
        const lay = outputLayout;
        stats.replaceChildren(
          statRow("张数", String(shots.length)),
          statRow("输出", `${lay.width} × ${lay.height}`),
          statRow("重叠", report.overlaps.join(" / ") + " px（原图）"),
        );
        seamHost.replaceChildren();
        report.seams.forEach((s) => {
          seamHost.append(
            statRow(
              `接缝 ${s.index}`,
              `${s.dy} px · 重叠 ${(s.overlap * 100).toFixed(0)}% · 相关 ${s.score.toFixed(3)} · 差 ${s.diff.toFixed(1)}`,
            ),
          );
        });
        note.textContent = opts.cropTop
          ? `第 2 张起每张顶部裁掉 ${opts.cropTop} px（粘性导航条/状态栏就靠这一档）。`
          : "如果每张顶部都带着同一条导航栏，把「顶部裁掉」调大 —— 它只作用于第 2 张及以后。";
      }

      function drawPreview() {
        const docs = ws.docs;
        if (!shots.length) {
          ws.drawCustom = null;
          ws.render();
          return;
        }
        const lay = outputLayout || plan(docs.map(({ width, height }) => ({ width, height })),
          [], { cropTop: opts.cropTop });
        ws.drawCustom = () => {
          if (!lay.height) return;
          const boxW = Math.max(80, ws.stage.clientWidth - 40);
          const boxH = Math.max(80, ws.stage.clientHeight - 40);
          const k = Math.min(1, boxW / lay.width, boxH / lay.height);
          const c = ws.canvas;
          c.width = Math.max(1, Math.round(lay.width * k));
          c.height = Math.max(1, Math.round(lay.height * k));
          c.style.width = `${c.width}px`;
          c.style.height = `${c.height}px`;
          const ctx = c.getContext("2d");
          ctx.clearRect(0, 0, c.width, c.height);
          docs.forEach((s, i) => {
            const f = lay.frames[i];
            if (!f) return;
            ctx.drawImage(s.source, 0, f.srcY, s.width, f.h, 0, f.y * k, s.width * k, f.h * k);
          });
          if (report && !report.failed) {
            ctx.strokeStyle = "rgba(255,180,84,0.9)";
            ctx.lineWidth = 1;
            report.seams.forEach((s) => {
              const y = lay.frames[s.index].y * k;
              ctx.beginPath();
              ctx.moveTo(0, y + 0.5);
              ctx.lineTo(c.width, y + 0.5);
              ctx.stroke();
            });
          }
          ws.preview = { width: c.width, height: c.height, out: { width: lay.width, height: lay.height }, scale: k };
        };
        ws.render();
      }

      const saveBtn = primaryBtn("导出长图（原尺寸）", async () => {
        if (!report || report.failed) {
          ws.toast("还没接上 —— 先看右侧说明", { type: "error" });
          return;
        }
        busy = true;
        saveBtn.disabled = true;
        try {
          const lay = outputLayout;
          const canvas = makeCanvas(lay.width, lay.height);
          const ctx = ctx2d(canvas);
          // 先铺白：JPEG 没有透明通道，屏幕截图本身也是不透明的
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, lay.width, lay.height);
          ws.docs.forEach((d, i) => {
            const f = lay.frames[i];
            if (!f) return;
            ctx.drawImage(d.source, 0, f.srcY, d.width, f.h, 0, f.y, d.width, f.h);
          });
          const { format, quality } = out;
          const base = (ws.docs[0]?.file?.name || "longshot").replace(/\.[^.]+$/, "");
          const blob = await encodeCanvas(canvas, { format, quality });
          download(blob, `${base}-long.${format === "jpeg" ? "jpg" : format}`);
          ws.status.done(`已导出 ${lay.width}×${lay.height} · ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.toast(`长图导出失败：${err.message || err}`, { type: "error" });
          ws.status.error("长图导出失败");
        } finally {
          busy = false;
          saveBtn.disabled = !outputLayout;
        }
      });
      saveBtn.dataset.ownState = "true";

      const copyBtn = ghostBtn("复制接缝读数", async () => {
        if (!report || report.failed) {
          ws.toast("还没有可复制的读数", { type: "error" });
          return;
        }
        const text = report.seams
          .map((s) => `接缝 ${s.index}: dy=${s.dy}px 重叠=${(s.overlap * 100).toFixed(0)}% 相关=${s.score.toFixed(3)} pnr=${s.pnr.toFixed(3)} diff=${s.diff.toFixed(1)}`)
          .join("\n");
        try {
          await navigator.clipboard.writeText(text);
          ws.toast("接缝读数已复制");
        } catch {
          ws.toast("浏览器不让写剪贴板", { type: "error" });
        }
      });

      const q = slider({ min: 50, max: 100, step: 1, value: 92, format: (v) => `${v}`, onInput: (v) => { out.quality = v / 100; } });
      const fmtSeg = formatSeg(["png", "webp", "jpeg"], out.format, (f) => {
        out.format = f;
      });

      const offDocs = ws.on("docs", analyse);
      const offLoad = ws.on("load", analyse);
      analyse();

      return {
        nodes: [
          group("最小重叠", field("至少", minOv.input, minOv.out), hint("两张之间至少要有这么多重复才认；范围里找不到会直接说接不了。")),
          group("顶部裁掉", field("高度", cropTop.input, cropTop.out), chromeHost, hint("每张截图顶部那条导航栏/状态栏，第 2 张起按这个高度切掉。认出来会直接给建议。")),
          group("结果", stats, seamHost, note),
          group("导出", fmtSeg, field("质量", q.input, q.out), saveBtn, copyBtn, hint("预览里的橙色横线只是接缝位置，不会画到导出的图上。")),
        ],
        dispose() {
          offDocs();
          offLoad();
        },
      };
    },
  };
}

// Preserve every original row in a narrow strip. Sample horizontal detail
// only, so small differences between candidate row offsets stay visible.
const STRIP_WIDTH = 128;
function readOriginalRows(doc) {
  const canvas = makeCanvas(STRIP_WIDTH, doc.height);
  const ctx = ctx2d(canvas);
  ctx.drawImage(doc.source, 0, 0, STRIP_WIDTH, doc.height);
  const pixels = ctx.getImageData(0, 0, STRIP_WIDTH, doc.height).data;
  canvas.width = canvas.height = 1;
  return pixels;
}

function refineSeam(seam, previous, next, previousHeight, nextHeight, scale, cropTop) {
  const start = Math.min(cropTop, nextHeight - 1);
  const previousCrop = seam.index > 1 ? Math.min(cropTop, previousHeight - 1) : 0;
  const available = Math.min(previousHeight - previousCrop - 1, nextHeight - start);
  if (available < 1) return seam;
  const guess = Math.max(1, Math.min(available, Math.round(seam.dy / scale)));
  const radius = Math.ceil(1 / scale);
  const difference = (rows) => seamDiff(previous, next, STRIP_WIDTH,
    previousHeight - rows, start, rows, STRIP_WIDTH);
  let dy = guess;
  let diff = difference(guess);
  for (let step = 1; step <= radius && diff > 0; step++) {
    for (const candidate of [guess - step, guess + step]) {
      if (candidate < 1 || candidate > available) continue;
      const nextDiff = difference(candidate);
      if (nextDiff < diff) {
        dy = candidate;
        diff = nextDiff;
      }
    }
  }
  return { ...seam, dy, diff, overlap: dy / Math.min(previousHeight, nextHeight - start) };
}

/** 把宽度压到 EDGE 以内，先用缩图查找重叠的大致位置。 */
function sampleOf(doc) {
  const k = Math.min(1, EDGE / Math.max(1, doc.width));
  const w = Math.max(1, Math.round(doc.width * k));
  const h = Math.max(1, Math.round(doc.height * k));
  const canvas = makeCanvas(w, h);
  const ctx = ctx2d(canvas);
  ctx.drawImage(doc.source, 0, 0, doc.width, doc.height, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  canvas.width = canvas.height = 1;
  return { data, width: w, height: h, scale: k };
}

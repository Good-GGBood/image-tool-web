// 误差水平分析（ELA）：把当前这张按已知质量重存一次，再跟原图逐像素求差、放大、着色。
//
// 为什么放在「诊断」而不是像素管线里：它不改图，产物是一张**看线索**的图 ——
// 跟「画质体检」「图像差异」同一类：面板自己「取画布 → 重编码 → 解码 → 比 → 编码 → 下载」。
//
// 三件事必须如实写在面板里（不然用户会把它当测谎仪）：
//   1. 亮斑只说明「这块的误差水平跟周围不一样」，不等于「这块被 P 过」。
//      整张图被社交平台重压过、统一锐化过、或者本来就是拼贴，都会出现亮斑。
//   2. 它比的是「同一张图里各处」，不是「两张图之间」。
//   3. 只有 JPEG 有这套误差结构。PNG 进来会被我们先压成 JPEG 再比，看到的是内容细节多寡。

import { makeCanvas, ctx2d, encodeCanvas } from "../../core/encode.js";
import {
  DEFAULT,
  MAX_AMPLIFY,
  MAX_QUALITY,
  MIN_AMPLIFY,
  MIN_QUALITY,
  MODES,
  MULTI_QUALITIES,
  agreement,
  agreementVerdict,
  gridMeans,
  ratioTable,
  stableCells,
  volatileCells,
  profileVerdict,
  elaDiff,
  hotspots,
  normalize,
} from "../../core/ela.js";
import { baseName, formatBytes, stripExt } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { chips, field, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { download } from "../workspace.js";

/** 分析用的长边上限：ELA 要在全分辨率上看压缩痕迹，但 4000 以上的图先缩，否则一次分析几十秒 */
const ANALYZE_EDGE = 2000;
const GRID = 8;
const TOP = 3;

export function elaPanel(ws) {
  return {
    title: "误差水平分析",
    desc: "按已知质量把这张重存一次，再跟原图逐像素求差、放大后画出来：误差水平跟周围不一样的地方会显成亮斑。",
    build() {
      const opts = { ...DEFAULT };
      const stats = el("div.stats");
      const note = el("div.hint");
      let result = null; // { rgba, width, height, stats, hot, bytes, ms }
      let busy = false;
      let multi = null; // 三档对比：[{ quality, rgba, width, height, stats, hot, bytes }]
      const strip = el("div.elastrip");
      const multiStats = el("div.stats");
      const multiNote = el("div.hint");

      const qualitySlider = slider({
        min: MIN_QUALITY, max: MAX_QUALITY, step: 1, value: opts.quality,
        format: (v) => `q${v}`,
        onInput: (v) => { opts.quality = v; analyze(); },
      });
      const amplifySlider = slider({
        min: MIN_AMPLIFY, max: MAX_AMPLIFY, step: 1, value: opts.amplify,
        format: (v) => `×${v}`,
        onInput: (v) => { opts.amplify = v; analyze(); },
      });
      const modeChips = chips(MODES.map(([k, label]) => [k, label]), opts.mode, (k) => {
        opts.mode = k;
        analyze();
      });

      function sourceSize() {
        const src = ws.doc.source;
        const k = Math.min(1, ANALYZE_EDGE / Math.max(src.width, src.height));
        return { w: Math.max(1, Math.round(src.width * k)), h: Math.max(1, Math.round(src.height * k)) };
      }

      async function analyze() {
        if (busy) return;
        if (!ws.doc) {
          result = null;
          refresh();
          return;
        }
        busy = true;
        ws.status.show("正在重编码…");
        try {
          const o = normalize(opts);
          Object.assign(opts, o);
          const { w, h } = sourceSize();
          const base = makeCanvas(w, h);
          const bctx = ctx2d(base);
          bctx.drawImage(ws.doc.source, 0, 0, w, h);
          const original = bctx.getImageData(0, 0, w, h).data;

          const t0 = performance.now();
          const blob = await encodeCanvas(base, { format: "jpeg", quality: o.quality / 100 });
          const back = await createImageBitmap(blob);
          const round = makeCanvas(w, h);
          const rctx = ctx2d(round);
          rctx.drawImage(back, 0, 0, w, h);
          if (back.close) back.close();
          const recompressed = rctx.getImageData(0, 0, w, h).data;

          const { data, stats: s } = elaDiff(original, recompressed, { ...o, width: w, height: h });
          const hot = hotspots(data, w, h, GRID, TOP);
          const cold = hotspots(data, w, h, GRID, 1, "cold");
          result = { rgba: data, width: w, height: h, stats: s, hot, cold, bytes: blob.size, ms: performance.now() - t0 };
          ws.status.done(`分析完成 · 重存 ${formatBytes(blob.size)}`);
        } catch (err) {
          result = null;
          ws.toast(`分析失败：${err.message || err}`, { type: "error", ttl: 5000 });
          ws.status.error("分析失败");
        } finally {
          busy = false;
          refresh();
          ws.render();
        }
        analyzeMulti().catch(() => {});
      }

      /** 三档各跑一遍：只算像素与热榜，画成三张小图 */
      async function analyzeMulti() {
        if (!ws.doc) {
          multi = null;
          return;
        }
        const { w, h } = sourceSize();
        const base = makeCanvas(w, h);
        const bctx = ctx2d(base);
        bctx.drawImage(ws.doc.source, 0, 0, w, h);
        const original = bctx.getImageData(0, 0, w, h).data;
        const runs = [];
        const grids = [];
        const out = [];
        for (const quality of MULTI_QUALITIES) {
          const blob = await encodeCanvas(base, { format: "jpeg", quality: quality / 100 });
          const back = await createImageBitmap(blob);
          const round = makeCanvas(w, h);
          const rctx = ctx2d(round);
          rctx.drawImage(back, 0, 0, w, h);
          if (back.close) back.close();
          const recompressed = rctx.getImageData(0, 0, w, h).data;
          const { data, stats: s } = elaDiff(original, recompressed, { ...normalize(opts), width: w, height: h });
          const hot = hotspots(data, w, h, GRID, TOP);
          runs.push(hot);
          grids.push(gridMeans(data, w, h, GRID));
          out.push({ quality, rgba: data, width: w, height: h, stats: s, hot, bytes: blob.size });
        }
        const table = ratioTable(grids);
        multi = {
          runs: out,
          agree: agreement(runs, 2),
          stable: stableCells(table, 1.5),
          volatile: volatileCells(table, 1.5, 0.8),
          table,
        };
        paintMulti();
        paintMultiStats();
      }

      function paintMulti() {
        strip.replaceChildren();
        if (!multi) return;
        for (const run of multi.runs) {
          const box = el("div.elacell");
          const c = el("canvas.elathumb");
          const k = Math.min(1, 132 / Math.max(run.width, run.height));
          c.width = Math.max(1, Math.round(run.width * k));
          c.height = Math.max(1, Math.round(run.height * k));
          const g = c.getContext("2d");
          const tmp = makeCanvas(run.width, run.height);
          ctx2d(tmp).putImageData(new ImageData(run.rgba, run.width, run.height), 0, 0);
          g.imageSmoothingEnabled = true;
          g.drawImage(tmp, 0, 0, c.width, c.height);
          box.append(c, el("b.elacap", { text: `q${run.quality}` }));
          strip.append(box);
        }
      }

      function paintMultiStats() {
        if (!multi) {
          multiStats.replaceChildren(statRow("提示", "先选一张图片"));
          multiNote.textContent = "";
          return;
        }
        const rows = multi.runs.map((run) =>
          statRow(`q${run.quality}`, `平均 ${run.stats.mean.toFixed(1)} · 最大 ${run.stats.max} · 最热 ${run.hot[0]?.mean.toFixed(0) ?? 0}`),
        );
        const top = multi.agree[0];
        if (top) rows.push(statRow("最稳的一块", `${top.x},${top.y} 起 ${top.w}×${top.h} · ${top.hits}/${multi.runs.length} 档`));
        const st = multi.stable[0];
        if (st) rows.push(statRow("档档都超均值", `${multi.stable.length} 块 · 最高 ${st.max.toFixed(1)} 倍（${st.x},${st.y} 起 ${st.w}×${st.h}）`));
        const vo = multi.volatile[0];
        if (vo) {
          const from = vo.ratios[0].toFixed(1);
          const to = vo.ratios[vo.ratios.length - 1].toFixed(1);
          rows.push(statRow("对质量最敏感", `${vo.x},${vo.y} 起 ${vo.w}×${vo.h} · 倍数 ${from} → ${to}`));
        }
        multiStats.replaceChildren(...rows);
        multiNote.textContent = `${agreementVerdict(multi.agree, multi.runs)} ${profileVerdict(multi.stable, multi.volatile, multi.table)}`;
      }

      function refresh() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          note.textContent = "";
          return;
        }
        if (!result) {
          stats.replaceChildren(statRow("提示", "正在分析…"));
          note.textContent = "";
          return;
        }
        const { width, height, stats: s, hot, cold, bytes, ms } = result;
        const rows = [
          statRow("分析尺寸", `${width} × ${height}`),
          statRow("重存质量", `q${opts.quality} · ${formatBytes(bytes)}`),
          statRow("平均误差", `${s.mean.toFixed(1)}（放大后按 ×${opts.amplify} 画）`),
          statRow("最大误差", String(s.max)),
          statRow("明显差异", `${(s.hot * 100).toFixed(1)}% 的像素（差 ≥ 12）`),
          statRow("耗时", `${ms.toFixed(0)} ms`),
        ];
        if (hot.length && hot[0].mean > 0) {
          rows.push(
            statRow(
              `最热一格`,
              `${hot[0].x},${hot[0].y} 起 ${hot[0].w}×${hot[0].h} · 均值 ${hot[0].mean.toFixed(0)}（整幅 ${s.mean.toFixed(0)}）`,
            ),
          );
        }
        if (cold.length && s.mean > 0 && cold[0].mean < s.mean * 0.6) {
          rows.push(
            statRow(
              `最冷一格`,
              `${cold[0].x},${cold[0].y} 起 ${cold[0].w}×${cold[0].h} · 均值 ${cold[0].mean.toFixed(0)}`,
            ),
          );
        }
        stats.replaceChildren(...rows);
        note.textContent = verdictOf(s, hot, cold);
      }

      /** 一句话结论：热斑 / 冷斑 / 看不出，三种说法都不许说成「证明」 */
      function verdictOf(s, hot, cold) {
        if (!s.mean) return "整幅误差都是 0 —— 这张图可能是无损来源，或者重存后完全一致。换更高的重存质量再看。";
        const hotRatio = hot.length ? hot[0].mean / s.mean : 1;
        const coldRatio = cold.length ? cold[0].mean / s.mean : 1;
        if (coldRatio <= 0.5 && cold[0].mean + 2 < s.mean) {
          return (
            `最冷那一格只有整幅平均的 ${(coldRatio * 100).toFixed(0)}% —— 一块平坦区域落在纹理里，` +
            "这是「贴上去 / 抹平过」最常见的形状。仍然只是线索：大片天空、纯色背景也会这样。"
          );
        }
        if (hotRatio >= 2) {
          return (
            `最热那一格是整幅平均的 ${hotRatio.toFixed(1)} 倍 —— 值得放大看一眼那块，` +
            "但它不是「改过」的证据（锐化、局部调色、二次保存都会这样）。"
          );
        }
        return "没看到明显偏离的格子。整张图的误差水平比较均匀 —— 这不等于「没改过」，只等于「用这个方法看不出来」。";
      }

      function draw() {
        if (!result) return;
        const boxW = Math.max(80, ws.stage.clientWidth - 40);
        const boxH = Math.max(80, ws.stage.clientHeight - 40);
        const k = Math.min(1, boxW / result.width, boxH / result.height);
        const c = ws.canvas;
        c.width = Math.max(1, Math.round(result.width * k));
        c.height = Math.max(1, Math.round(result.height * k));
        c.style.width = `${c.width}px`;
        c.style.height = `${c.height}px`;
        const ctx = c.getContext("2d");
        const tmp = makeCanvas(result.width, result.height);
        const tctx = ctx2d(tmp);
        tctx.putImageData(new ImageData(result.rgba, result.width, result.height), 0, 0);
        ctx.clearRect(0, 0, c.width, c.height);
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(tmp, 0, 0, c.width, c.height);
        ws.preview = { width: c.width, height: c.height, out: { width: result.width, height: result.height }, scale: k };
      }

      ws.drawCustom = () => {
        if (!result) return;
        draw();
      };

      const saveBtn = primaryBtn("导出 ELA 图", async () => {
        if (!result) {
          ws.toast("先等分析完成");
          return;
        }
        try {
          const canvas = makeCanvas(result.width, result.height);
          ctx2d(canvas).putImageData(new ImageData(result.rgba, result.width, result.height), 0, 0);
          const blob = await encodeCanvas(canvas, { format: "png" });
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          download(blob, `${base}-ela.png`);
          ws.status.done(`已导出 ${result.width} × ${result.height} · ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.toast(`导不出来：${err.message || err}`, { type: "error", ttl: 5000 });
        }
      });
      const againBtn = ghostBtn("重新分析", () => analyze());

      const onDoc = () => analyze();
      const offLoad = ws.on("load", onDoc);
      const offSelect = ws.on("select", onDoc);

      analyze();

      return {
        nodes: [
          group(
            "分析",
            field("重存质量", qualitySlider.input, qualitySlider.out),
            field("放大", amplifySlider.input, amplifySlider.out),
            field("配色", modeChips),
            hint("重存质量用 q90 是惯例：太低会把所有细节都算成误差，太高（q98）又几乎没有误差可看。"),
          ),
          group("读数", stats, note),
          group(
            "多档对比",
            strip,
            multiStats,
            multiNote,
            hint(
              "同一张图在 q70 / q90 / q98 下各算一次：只在某一档亮的格子多半是内容，档档都亮的才更值得放大看。" +
                "下面还按「相对整幅平均的倍数」比了一遍 —— 不同质量的误差不在一个量级，直接比数值没意义，除以整幅均值才可比。",
            ),
          ),
          group("带走", saveBtn, againBtn, hint("导出的是 PNG（看的是灰度/热力，不该再被压一次）。")),
          group(
            "怎么读",
            hint(
              "亮斑只说明「这块的误差水平跟周围不一样」，不等于「这块被改过」。整张图被平台重压过、" +
                "统一锐化过、或者本来就是拼贴，都会出现亮斑；反过来，高手修过的图也可能看不出来。",
            ),
          ),
        ],
        dispose() {
          offLoad();
          offSelect();
          ws.drawCustom = null;
        },
      };
    },
  };
}

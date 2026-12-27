// 裁切警告：把被压到纯黑、纯白、单通道爆掉的像素标在图上。
//
// 跟「直方图」的分工（这是它存在的理由）：
//   直方图说「3.2% 的像素压在纯白」，但它只给比例和一根柱子，**不告诉你在哪里**。
//   一片过曝的天空和几十个分散的高光点，直方图上长得一样，处理办法完全不同 ——
//   前者要减曝光重拍，后者可能只是灯泡反光，根本不用管。所以这个面板画的是**位置**。
//
// 跟「色阶 / 曲线」的分工：那两个改画面，这个看画面。默认不动一个像素。

import {
  DEFAULT,
  MAX_LEVEL,
  MIN_LEVEL,
  VIEWS,
  applyClipping,
  hexToRgb,
  isIdentity,
  normalize,
  scan,
  verdict,
} from "../../core/clipping.js";
import { currentCanvas, download } from "../workspace.js";
import { ctx2d, encodeCanvas } from "../../core/encode.js";
import { formatBytes } from "../../core/format.js";
import { chips, field, group, ghostBtn, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";

const CHIP_VIEW = VIEWS.map(([k, label]) => [k, label]);
const PREVIEW_EDGE = 1200;

export function clippingPanel(ws) {
  return {
    title: "裁切警告",
    desc: "把压到纯白、死黑、或者某个通道单独爆掉的像素标在图上 —— 直方图只告诉你多少，这个告诉你哪里。",
    build() {
      const opts = { ...DEFAULT };
      const stats = el("div.stats");
      const verdictEl = el("div.hint");

      const viewBox = chips(CHIP_VIEW, opts.view, (k) => {
        opts.view = k;
        draw();
      });
      const channelBtn = primaryBtn("单通道也要标：关", () => {
        opts.channel = !opts.channel;
        channelBtn.textContent = `单通道也要标：${opts.channel ? "开" : "关"}`;
        draw();
      });
      const zebraBtn = primaryBtn("斑马纹：关", () => {
        opts.zebra = !opts.zebra;
        zebraBtn.textContent = `斑马纹：${opts.zebra ? "开" : "关"}`;
        draw();
      });

      const high = slider({
        min: MIN_LEVEL,
        max: MAX_LEVEL,
        value: opts.high,
        format: (v) => `${v}`,
        onInput: (v) => {
          opts.high = v;
          draw();
        },
      });
      const low = slider({
        min: MIN_LEVEL,
        max: MAX_LEVEL,
        value: opts.low,
        format: (v) => `${v}`,
        onInput: (v) => {
          opts.low = v;
          draw();
        },
      });
      const highTol = slider({
        min: 0,
        max: 32,
        value: opts.highTol,
        format: (v) => (v ? `253 起也算（-${v}）` : "严格 255"),
        onInput: (v) => {
          opts.highTol = v;
          draw();
        },
      });
      const lowTol = slider({
        min: 0,
        max: 32,
        value: opts.lowTol,
        format: (v) => (v ? `+${v} 起也算` : "严格 0"),
        onInput: (v) => {
          opts.lowTol = v;
          draw();
        },
      });
      const strength = slider({
        min: 0,
        max: 100,
        value: opts.strength,
        format: (v) => `${v}%`,
        onInput: (v) => {
          opts.strength = v;
          draw();
        },
      });
      const rescueAmt = slider({
        min: 0,
        max: 100,
        value: opts.rescue,
        format: (v) => (v ? `拉回 ${v}%` : "只看，不改"),
        onInput: (v) => {
          opts.rescue = v;
          draw();
        },
      });

      const exportBtn = ghostBtn("导出标记图 PNG", async () => {
        if (!ws.doc) {
          ws.toast("先选一张图片");
          return;
        }
        ws.status.show("正在出标记图…");
        try {
          const canvas = currentCanvas(ws);
          const img = ctx2d(canvas).getImageData(0, 0, canvas.width, canvas.height);
          const res = applyClipping(img.data, canvas.width, canvas.height, opts, {
            high: hexToRgb(opts.highColor),
            low: hexToRgb(opts.lowColor),
          });
          const out = new ImageData(res.data, canvas.width, canvas.height);
          const c2 = document.createElement("canvas");
          c2.width = canvas.width;
          c2.height = canvas.height;
          c2.getContext("2d").putImageData(out, 0, 0);
          const blob = await encodeCanvas(c2, { format: "png" });
          const base = (ws.doc.file?.name ?? "image").replace(/\.[^.]+$/, "");
          download(blob, `${base}-clipping.png`);
          ws.status.done(`已导出 ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.status.error(String(err.message || err));
        }
      });

      function draw() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          verdictEl.textContent = "";
          ws.drawCustom = null;
          ws.render();
          return;
        }
        const canvas0 = currentCanvas(ws, PREVIEW_EDGE);
        const src = ctx2d(canvas0).getImageData(0, 0, canvas0.width, canvas0.height);
        const s = scan(src.data, src.width, src.height, opts);
        const pct = (v) => (v * 100).toFixed(v >= 0.1 ? 1 : 2);
        stats.replaceChildren(
          statRow("像素", `${src.width} × ${src.height}`),
          statRow("高光溢出", `${pct(s.ratio.high)}%（${s.counts.high} 个）`),
          statRow("阴影死黑", `${pct(s.ratio.low)}%（${s.counts.low} 个）`),
          statRow(
            "单通道",
            opts.channel ? `顶到 ${pct(s.ratio.channelHigh)}% / 压零 ${pct(s.ratio.channelLow)}%` : "没启用",
          ),
          statRow("判定线", `≤${s.th.low} 算黑 / ≥${s.th.high} 算白`),
        );
        verdictEl.textContent = verdict(s);

        ws.drawCustom = () => {
          const s2 = scan(src.data, src.width, src.height, opts);
          // 「只看掩膜」：底子换成深灰，但**掩膜还得来自原图** ——
          // 在灰底上重新扫的话，灰底既不是纯白也不是纯黑，一个标记都扫不出来。
          const base = opts.view === "mask" ? blankOf(src) : src.data;
          const res = applyClipping(base, src.width, src.height, opts, {
            high: hexToRgb(opts.highColor),
            low: hexToRgb(opts.lowColor),
          }, s2.mask);
          const boxW = Math.max(80, ws.stage.clientWidth - 40);
          const boxH = Math.max(80, ws.stage.clientHeight - 40);
          const k = Math.min(1, boxW / src.width, boxH / src.height);
          const c = ws.canvas;
          c.width = Math.max(1, Math.round(src.width * k));
          c.height = Math.max(1, Math.round(src.height * k));
          c.style.width = `${c.width}px`;
          c.style.height = `${c.height}px`;
          const ctx = c.getContext("2d");
          ctx.clearRect(0, 0, c.width, c.height);
          const tmp = document.createElement("canvas");
          tmp.width = src.width;
          tmp.height = src.height;
          tmp.getContext("2d").putImageData(new ImageData(res.data, src.width, src.height), 0, 0);
          ctx.drawImage(tmp, 0, 0, c.width, c.height);
          ws.preview = {
            width: c.width,
            height: c.height,
            out: { width: src.width, height: src.height },
            scale: k,
          };
          void s2;
        };
        ws.render();
      }

      /** 「只看掩膜」模式：底子换成深灰，标记色才看得清。 */
      function blankOf(src) {
        const d = new Uint8ClampedArray(src.data.length);
        // 深灰底：白底上标红色对比够，但标青色（阴影）就糊了
        for (let i = 0; i < d.length; i += 4) {
          d[i] = d[i + 1] = d[i + 2] = 26;
          d[i + 3] = src.data[i + 3];
        }
        return d;
      }

      const refresh = () => draw();
      const offSelect = ws.on("select", refresh);
      const offLoad = ws.on("load", refresh);
      const offDocs = ws.on("docs", refresh);
      draw();

      return {
        nodes: [
          group(
            "标什么",
            field("高光从这起", high.input, high.out),
            field("阴影到这止", low.input, low.out),
            field("高光余量", highTol.input, highTol.out),
            field("阴影余量", lowTol.input, lowTol.out),
            channelBtn,
            hint("余量是「还差多少就算没了」：设 2 表示 253 以上也算溢出 —— 相机的直方图就是这么报的。"),
          ),
          group("怎么标", viewBox, field("不透明度", strength.input, strength.out), zebraBtn),
          group("结果", stats, verdictEl),
          group(
            "救回",
            field("拉回量", rescueAmt.input, rescueAmt.out),
            hint("压到 255 的像素信息已经没了，这里只是把死白变成灰白、把糊死的暗部提一点。真正的细节救不回来。"),
          ),
          group("导出", exportBtn),
        ],
        dispose() {
          offSelect();
          offLoad();
          offDocs();
          ws.drawCustom = null;
        },
      };
    },
  };
}

export { DEFAULT, VIEWS, isIdentity, normalize, verdict };

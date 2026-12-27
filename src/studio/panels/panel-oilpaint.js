// 油画：Kuwahara 滤波。把邻域切成四块，挑方差最小的那块的平均色填进来 ——
// 块内被抹平，边界反而被留下，看着像一笔一笔刷上去的。
// 跟「模糊」不是一回事：模糊把边界一起磨糊，这个越刷边越硬。

import { el } from "../../ui/dom.js";
import { DEFAULT, MIN_RADIUS, MAX_RADIUS, normalize, isIdentity } from "../../core/oilpaint.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const PRESETS = [
  { key: "light", label: "轻扫", radius: 2, strength: 100 },
  { key: "oil", label: "油画", radius: 4, strength: 100 },
  { key: "thick", label: "厚涂", radius: 7, strength: 100 },
  { key: "wash", label: "淡染", radius: 4, strength: 55 },
];

const fmtRadius = (v) => (v < MIN_RADIUS ? "不刷" : `笔触 ${v}px`);
const fmtStrength = (v) => `${v}%`;

export function oilpaintPanel(ws) {
  return {
    title: "油画",
    desc: "把画面刷成一笔一笔的色块，边却不会被磨糊：挑邻域里最平的那块填进来，块内抹平、块界留下。半径是笔触粗细，强度是跟原样混多少。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      const info = el("div.stats");

      const radius = slider({
        min: 0, max: MAX_RADIUS, value: DEFAULT.radius, format: fmtRadius,
        onInput: (v) => { ws.oilpaint.radius = v; ws.render(); syncPresets(); syncInfo(); },
      });
      const strength = slider({
        min: 0, max: 100, value: DEFAULT.strength, format: fmtStrength,
        onInput: (v) => { ws.oilpaint.strength = v; ws.render(); syncPresets(); syncInfo(); },
      });

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        null,
        (key) => {
          const p = PRESETS.find((it) => it.key === key);
          if (!p) return;
          Object.assign(ws.oilpaint, { radius: p.radius, strength: p.strength });
          syncSliders();
          ws.render();
          syncPresets();
          syncInfo();
        },
      );

      const quality = slider({
        min: 30, max: 95, value: 92, format: (v) => `${v}%`,
        onInput: (v) => { opts.quality = v / 100; },
      });
      const formatBox = formatSeg(["jpeg", "png", "webp"], "jpeg", (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      const qualityField = field("质量", quality.input, quality.out);

      const exportBtn = primaryBtn("刷成油画导出", async () => {
        if (isIdentity(ws.oilpaint)) {
          ws.toast("笔触半径是 0，跟直接导出没区别");
          return;
        }
        await ws.export({ format: opts.format, quality: opts.quality, suffix: "oil" });
      });

      const resetBtn = ghostBtn("不刷", () => {
        Object.assign(ws.oilpaint, DEFAULT);
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
      });

      function syncSliders() {
        const o = normalize(ws.oilpaint);
        radius.set(o.radius);
        strength.set(o.strength);
      }

      function syncPresets() {
        const o = normalize(ws.oilpaint);
        const hit = PRESETS.find((p) => p.radius === o.radius && p.strength === o.strength);
        presetBox.set(hit ? hit.key : null);
      }

      function syncInfo() {
        const o = normalize(ws.oilpaint);
        const doc = ws.doc;
        info.replaceChildren(
          statRow("状态", isIdentity(o) ? "未改动" : `笔触 ${o.radius}px · 混 ${o.strength}%`),
          statRow("每个像素参考", o.radius ? `${(o.radius * 2 + 1) ** 2} 个邻居（四块各约一半）` : "—"),
          statRow("耗时", o.radius >= 6 ? "较慢：大笔触要扫更多邻居" : o.radius ? "快" : "—"),
          statRow("原图", doc ? `${doc.width} × ${doc.height}` : "还没有图"),
        );
      }

      const nodes = [
        group("预设", presetBox),
        group(
          "笔触",
          field("粗细", radius.input, radius.out),
          field("混合", strength.input, strength.out),
          hint("粗细是笔触半径，越大块越整片、细节掉得越多。混合留低一点能保住部分原来的层次，像薄薄刷一层。"),
        ),
        group("输出格式", formatBox, qualityField),
        group("结果", info),
        group("带走", exportBtn, resetBtn, hint("跟模糊的区别：模糊会把边界一起磨掉，油画是块内抹平、块界留下，所以刷完边反而更硬。它排在锐化之前，锐化正好把笔触的边描清。")),
      ];

      function onLoad() {
        syncSliders();
        syncPresets();
        syncInfo();
      }

      syncInfo();
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", onLoad);
      const offHistory = ws.on("history", onLoad);

      return {
        nodes,
        dispose() {
          offLoad();
          offSelect();
          offHistory();
        },
      };
    },
  };
}

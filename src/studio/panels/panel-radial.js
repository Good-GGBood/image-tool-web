// 径向模糊：围绕一个中心点糊开。缩放像镜头往前冲，旋转像慢门时转机身。
// 状态直接读写 ws.radial —— 预览与导出都从这里取，面板里不留副本。

import { MAX_AMOUNT, PRESETS, isIdentity, presetOf } from "../../core/radial.js";
import { el } from "../../ui/dom.js";
import { field, group, seg, slider, chips, formatSeg, primaryBtn, ghostBtn, hint, statRow } from "../controls.js";

const FORMATS = ["jpeg", "png", "webp"];

const MODES = [
  ["zoom", "缩放（往里冲）"],
  ["spin", "旋转（慢慢转）"],
];

export function radialPanel(ws) {
  return {
    title: "径向模糊",
    desc: "选一个点当中心，画面从它往外糊开。越靠边糊得越厉害，中心那一点几乎不动。",
    build() {
      const r = ws.radial;
      const stats = el("div.stats");
      const opts = { format: "jpeg", quality: 0.92 };

      const amount = slider({
        min: 0,
        max: MAX_AMOUNT,
        step: 1,
        value: r.amount,
        format: (v) => `${v}%`,
        onInput: (v) => {
          r.amount = v;
          markCustom();
        },
      });

      const modeSeg = seg(MODES, r.mode, (v) => {
        r.mode = v;
        markCustom();
      });

      const cx = slider({
        min: 0,
        max: 100,
        step: 1,
        value: Math.round(r.cx * 100),
        format: (v) => `${v}%`,
        onInput: (v) => {
          r.cx = v / 100;
          markCustom();
        },
      });

      const cy = slider({
        min: 0,
        max: 100,
        step: 1,
        value: Math.round(r.cy * 100),
        format: (v) => `${v}%`,
        onInput: (v) => {
          r.cy = v / 100;
          markCustom();
        },
      });

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        null,
        (key) => {
          const p = presetOf(key);
          r.mode = p.mode;
          r.amount = p.amount;
          r.cx = p.cx;
          r.cy = p.cy;
          syncSliders();
          markCustom();
        },
      );

      const quality = slider({
        min: 60,
        max: 95,
        value: Math.round(opts.quality * 100),
        format: (v) => `${v}%`,
        onInput: (v) => {
          opts.quality = v / 100;
        },
      });
      const qualityField = field("质量", quality.input, quality.out);

      const fmtSeg = formatSeg(FORMATS, opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
        syncInfo();
      });
      qualityField.hidden = opts.format === "png";

      const exportBtn = primaryBtn("模糊并下载", async () => {
        if (!ws.doc) return;
        if (isIdentity(r)) {
          ws.toast("强度是 0，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        exportBtn.disabled = true;
        ws.status.show("正在模糊…");
        try {
          await ws.export({ format: opts.format, quality: opts.quality, suffix: "radial" });
        } catch (err) {
          ws.toast(`导出失败：${err.message}`, { type: "error" });
          ws.status.error("导出失败");
        } finally {
          exportBtn.disabled = false;
        }
      });

      const resetBtn = ghostBtn("全部清除", () => {
        r.mode = "zoom";
        r.amount = 0;
        r.cx = 0.5;
        r.cy = 0.5;
        syncSliders();
        markCustom();
      });

      function syncSliders() {
        amount.set(r.amount);
        cx.set(Math.round(r.cx * 100));
        cy.set(Math.round(r.cy * 100));
        modeSeg.set(r.mode);
      }

      function syncPresets() {
        const hit = PRESETS.find(
          (p) => Math.round(p.amount) === Math.round(r.amount)
            && p.mode === r.mode
            && Math.abs(p.cx - r.cx) < 0.005
            && Math.abs(p.cy - r.cy) < 0.005,
        );
        presetBox.set(hit ? hit.key : null);
      }

      function markCustom() {
        syncPresets();
        syncInfo();
        ws.render();
      }

      function syncInfo() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          exportBtn.disabled = true;
          return;
        }
        exportBtn.disabled = false;
        const out = ws.preview?.out ?? { width: ws.doc.width, height: ws.doc.height };
        stats.replaceChildren(
          statRow("方式", r.mode === "spin" ? "旋转" : "缩放"),
          statRow("强度", isIdentity(r) ? "不模糊" : `${Math.round(r.amount)}%`),
          statRow("中心点", `${Math.round(r.cx * 100)}% · ${Math.round(r.cy * 100)}%`),
          statRow("输出尺寸", `${out.width} × ${out.height}`),
        );
      }

      const onImage = () => {
        syncSliders();
        syncPresets();
        syncInfo();
      };
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", onImage);
      onImage();

      return {
        nodes: [
          group("方式", modeSeg, presetBox),
          group("强度", field("强度", amount.input, amount.out)),
          group("中心点", field("横向", cx.input, cx.out), field("纵向", cy.input, cy.out)),
          group("输出", fmtSeg, qualityField),
          group("结果", stats),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("缩放是朝中心收，旋转是绕中心转。中心点只能放在画面里 —— 想整张都糊，放到角上是最接近的做法。"),
          ),
        ],
        dispose() {
          off1();
          off2();
          off3();
        },
      };
    },
  };
}

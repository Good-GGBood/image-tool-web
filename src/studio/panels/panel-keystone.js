import { el } from "../../ui/dom.js";
import { field, ghostBtn, group, hint, quickOutput, slider, statRow } from "../controls.js";
import { DEFAULT, describe, normalize, skewOf } from "../../core/keystone.js";

/** 两条边 + 四个角，全用滑杆。八个滑杆看不清，分三组。 */
const EDGES = [
  ["top", "上边往里收"],
  ["bottom", "下边往里收"],
  ["left", "左边往里收"],
  ["right", "右边往里收"],
];

const ANGLES = [
  ["tl", "左上角"],
  ["tr", "右上角"],
  ["bl", "左下角"],
  ["br", "右下角"],
];

export function keystonePanel(ws) {
  return {
    title: "梯形校正",
    desc: "拍歪的矩形拉正 —— 指定画面里那个梯形的四条边，把它们推回直角。",

    build() {
      const o = { ...normalize(ws.keystone) };
      const controls = {};
      const nodes = [];

      const syncInfo = () => {
        info.replaceChildren(
          statRow("状态", describe(o)),
          statRow("上边", `${Math.round(w().topLen)} px`),
          statRow("下边", `${Math.round(w().botLen)} px`),
          statRow("左边", `${Math.round(w().leftLen)} px`),
          statRow("右边", `${Math.round(w().rightLen)} px`),
          statRow("侧倒程度", skewText()),
        );
      };

      /** 当前画布尺寸，拿不到就给个合理默认。 */
      const w = () => {
        const s = ws.doc?.source;
        const cw = s?.naturalWidth || s?.width || 1000;
        const ch = s?.naturalHeight || s?.height || 1000;
        return { ...skewOf(cw, ch, o), cw, ch };
      };

      const skewText = () => {
        const s = w();
        const side = Math.abs(s.topLen - s.botLen);
        const top = Math.abs(s.leftLen - s.rightLen);
        if (side < 0.5 && top < 0.5) return "没有歪";
        const parts = [];
        if (side >= 0.5) parts.push(`上下差 ${Math.round(side)} px`);
        if (top >= 0.5) parts.push(`左右差 ${Math.round(top)} px`);
        return parts.join("，");
      };

      const apply = () => {
        ws.keystone = { ...o };
        syncInfo();
        ws.render();
      };

      for (const [key, label] of EDGES) {
        const ctl = slider({
          min: -30,
          max: 40,
          step: 1,
          value: o[key],
          format: (v) => `${v > 0 ? "+" : ""}${v}%`,
          onInput: (v) => {
            o[key] = v;
            apply();
          },
        });
        controls[key] = ctl;
        nodes.push(field(label, ctl.input, ctl.out));
      }

      nodes.push(
        group(
          "四个角",
          hint("边滑杆推整条边，角滑杆单独推一个角 —— 一个角塌下去的时候用这里的。"),
          ...ANGLES.map(([key, label]) => {
            const ctl = slider({
              min: -30,
              max: 40,
              step: 1,
              value: o[key],
              format: (v) => `${v > 0 ? "+" : ""}${v}%`,
              onInput: (v) => {
                o[key] = v;
                apply();
              },
            });
            controls[key] = ctl;
            return field(label, ctl.input, ctl.out);
          }),
        ),
      );

      const rot = slider({
        min: -15,
        max: 15,
        step: 0.5,
        value: o.rotate,
        format: (v) => `${v}°`,
        onInput: (v) => {
          o.rotate = v;
          apply();
        },
      });
      controls.rotate = rot;
      nodes.push(
        field("微调旋转", rot.input, rot.out),
        hint("手持拍摄常常还带一点歪 —— 梯形推正了但地平线还是斜的，用这个补。"),
      );

      /* ---- 输出策略 ---- */
      const keepRow = el("div.chip-row");
      const keepBtns = [
        ["stretch", "铺满"],
        ["crop", "保比例"],
      ].map(([key, label]) => {
        const b = el("button.chip", { type: "button", text: label });
        b.setAttribute("aria-pressed", String(o.keep === key));
        b.addEventListener("click", () => {
          o.keep = key;
          for (const [k, btn] of keepBtns) btn.setAttribute("aria-pressed", String(k === key));
          apply();
        });
        keepRow.append(b);
        return [key, b];
      });

      nodes.push(
        group(
          "输出",
          keepRow,
          hint("「铺满」让校正后的画面填满整个画布，比例可能变；「保比例」宁可裁一点边。"),
        ),
      );

      /* ---- 统计 ---- */
      const info = el("div.stat-list");
      nodes.push(group("读数", info));

      /* ---- 归零 ---- */
      const reset = ghostBtn("归零", () => {
        Object.assign(o, DEFAULT);
        for (const [key, ctl] of Object.entries(controls)) ctl.set(DEFAULT[key] ?? 0);
        for (const [k, btn] of keepBtns) btn.setAttribute("aria-pressed", String(k === DEFAULT.keep));
        apply();
      });
      nodes.push(reset);

      /* ---- 跟随图片 ---- */
      const off = ws.on("load", () => {
        syncInfo();
      });
      const offSel = ws.on("select", () => {
        syncInfo();
      });

      syncInfo();

      return {
        nodes: [...nodes, quickOutput(ws, "keystone")],
        dispose() {
          off?.();
          offSel?.();
        },
      };
    },
  };
}

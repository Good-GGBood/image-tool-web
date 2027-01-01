// 变形宽银幕光晕：把亮点往左右拉成一条细长蓝线。
//
// 这是「电影感」最容易被认出来的特征 —— 变形镜组把光点在横向上压扁，
// 高光就拖成横条，而不是普通镜头那样散成一团圆斑。
//
// 面板只负责参数，绘制交给 pipeline —— 跟 halation / glow / starburst 一样，
// 都是存参数到 ws.anamorphic 然后 ws.render()。不在这里自己算像素，
// 因为全尺寸一次要几百毫秒，每拖一下滑杆都重算会卡死。

import { DEFAULT, TINTS, describe, normalize, tintOf } from "../../core/anamorphic.js";
import { chips, field, ghostBtn, group, hint, quickOutput, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";

export function anamorphicPanel(ws) {
  return {
    title: "变形光晕",
    desc: "把画面里的亮点往左右各拉出一条细长蓝线 —— 这是变形宽银幕镜头的标志。跟「芒」不同：芒是一圈放射，这个只有水平一条。",
    build() {
      let o = { ...ws.anamorphic };

      const info = el("div.stats");
      const tintBox = chips(
        TINTS.map(([k, label]) => [k, label]),
        o.tint,
        (v) => {
          o.tint = v;
          apply();
        },
      );

      const amount = slider({
        min: 0,
        max: 100,
        value: o.amount,
        format: (v) => (v === 0 ? "关" : `${v}%`),
        onInput: (v) => {
          o.amount = v;
          apply();
        },
      });
      const threshold = slider({
        min: 0,
        max: 100,
        value: o.threshold,
        format: (v) => `${v}`,
        onInput: (v) => {
          o.threshold = v;
          apply();
        },
      });
      const stretch = slider({
        min: 0,
        max: 100,
        value: o.stretch,
        format: (v) => `${v}`,
        onInput: (v) => {
          o.stretch = v;
          apply();
        },
      });
      const thickness = slider({
        min: 0,
        max: 100,
        value: o.thickness,
        format: (v) => `${v}`,
        onInput: (v) => {
          o.thickness = v;
          apply();
        },
      });
      const falloff = slider({
        min: 0,
        max: 100,
        value: o.falloff,
        format: (v) => `${v}`,
        onInput: (v) => {
          o.falloff = v;
          apply();
        },
      });
      const tintMix = slider({
        min: 0,
        max: 100,
        value: o.tintMix,
        format: (v) => `${v}%`,
        onInput: (v) => {
          o.tintMix = v;
          apply();
        },
      });
      const gain = slider({
        min: 0,
        max: 100,
        value: o.gain,
        format: (v) => `${v}%`,
        onInput: (v) => {
          o.gain = v;
          apply();
        },
      });
      const levels = slider({
        min: 2,
        max: 6,
        value: o.levels,
        format: (v) => `${v} 级`,
        onInput: (v) => {
          o.levels = v;
          apply();
        },
      });

      function syncInfo() {
        const n = normalize(o);
        const t = tintOf(n.tint);
        info.replaceChildren(
          statRow("状态", describe(n)),
          statRow("颜色", t[1]),
          statRow("阈值亮度", `${Math.round((n.threshold / 100) * 255)}/255`),
          statRow(
            "拉丝长度",
            ws.doc ? `约 ${Math.round((n.stretch / 100) * Math.max(ws.doc.width, ws.doc.height) * 0.32)} px 半程` : "—",
          ),
          statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "还没有图"),
        );
      }

      function apply() {
        ws.anamorphic = { ...o };
        syncInfo();
        ws.render();
      }

      function onImage() {
        o = { ...ws.anamorphic };
        amount.set(o.amount);
        threshold.set(o.threshold);
        stretch.set(o.stretch);
        thickness.set(o.thickness);
        falloff.set(o.falloff);
        tintMix.set(o.tintMix);
        gain.set(o.gain);
        levels.set(o.levels);
        tintBox.set(o.tint);
        syncInfo();
      }

      const offLoad = ws.on("load", onImage);
      const offSelect = ws.on("select", onImage);
      const offHistory = ws.on("history", onImage);

      const resetBtn = ghostBtn("归零", () => {
        o = { ...DEFAULT };
        amount.set(o.amount);
        threshold.set(o.threshold);
        stretch.set(o.stretch);
        thickness.set(o.thickness);
        falloff.set(o.falloff);
        tintMix.set(o.tintMix);
        gain.set(o.gain);
        levels.set(o.levels);
        tintBox.set(o.tint);
        apply();
      });

      syncInfo();

      return {
        nodes: [
          // 每个滑杆都要过 field()：controls.js 的 slider 只给出 input+out 两个裸节点，
          // 不包一层 .field-label 就没有可读的名字，读屏和探针都找不到它。
          group(
            "强度",
            field("强度", amount.input, amount.out),
            hint("0 就是关掉。这个工具不动像素的形状，只在亮点旁边加光。"),
          ),
          group(
            "起亮阈值",
            field("起亮阈值", threshold.input, threshold.out),
            hint("只有亮过这条线的地方才拉丝。调低会让整幅图都开始发光，调高只留最亮的那几个点 —— 灯具、水面反光、窗户。"),
          ),
          group(
            "拉丝形状",
            field("长度", stretch.input, stretch.out),
            field("粗细", thickness.input, thickness.out),
            field("两头尖", falloff.input, falloff.out),
            hint("「粗细」越小越像一根针，越大越像一团横着的雾。「两头尖」让线在远处更快消失，不然会横穿整个画面。"),
          ),
          group(
            "颜色",
            tintBox,
            field("染色强度", tintMix.input, tintMix.out),
            hint("染色强度 0 保留原本高光的颜色，100 全换成上面的专色。经典变形镜头是蓝的，老镜偏红。"),
          ),
          group(
            "亮度与级数",
            field("增益", gain.input, gain.out),
            field("级数", levels.input, levels.out),
            hint("级数越多，尾巴越长越软，代价是更慢。3 级在 720 宽度下约 70ms。"),
          ),
          group("当前", info),
          group("操作", resetBtn),
          quickOutput(ws, "anamorphic"),
        ],
        dispose() {
          offLoad();
          offSelect();
          offHistory();
        },
      };
    },
  };
}

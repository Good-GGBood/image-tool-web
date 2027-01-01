import { el } from "../../ui/dom.js";
import { chips, field, ghostBtn, group, hint, quickOutput, slider, statRow } from "../controls.js";
import { DEFAULT, MODES, describe, normalize, stretchOf } from "../../core/panini.js";

/** 几个能直接点的视野档位 —— 拖滑杆找感觉太慢，常见焦段先摆出来。 */
const FOV_PRESETS = [
  [75, "75° 标准"],
  [100, "100° 广角"],
  [120, "120° 超广"],
  [150, "150° 鱼眼级"],
];

export function paniniPanel(ws) {
  return {
    title: "全景投影",
    desc: "把 360 全景图换成能看的平面构图 —— 同一片天空，换一种摊平的方法。",

    build() {
      const o = { ...normalize(ws.panini) };
      const controls = {};
      const nodes = [];

      const apply = () => {
        ws.panini = { ...o };
        syncInfo();
        ws.render();
      };

      /* ---- 模式 ---- */
      const modeChips = chips(MODES, o.mode, (v) => {
        o.mode = v;
        apply();
      });
      nodes.push(
        group(
          "投影方式",
          modeChips,
          hint("「潘尼尼」竖线始终是竖线、横线只弯一点，适合建筑和室内；「等距圆柱」横平竖直都不扭，但两端会被压扁。"),
        ),
      );

      /* ---- 视野 ---- */
      const fovCtl = slider({
        min: 30,
        max: 170,
        step: 1,
        value: o.fov,
        format: (v) => `${v}°`,
        onInput: (v) => {
          o.fov = v;
          apply();
        },
      });
      controls.fov = fovCtl;
      const fovChips = chips(FOV_PRESETS, null, (v) => {
        o.fov = v;
        fovCtl.set(v);
        fovChips.set(v);
        apply();
      });
      nodes.push(
        group(
          "视野",
          field("水平视野", fovCtl.input, fovCtl.out),
          fovChips,
          hint("视野越大，画面装进去的东西越多，边缘也越容易拉长。等距圆柱最多能开到一整圈（360°）。"),
        ),
      );

      /* ---- 直边压缩 ---- */
      const sqCtl = slider({
        min: 0,
        max: 400,
        step: 5,
        value: o.squash,
        format: (v) => (v === 0 ? "0（直线投影）" : `d=${(v / 100).toFixed(2)}`),
        onInput: (v) => {
          o.squash = v;
          apply();
        },
      });
      controls.squash = sqCtl;
      nodes.push(
        group(
          "直边压缩",
          field("强度 d", sqCtl.input, sqCtl.out),
          hint("d=0 就是普通的直线投影（四角拉得最狠）；往上推，边缘一点点收回来。1.5 左右最像人眼，4 以上接近正弦投影。"),
        ),
      );

      /* ---- 转向 ---- */
      const ANGLES = [
        ["yaw", "水平转头", -180, 180, 1, (v) => `${v}°`],
        ["pitch", "上下俯仰", -80, 80, 1, (v) => `${v}°`],
        ["roll", "地平线倾斜", -45, 45, 0.5, (v) => `${v}°`],
      ];
      nodes.push(
        group(
          "转向",
          hint("全景图不用裁也不用转 —— 直接转视角，转过去的地方从接缝的另一头补上。"),
          ...ANGLES.map(([key, label, min, max, step, fmt]) => {
            const ctl = slider({
              min, max, step,
              value: o[key],
              format: fmt,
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

      /* ---- 越界策略 ---- */
      const edgeChips = chips(
        [["clamp", "钳边"], ["transparent", "留透明"]],
        o.edge,
        (v) => {
          o.edge = v;
          apply();
        },
      );
      nodes.push(
        group(
          "超出画面的部分",
          edgeChips,
          hint("抬头抬到顶时，画面上下会露出球面之外 —— 「钳边」把边缘那一行拉过去，「留透明」就空着。"),
        ),
      );

      /* ---- 读数 ---- */
      const info = el("div.stat-list");
      const syncInfo = () => {
        const s = stretchOf(o);
        info.replaceChildren(
          statRow("状态", describe(o)),
          statRow("边缘横向拉伸", `${s.edgeScale.toFixed(2)}×`),
          statRow("中心横向拉伸", `${s.centerScale.toFixed(2)}×`),
          statRow("拉伸比（边缘/中心）", s.centerScale > 0 ? `${(s.edgeScale / s.centerScale).toFixed(2)}×` : "—"),
        );
      };
      nodes.push(
        group(
          "读数",
          info,
          hint("中心恒为 1×。边缘这个数越小，画面边上越不「抻」。"),
        ),
      );

      /* ---- 归零 ---- */
      nodes.push(
        ghostBtn("归零", () => {
          Object.assign(o, DEFAULT);
          for (const [key, ctl] of Object.entries(controls)) ctl.set(DEFAULT[key]);
          modeChips.set(DEFAULT.mode);
          edgeChips.set(DEFAULT.edge);
          fovChips.set(null);
          apply();
        }),
      );

      const off = ws.on("load", syncInfo);
      const offSel = ws.on("select", syncInfo);

      syncInfo();

      return {
        nodes: [...nodes, quickOutput(ws, "panini")],
        dispose() {
          off?.();
          offSel?.();
        },
      };
    },
  };
}

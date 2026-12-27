import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, seg, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { DEFAULT, MODES, PRESETS, isIdentity, normalize, presetOf, radiusPx, twirl } from "../../core/twirl.js";

const SAMPLE = 240;
const SAMPLE_H = 176;
const DEMO = { ...DEFAULT, amount: 100 };

// 小样要能看出「转了多少」：同心环看半径、放射线看角度、两个色点看方向。
// 平色块被扭了看不出来，这三样凑在一起，扭一下一眼就知道往哪边转。
function paintSource() {
  const img = new ImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  const cx = SAMPLE / 2;
  const cy = SAMPLE_H / 2;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const r = Math.hypot(dx, dy);
      const a = Math.atan2(dy, dx);
      // 同心环
      const ring = Math.floor(r / 11) % 2 === 0;
      let v = ring ? 232 : 150;
      // 放射线
      if (Math.abs(((a * 180) / Math.PI) % 30) < 4) v -= 60;
      // 两个色点，看清往哪边转
      if (Math.hypot(dx - 40, dy - 6) < 12) {
        d[i] = 214;
        d[i + 1] = 72;
        d[i + 2] = 58;
        d[i + 3] = 255;
        continue;
      }
      if (Math.hypot(dx + 34, dy + 30) < 9) {
        d[i] = 46;
        d[i + 1] = 96;
        d[i + 2] = 186;
        d[i + 3] = 255;
        continue;
      }
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
      d[i + 3] = 255;
    }
  }
  return img;
}

let last = null;

function paintSample(canvas, src, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx || !src) return;
  const half = SAMPLE >> 1;
  const out = new ImageData(new Uint8ClampedArray(src.data), SAMPLE, SAMPLE_H);
  last = twirl(out.data, SAMPLE, SAMPLE_H, o);
  const img = new ImageData(new Uint8ClampedArray(src.data), SAMPLE, SAMPLE_H);
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = half; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      img.data[i] = out.data[i];
      img.data[i + 1] = out.data[i + 1];
      img.data[i + 2] = out.data[i + 2];
    }
    const j = (y * SAMPLE + half) * 4;
    img.data[j] = 96;
    img.data[j + 1] = 92;
    img.data[j + 2] = 88;
  }
  ctx.putImageData(img, 0, 0);
}

export function twirlPanel(ws) {
  return {
    title: "径向变形",
    desc: "在一个圆里把画面扭一下：漩涡（转）、球面（鼓出来）、挤压（吸进去）。圆外不动，转角从圆心往外按平方衰减。",
    build() {
      let pc = { ...ws.twirl };
      let fmt = "png";
      let quality = 0.92;
      const source = paintSource();

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const modeBox = seg(MODES, pc.mode, (k) => {
        pc.mode = k;
        angleField.hidden = k !== "swirl";
        strengthField.hidden = k === "swirl";
        apply();
      });

      const amount = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.amount,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          pc.amount = v;
          apply();
        },
      });

      const radius = slider({
        min: 5,
        max: 100,
        step: 1,
        value: pc.radius,
        format: (v) => `${v}%`,
        onInput: (v) => {
          pc.radius = v;
          apply();
        },
      });

      const angle = slider({
        min: -720,
        max: 720,
        step: 5,
        value: pc.angle,
        format: (v) => (v === 0 ? "不转" : `${v}°`),
        onInput: (v) => {
          pc.angle = v;
          apply();
        },
      });
      const angleField = field("转角", angle.input, angle.out);

      const strength = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.strength,
        format: (v) => (v === 0 ? "不变" : `${v}%`),
        onInput: (v) => {
          pc.strength = v;
          apply();
        },
      });
      const strengthField = field("力度", strength.input, strength.out);

      const cxs = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.cx,
        format: (v) => `${v}%`,
        onInput: (v) => {
          pc.cx = v;
          apply();
        },
      });
      const cys = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.cy,
        format: (v) => `${v}%`,
        onInput: (v) => {
          pc.cy = v;
          apply();
        },
      });

      const qualitySlider = slider({
        min: 30,
        max: 95,
        step: 1,
        value: quality * 100,
        format: (v) => `${v}%`,
        onInput: (v) => {
          quality = v / 100;
        },
      });
      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      const formatBox = formatSeg(["png", "jpeg", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = true;

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        "",
        (key) => {
          pc = { ...pc, ...presetOf(key) };
          syncSliders();
          syncFields();
          ws.toast(`换成了「${PRESETS.find((p) => p.key === key).label}」`);
          apply();
        },
      );

      const info = el("div.stats");

      const exportBtn = primaryBtn("扭好并导出", () => {
        if (isIdentity(pc)) {
          ws.toast("现在还是原图，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "twirl" });
      });

      const resetBtn = ghostBtn("换回原图", () => {
        pc = { ...DEFAULT };
        syncSliders();
        syncFields();
        ws.twirl = { ...pc };
        apply();
      });

      function syncSliders() {
        modeBox.set(pc.mode);
        amount.set(pc.amount);
        radius.set(pc.radius);
        angle.set(pc.angle);
        strength.set(pc.strength);
        cxs.set(pc.cx);
        cys.set(pc.cy);
      }

      function syncFields() {
        angleField.hidden = pc.mode !== "swirl";
        strengthField.hidden = pc.mode === "swirl";
      }

      function syncInfo() {
        const n = normalize(pc);
        paintSample(sample, source, isIdentity(pc) ? DEMO : n);
        if (!ws.doc) {
          info.replaceChildren(statRow("输出尺寸", "还没有图"));
          return;
        }
        const w = ws.doc.width;
        const h = ws.doc.height;
        const mode = MODES.find((m) => m[0] === n.mode);
        info.replaceChildren(
          statRow("状态", isIdentity(pc) ? "未改动" : `强度 ${n.amount}%`),
          statRow("方式", mode ? mode[1] : n.mode),
          statRow("变形圆", `半径 ${radiusPx(n.radius, w, h)} 像素（短边的 ${n.radius}%）`),
          statRow("圆心", `${n.cx}% , ${n.cy}%`),
          n.mode === "swirl" ? statRow("转角", `${n.angle}°`) : statRow("力度", `${n.strength}%`),
          statRow("最大位移", last ? `${last.maxShift.toFixed(1)} 像素（小样）` : "—"),
          statRow("输出尺寸", `${w} × ${h}`),
        );
      }

      function apply() {
        ws.twirl = { ...pc };
        syncInfo();
        ws.render();
      }

      function onImage() {
        pc = { ...ws.twirl };
        syncSliders();
        syncFields();
        syncInfo();
      }

      const offLoad = ws.on("load", onImage);
      const offSelect = ws.on("select", onImage);
      const offHistory = ws.on("history", onImage);

      syncSliders();
      syncFields();
      syncInfo();

      return {
        nodes: [
          group(
            "小样",
            sample,
            hint("左半原图、右半扭过。同心环看半径有没有被推、放射线看转了多少、红蓝两点看往哪边转。圆外那圈不该有任何变化。"),
          ),
          group(
            "方式",
            modeBox,
            hint("漩涡是转，球面是把中心鼓出来（等于放大），挤压是把中心吸进去（等于缩小）。三条曲线都搬自 glfx.js。"),
          ),
          group(
            "圆",
            field("强度", amount.input, amount.out),
            field("半径", radius.input, radius.out),
            hint("半径按短边折算：同一个百分比在缩略图和原图上扭的是同一块地方。"),
          ),
          group(
            "力",
            angleField,
            strengthField,
            hint("转角按半径平方衰减：圆心转满角度，到半径边上正好 0 —— 所以圆边上看不出接缝。"),
          ),
          group("圆心", field("左右", cxs.input, cxs.out), field("上下", cys.input, cys.out), presetBox),
          group("输出格式", formatBox, qualityField, hint("重采样会轻微糊，JPEG 再糊一次就成了脏边。要留着就选 PNG。")),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("它排在水波纹之后、锐化之前：都是「画面内容的位移」，都要双线性重采样，锐化在后面正好把这层软补回来。"),
          ),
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

import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { DEFAULT, PRESETS, inkWash, isIdentity, normalize } from "../../core/inkwash.js";

const SAMPLE = 236;
const SAMPLE_H = 150;

// PRESETS 是元组 [[key, label, opts]…]，core 不提供 presetOf，命中判定就按五个数值比。
function presetOf(o) {
  const hit = PRESETS.find(([, , opts]) => Object.keys(opts).every((k) => Number(opts[k]) === Number(o[k])));
  return hit ? hit[0] : "";
}

// 小样要一深一浅各一块，还要有一条硬边：水墨的差别全在「哪儿给墨、墨洇多远、
// 边上的骨力够不够」。细节繁密的照片画出来只是一团灰，看不出墨在干什么。
const INKS = [
  ["#1c1a17", "焦墨"],
  ["#2b2320", "松烟"],
  ["#12303a", "青墨"],
  ["#3a1d1d", "朱墨"],
  ["#000000", "纯黑"],
];

function paintSample(canvas, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const img = ctx.createImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      const t = y / (SAMPLE_H - 1);
      // 远景：上亮下暗的天
      let r = 226 - t * 70;
      let g = 232 - t * 74;
      let b = 224 - t * 66;
      // 山：一块硬边的大暗块，骨力就补在这条边上
      const ridge = 96 - Math.abs(x - 118) * 0.34;
      if (y > ridge) {
        const k = Math.min(1, (y - ridge) / 30);
        r = 150 - k * 96;
        g = 158 - k * 98;
        b = 156 - k * 92;
      }
      // 水：下半幅一片浅灰，留白够高就整片不给墨
      if (y > 108) {
        const k = (y - 108) / (SAMPLE_H - 108);
        r = 198 + k * 26;
        g = 206 + k * 24;
        b = 210 + k * 20;
      }
      // 一叶小舟：只有两三像素宽的硬边
      if (y > 118 && y < 124 && x > 68 && x < 104) {
        r = 62;
        g = 64;
        b = 66;
      }
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  if (isIdentity(o)) {
    // 空态也要看得出「画出来是什么样」：给一档演示再整体压淡
    inkWash(d, SAMPLE, SAMPLE_H, { strength: 100, ink: 70, bleed: 52, bone: 46, paper: 40, blank: 80, color: "#1c1a17" });
    for (let i = 0; i < d.length; i += 4) {
      d[i] += 46;
      d[i + 1] += 46;
      d[i + 2] += 46;
    }
  } else {
    inkWash(d, SAMPLE, SAMPLE_H, o);
  }
  ctx.putImageData(img, 0, 0);
}

export function inkwashPanel(ws) {
  return {
    title: "水墨",
    desc: "把照片画成一张水墨：暗处落墨、亮处留白，笔锋在硬边上补一道骨力，墨顺着水在纸里洇开。",
    build() {
      let iw = { ...ws.inkwash };
      let fmt = "jpeg";
      let quality = 0.92;

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const strength = slider({
        min: 0,
        max: 100,
        step: 1,
        value: iw.strength,
        format: (v) => (v === 0 ? "原图" : `${v}%`),
        onInput: (v) => {
          iw.strength = v;
          apply();
        },
      });

      const ink = slider({
        min: 0,
        max: 100,
        step: 1,
        value: iw.ink,
        format: (v) => (v === 0 ? "不着墨" : `${v}%`),
        onInput: (v) => {
          iw.ink = v;
          apply();
        },
      });

      const bleed = slider({
        min: 0,
        max: 100,
        step: 1,
        value: iw.bleed,
        format: (v) => (v === 0 ? "不洇" : `${v}%`),
        onInput: (v) => {
          iw.bleed = v;
          apply();
        },
      });

      const bone = slider({
        min: 0,
        max: 100,
        step: 1,
        value: iw.bone,
        format: (v) => (v === 0 ? "不用笔" : `${v}%`),
        onInput: (v) => {
          iw.bone = v;
          apply();
        },
      });

      const paper = slider({
        min: 0,
        max: 100,
        step: 1,
        value: iw.paper,
        format: (v) => (v === 0 ? "光纸" : `${v}%`),
        onInput: (v) => {
          iw.paper = v;
          apply();
        },
      });

      const blank = slider({
        min: 20,
        max: 100,
        step: 1,
        value: iw.blank,
        format: (v) => `留白 ${v}%`,
        onInput: (v) => {
          iw.blank = v;
          apply();
        },
      });

      const presetBox = chips(
        PRESETS.map(([key, label]) => [key, label]),
        presetOf(iw),
        (key) => {
          const hit = PRESETS.find(([k]) => k === key);
          if (!hit) return;
          Object.assign(iw, hit[2], { strength: iw.strength > 0 ? iw.strength : 100 });
          syncSliders();
          apply();
        },
      );

      const colorBox = chips(
        INKS,
        INKS.some(([c]) => c === iw.color) ? iw.color : "",
        (c) => {
          iw.color = c;
          colorInput.value = c;
          apply();
        },
      );

      const colorInput = el("input", { type: "color", value: /^#[0-9a-f]{6}$/i.test(iw.color) ? iw.color : "#1c1a17" });
      colorInput.addEventListener("input", () => {
        iw = ws.inkwash;
        iw.color = colorInput.value;
        apply();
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

      const formatBox = formatSeg(["jpeg", "png", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });

      const info = el("div.stats");

      const exportBtn = primaryBtn("这样导出", () => {
        if (isIdentity(iw)) {
          ws.toast("强度是 0，画面一点没动，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "inkwash" });
      });

      const resetBtn = ghostBtn("不画", () => {
        Object.assign(iw, { ...DEFAULT });
        syncSliders();
        ws.inkwash = { ...iw };
        apply();
      });

      function syncSliders() {
        strength.set(iw.strength);
        ink.set(iw.ink);
        bleed.set(iw.bleed);
        bone.set(iw.bone);
        paper.set(iw.paper);
        blank.set(iw.blank);
        colorInput.value = /^#[0-9a-f]{6}$/i.test(iw.color) ? iw.color : "#1c1a17";
      }

      function syncInfo() {
        paintSample(sample, iw);
        if (!ws.doc) {
          info.replaceChildren(statRow("尺寸", "还没有图"));
          return;
        }
        const n = normalize(iw);
        info.replaceChildren(
          statRow("状态", isIdentity(iw) ? "原图未动" : `水墨 ${n.strength}%`),
          statRow("墨量 / 洇", isIdentity(iw) ? "—" : `${n.ink}% / ${n.bleed}%`),
          statRow("留白", `${n.blank}% · 亮过 ${100 - n.blank}% 的地方不着墨`),
          statRow("墨色", n.color),
          statRow("画布", `${ws.doc.width} × ${ws.doc.height}`),
        );
      }

      function apply() {
        ws.inkwash = { ...iw };
        presetBox.set(presetOf(iw));
        colorBox.set(INKS.some(([c]) => c === iw.color) ? iw.color : "");
        syncInfo();
        ws.render();
      }

      function onImage() {
        iw = { ...ws.inkwash };
        syncSliders();
        presetBox.set(presetOf(iw));
        colorBox.set(INKS.some(([c]) => c === iw.color) ? iw.color : "");
        syncInfo();
      }

      const offLoad = ws.on("load", onImage);
      const offSelect = ws.on("select", onImage);
      const offHistory = ws.on("history", onImage);

      syncSliders();
      syncInfo();

      return {
        nodes: [
          group(
            "小样",
            sample,
            hint("一座山、一片水、一条小舟：山的边缘会补出骨力，水面淡到不留墨，小舟那条硬边会被洇软。"),
          ),
          group("预设", presetBox, hint("「淡墨」墨淡而洇得开、「泼墨」几乎不留白、「枯笔」几乎不洇。")),
          group(
            "落墨",
            field("强度", strength.input, strength.out),
            hint("强度是整体混回原图的比例。水墨会把颜色全部换成墨色，想留住一点原色就往下拉。"),
          ),
          group(
            "墨",
            field("墨量", ink.input, ink.out),
            field("留白", blank.input, blank.out),
            hint("墨量管「暗到多深」，留白管「多少地方干脆不落墨」：留白越高，画面越空。"),
          ),
          group(
            "水",
            field("洇开", bleed.input, bleed.out),
            hint("墨落在湿纸上会往外走，边走边淡。洇得远，硬边就化成一片；洇到 0 就是干笔勾的线。"),
          ),
          group(
            "笔",
            field("骨力", bone.input, bone.out),
            hint("亮暗交界处补一道浓墨，模仿笔锋收笔。骨力只管边，不管大块暗部。"),
          ),
          group(
            "纸",
            field("纸纹", paper.input, paper.out),
            hint("纸的纤维从淡墨里透出来，重墨处看不见 —— 这也是留白与纸纹要一起调的原因。"),
          ),
          group(
            "墨色",
            colorBox,
            field("自己调", colorInput),
            hint("墨不一定是纯黑：松烟偏暖、青墨偏冷，泼墨配朱墨就是另一路画法。"),
          ),
          group("输出格式", formatBox, qualityField, hint("水墨大片平色，JPEG 压得很动；要留纸纹就选 PNG。")),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("水墨会把细节换掉、回不来。想只画一处，先用局部蒙版圈出那块再画。"),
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

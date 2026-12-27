import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import {
  DEFAULT,
  PLATES,
  SPOTS,
  VIEWS,
  isIdentity,
  normalize,
  paintAll,
  paintPlate,
  plateOf,
  separate,
  spotOf,
} from "../../core/separation.js";

const SAMPLE = 248;
const SAMPLE_H = 156;

// 小样要有四样东西，每样对应分色的一个判据：
//   · 一片橙红 —— 品红版该重、青版该轻（看单版浓度对不对）
//   · 一片深蓝 —— 青版该重（跟橙红正好相反，两块版不会一起重）
//   · 一片纯黑 —— GCR 拉满时该全归黑版，青品黄归零
//   · 一条从白到黑的灰阶 —— 看四块版的浓度是不是随亮度单调
function paintSource() {
  const img = new ImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  const bandW = SAMPLE / 4;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      const band = Math.min(3, Math.floor(x / bandW));
      let r;
      let g;
      let b;
      if (band === 0) {
        // 橙红：R 高、G 中、B 低
        r = 226;
        g = 96;
        b = 44;
      } else if (band === 1) {
        // 深蓝：B 高、R 低
        r = 26;
        g = 58;
        b = 158;
      } else if (band === 2) {
        // 纯黑
        r = 8;
        g = 8;
        b = 10;
      } else {
        // 灰阶：上白下黑
        const t = y / (SAMPLE_H - 1);
        const v = Math.round(252 - t * 244);
        r = v;
        g = v;
        b = v;
      }
      // 叠一条细白线，看网点会不会把细线吃掉
      if (y % 40 < 2) {
        r = Math.min(255, r + 70);
        g = Math.min(255, g + 70);
        b = Math.min(255, b + 70);
      }
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  return img;
}

function paintSample(canvas, src, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx || !src) return;
  // 关着的时候直接画原图：主画布此时也不动（applySeparation 会 early return，
  // 小样不这么做就会出现「小样已经是版、主画布还是原图」的错位）。
  if (o.amount <= 0.5) {
    ctx.putImageData(src, 0, 0);
    return { total: 0, coverage: {} };
  }
  const sep = separate(src.data, SAMPLE, SAMPLE_H, o);
  let out;
  if (o.view === "all") {
    const all = paintAll(sep.plates, SAMPLE, SAMPLE_H, o);
    // 并排缓冲是 (SAMPLE/4)*4 宽，这里再拉回 SAMPLE 宽，跟画布对齐
    const cellW = Math.max(1, Math.floor(SAMPLE / 4));
    const total = cellW * 4;
    const buf = new Uint8ClampedArray(SAMPLE * SAMPLE_H * 4);
    for (let y = 0; y < SAMPLE_H; y++) {
      for (let x = 0; x < SAMPLE; x++) {
        const sx = Math.min(total - 1, Math.floor((x * total) / SAMPLE));
        const si = (y * total + sx) * 4;
        const di = (y * SAMPLE + x) * 4;
        buf[di] = all[si];
        buf[di + 1] = all[si + 1];
        buf[di + 2] = all[si + 2];
        buf[di + 3] = 255;
      }
    }
    out = new ImageData(buf, SAMPLE, SAMPLE_H);
  } else {
    out = new ImageData(paintPlate(sep.plates[o.plate], SAMPLE, SAMPLE_H, o), SAMPLE, SAMPLE_H);
  }
  ctx.putImageData(out, 0, 0);
  return sep;
}

export function separationPanel(ws) {
  // 直接读写工作区状态 —— 跟调色、曲线一样属于「工作区状态」。
  // 一开始用本地副本 `sp`、只在导出时写回 ws，结果就是「滑杆动了、主画布不动」，
  // 因为预览走的是 ws.separation，不是 sp。
  const sp = ws.separation ?? (ws.separation = { ...DEFAULT });

  return {
    title: "分色预览",
    desc: "把画面拆成青品黄黑四块版，一块一块看 —— 查版就是这么查的。",
    build() {
      const sample = el("canvas", { class: "sample-canvas", width: SAMPLE, height: SAMPLE_H });
      const source = paintSource();

      const amount = slider({
        label: "启用",
        min: 0,
        max: 100,
        step: 1,
        value: sp.amount,
        format: (v) => (v < 1 ? "关" : `${v}%`),
        onInput: (v) => {
          sp.amount = v;
          apply();
        },
      });

      const plateBox = chips(
        PLATES.map((p) => [p.key, p.label]),
        sp.plate,
        (v) => {
          sp.plate = v;
          sp.view = "plate";
          viewBox.set("plate");
          apply();
        },
      );

      const viewBox = chips(
        VIEWS.map((v) => [v.key, v.label]),
        sp.view,
        (v) => {
          sp.view = v;
          apply();
        },
      );

      const gcr = slider({
        label: "黑版替换",
        min: 0,
        max: 100,
        step: 1,
        value: sp.gcr,
        format: (v) => (v < 1 ? "全用青品黄" : v > 99 ? "全用黑" : `${v}%`),
        onInput: (v) => {
          sp.gcr = v;
          apply();
        },
      });

      const ink = slider({
        label: "油墨上限",
        min: 100,
        max: 400,
        step: 5,
        value: sp.ink,
        format: (v) => `${v}%`,
        onInput: (v) => {
          sp.ink = v;
          apply();
        },
      });

      const density = slider({
        label: "上墨浓度",
        min: 0,
        max: 200,
        step: 1,
        value: sp.density,
        format: (v) => `${v}%`,
        onInput: (v) => {
          sp.density = v;
          apply();
        },
      });

      const spotBox = chips(
        SPOTS.map((s) => [s.key, s.label]),
        sp.spot,
        (v) => {
          sp.spot = v;
          apply();
        },
      );

      const dots = slider({
        label: "网点",
        min: 0,
        max: 100,
        step: 1,
        value: sp.dots,
        format: (v) => (v < 1 ? "连续调" : `${v}%`),
        onInput: (v) => {
          sp.dots = v;
          apply();
        },
      });

      const cell = slider({
        label: "网点间距",
        min: 2,
        max: 24,
        step: 1,
        value: sp.cell,
        format: (v) => `${v} px`,
        onInput: (v) => {
          sp.cell = v;
          apply();
        },
      });

      const invertBox = chips(
        [
          ["off", "正相"],
          ["on", "反相"],
        ],
        sp.invert ? "on" : "off",
        (v) => {
          sp.invert = v === "on";
          apply();
        },
      );

      let fmt = "png";
      let quality = 0.9;
      const q = slider({
        label: "质量",
        min: 50,
        max: 100,
        step: 1,
        value: 90,
        format: (v) => `${v}`,
        onInput: (v) => {
          quality = v / 100;
        },
      });
      // 先声明再给 formatSeg 用：formatSeg 的回调在切格式时就会读它，
      // 反过来写会踩 TDZ（点一下格式就 ReferenceError）。
      const qualityField = field("质量", q.input, q.out);
      qualityField.hidden = true; // png 没有质量可调
      const formatBox = formatSeg(["png", "jpeg", "webp"], "png", (v) => {
        fmt = v;
        qualityField.hidden = v === "png";
      });

      const info = el("div", { class: "stat" });

      function syncInfo(sep) {
        const rows = [
          statRow("版", sp.view === "all" ? "四版并排" : plateOf(sp.plate).label),
          statRow("总墨量", sep.total > 0 ? `${sep.total.toFixed(0)}%` : "—"),
        ];
        if (sep.total > 0) {
          const cov = sep.coverage;
          rows.push(
            statRow("青", `${(cov.c * 100).toFixed(0)}%`),
            statRow("品红", `${(cov.m * 100).toFixed(0)}%`),
            statRow("黄", `${(cov.y * 100).toFixed(0)}%`),
            statRow("黑", `${(cov.k * 100).toFixed(0)}%`),
          );
          if (cov.spot > 0) rows.push(statRow("专色", `${(cov.spot * 100).toFixed(0)}%`));
          if (sep.total > sp.ink) rows.push(statRow("注意", "总墨量超上限，已按比例压下来"));
        }
        if (sp.spot !== "none") rows.push(statRow("专色墨", spotOf(sp.spot).label));
        rows.push(statRow("网点", sp.dots < 1 ? "连续调（查版用）" : `${sp.dots}% @ ${sp.cell}px`));
        info.replaceChildren(...rows);
      }

      let lastSep = null;

      function apply() {
        const o = normalize({ ...sp, view: sp.view });
        lastSep = paintSample(sample, source, o) ?? lastSep;
        if (lastSep) syncInfo(lastSep);
        else syncInfo({ total: 0, coverage: {} });
        ws.render();
      }

      const resetBtn = ghostBtn("回到默认", () => {
        Object.assign(sp, DEFAULT);
        amount.set(sp.amount);
        gcr.set(sp.gcr);
        ink.set(sp.ink);
        density.set(sp.density);
        dots.set(sp.dots);
        cell.set(sp.cell);
        plateBox.set(sp.plate);
        viewBox.set(sp.view);
        spotBox.set(sp.spot);
        invertBox.set(sp.invert ? "on" : "off");
        apply();
      });

      const exportBtn = primaryBtn("用这套参数导出", () => {
        if (isIdentity(sp)) {
          ws.toast("还没启用，导出跟原图一样");
          return;
        }
        ws.export({ format: fmt, quality, suffix: `sep-${sp.view === "all" ? "all" : sp.plate}` });
      });

      const onImage = () => syncInfo(lastSep ?? { total: 0, coverage: {} });

      const offLoad = ws.on("load", onImage);
      const offSelect = ws.on("select", onImage);
      const offHistory = ws.on("history", onImage);

      // 先画一次
      lastSep = paintSample(sample, source, normalize(sp)) ?? null;
      syncInfo(lastSep ?? { total: 0, coverage: {} });

      return {
        nodes: [
          group(
            "小样",
            sample,
            viewBox,
            hint(
              "四段颜色各管一块版：橙红（品红重、青轻）、深蓝（青重）、纯黑（黑版重）、灰阶（四块版的浓度都随亮度走）。看单版时，这块版上哪一片深，就是那个颜色要上多少墨。",
            ),
          ),
          group(
            "启用",
            field("启用", amount.input, amount.out),
            hint(
              "关着的时候小样显示的是原图，主画布也不动。拉到多少就是多少上墨 —— 它改的是「输出哪一块版」，不是「叠加多少」。",
            ),
          ),
          group(
            "看哪块版",
            plateBox,
            hint(
              "青品黄黑四块版是印刷机的四色。查版时把一块单独拎出来看：这块版上有没有不该有的脏点、整体是不是偏了。",
            ),
          ),
          group(
            "分色",
            field("黑版替换", gcr.input, gcr.out),
            hint(
              "GCR：用多少黑墨去换掉等量的青品黄。拉满是「全用黑」（暗部干净但发死），拉到 0 是「一点黑都不用」（只用三色叠，暗部发闷）。",
            ),
          ),
          group(
            "上墨",
            field("油墨上限", ink.input, ink.out),
            field("上墨浓度", density.input, density.out),
            hint(
              "四色叠起来纸吃不住（干燥慢、蹭脏、透印），商用胶印一般 300%–340%。超了会先压青品黄，黑版留住 —— 黑是结构。",
            ),
          ),
          group(
            "专色",
            spotBox,
            hint(
              "选一罐专色墨，多出一块专色版。版上的浓度是「这个像素离专色有多近」，用来判断那一片该不该上专色。",
            ),
          ),
          group(
            "网点",
            field("网点", dots.input, dots.out),
            field("网点间距", cell.input, cell.out),
            hint(
              "查版时用连续调（0）：看的是这块版要上多少墨。要看印出来什么样才加网点 —— 网点会把浓度变成看得见的点，面积跟浓度成正比。",
            ),
          ),
          group("显示", invertBox, hint("反相是给暗背景上查版用的：墨多的地方显示成亮。")),
          group("输出格式", formatBox, qualityField),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("导出的就是你现在看到的这一块版（或四版并排），不是合成回原图。"),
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

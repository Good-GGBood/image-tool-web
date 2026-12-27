// 可选颜色：九个颜色范围（红黄绿青蓝洋红 / 白中性黑），每个范围四条 CMYK 墨量滑杆。
// 参数存在 ws.selective 上，预览与导出都读它。

import { el } from "../../ui/dom.js";
import {
  RANGES,
  INKS,
  DEFAULT,
  MAX_SHIFT,
  isIdentity,
  normalize,
  isRangeTouched,
  touchedCount,
  hueWeights,
  toneWeights,
} from "../../core/selective.js";
import { field, group, seg, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const STRIP_W = 256;
const STRIP_H = 26;

/** 六个彩色范围的中心角，跟 core 里一致 */
const HUE_CENTER = [0, 60, 120, 180, 240, 300];

/** 三个灰阶范围对应的亮度带中心，只用来画带子 */
const TONE_CENTER = [0.82, 0.5, 0.16];

export function selectivePanel(ws) {
  return {
    title: "可选颜色",
    desc: "印刷厂校色的那一步：红色太闷就把「红」里的黄压下去，天空偏紫就减「蓝」里的洋红，脸的暗部发青就单独调「黑」的品红 —— 九个范围互不牵连。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      let sc = ws.selective;
      // 当前正在编辑哪一个范围（只影响面板显示，不进状态）
      let cur = "red";

      const info = el("div.stats");
      const strip = el("canvas.strip-pic");
      const rangeHost = el("div.pgroup");
      const inkHost = el("div");

      const fmt = (v) => (v === 0 ? "0" : v > 0 ? `+${v}` : `${v}`);
      const curArr = () => normalize(sc)[cur];

      // 带子画的是「这一组能管到哪些颜色」：彩色组按色相铺一圈，灰组按亮度铺一条。
      // 用的就是 core 里那两个权重函数，所以带子上亮起来的地方就是会被改的地方。
      function paintStrip() {
        strip.width = STRIP_W;
        strip.height = STRIP_H;
        strip.style.height = `${STRIP_H}px`;
        const ctx = strip.getContext("2d");
        const img = ctx.createImageData(STRIP_W, STRIP_H);
        const idx = RANGES.findIndex(([k]) => k === cur);
        const isTone = idx >= 6;
        const shift = curArr();
        const inkK = Math.max(...shift.map((v) => Math.abs(v))) / 100;

        for (let x = 0; x < STRIP_W; x += 1) {
          const t = x / (STRIP_W - 1);
          let w = 0;
          let base = [128, 128, 128];
          if (isTone) {
            // 灰组的横轴是亮度
            const luma = t;
            const tw = toneWeights(luma, 0);
            w = tw[idx - 6];
            const v = Math.round(luma * 255);
            base = [v, v, v];
          } else {
            // 彩色组的横轴是色相：铺一整圈饱和色
            const hue = t * 360;
            const hw = hueWeights(hue, 1);
            w = hw[idx];
            base = hueToRgb(hue);
          }
          // 权重越高，这一格越"被管到"：盖一层随权重加深的描边感
          const lit = 1 - w * 0.72;
          for (let y = 0; y < STRIP_H; y += 1) {
            const i = (y * STRIP_W + x) * 4;
            // 上半条是原色，下半条是"被管到的强度"条
            if (y < STRIP_H * 0.62) {
              img.data[i] = base[0] * lit + 20 * (1 - lit);
              img.data[i + 1] = base[1] * lit + 20 * (1 - lit);
              img.data[i + 2] = base[2] * lit + 20 * (1 - lit);
            } else {
              const g = Math.round(w * 255 * (0.35 + inkK * 0.65));
              img.data[i] = g;
              img.data[i + 1] = g;
              img.data[i + 2] = g;
            }
            img.data[i + 3] = 255;
          }
        }
        ctx.putImageData(img, 0, 0);
        // 彩色组标出六个范围的中心角
        if (!isTone) {
          ctx.strokeStyle = "rgba(255,255,255,.35)";
          ctx.lineWidth = 1;
          for (const c of HUE_CENTER) {
            const bx = Math.round((c / 360) * (STRIP_W - 1)) + 0.5;
            ctx.beginPath();
            ctx.moveTo(bx, 0);
            ctx.lineTo(bx, STRIP_H);
            ctx.stroke();
          }
        }
      }

      function hueToRgb(hue) {
        const h = ((hue % 360) + 360) % 360 / 60;
        const i = Math.floor(h);
        const f = h - i;
        const q = 1 - f;
        const tab = [
          [1, f, 0], [q, 1, 0], [0, 1, f],
          [0, q, 1], [f, 0, 1], [1, 0, q],
        ];
        const c = tab[i % 6];
        return [c[0] * 255, c[1] * 255, c[2] * 255];
      }

      /* ---------- 九个范围的 chip ---------- */

      const rangeChips = chips(
        RANGES.map(([k, label]) => [k, label]),
        cur,
        (key) => {
          cur = key;
          buildInkRows();
          paintStrip();
          syncRangeMarks();
          syncInfo();
        },
      );

      /** chip 上用一个小圆点标出"这一组改过" */
      function syncRangeMarks() {
        const o = normalize(sc);
        const btns = rangeHost.querySelectorAll(".chip");
        RANGES.forEach(([key], i) => {
          const btn = btns[i];
          if (!btn) return;
          btn.classList.toggle("is-dirty", isRangeTouched(o, key));
        });
      }

      /* ---------- 当前范围的四条墨量滑杆 ---------- */

      let inkSliders = [];

      function buildInkRows() {
        inkSliders = INKS.map(([inkKey, inkLabel], inkIndex) =>
          slider({
            min: -MAX_SHIFT, max: MAX_SHIFT, step: 1, value: curArr()[inkIndex], format: fmt,
            onInput: (v) => {
              const live = normalize(sc);
              live[cur][inkIndex] = v;
              // 只写回这一组，别的组的数值原样带过去
              sc[cur] = live[cur];
              paintStrip();
              syncRangeMarks();
              syncInfo();
              ws.render();
            },
          }),
        );
        inkHost.replaceChildren(
          ...INKS.map(([, inkLabel], i) => field(inkLabel, inkSliders[i].input, inkSliders[i].out)),
          hint("加墨照加：某版本来没墨也能加上去。减墨按现有量缩放 —— 本来就快空的那一版减不动多少，减到 0 就到底。"),
        );
      }

      function syncInkSliders() {
        const arr = curArr();
        inkSliders.forEach((s, i) => s.set(arr[i]));
      }

      /* ---------- 强度 ---------- */

      const amount = slider({
        min: 0, max: 100, step: 1, value: sc.amount,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          const live = normalize(sc);
          live.amount = v;
          sc.amount = live.amount;
          paintStrip();
          syncInfo();
          ws.render();
        },
      });

      /* ---------- 结果 ---------- */

      function syncInfo() {
        if (!ws.doc) {
          info.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const o = normalize(sc);
        const n = touchedCount(o);
        const idx = RANGES.findIndex(([k]) => k === cur);
        const label = RANGES[idx][1];
        const arr = o[cur];
        const parts = INKS.map(([, lb], i) => (arr[i] === 0 ? null : `${lb} ${fmt(arr[i])}`)).filter(Boolean);
        info.replaceChildren(
          statRow("状态", isIdentity(o) ? "没有（按原样）" : `已校 ${n} 个范围`),
          statRow("当前范围", label),
          statRow("这一组", parts.length ? parts.join(" · ") : "没动"),
          statRow("改过的范围", n === 0 ? "没有" : RANGES.filter(([k]) => isRangeTouched(o, k)).map(([, lb]) => lb).join("、")),
          statRow("输出尺寸", `${ws.preview.out.width} × ${ws.preview.out.height}`),
        );
      }

      /* ---------- 格式与导出 ---------- */

      const quality = slider({
        min: 60, max: 95, value: Math.round(opts.quality * 100), format: (v) => `${v}%`,
        onInput: (v) => { opts.quality = v / 100; },
      });
      const qualityField = field("质量", quality.input, quality.out);
      const fmtSeg = formatSeg(["jpeg", "png", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      const resetBtn = ghostBtn("全部还原", () => {
        sc = { ...normalize(DEFAULT), red: [0, 0, 0, 0] };
        Object.assign(sc, normalize(DEFAULT));
        amount.set(0);
        syncInkSliders();
        paintStrip();
        syncRangeMarks();
        syncInfo();
        ws.render();
      });

      const clearBtn = ghostBtn("清空这一组", () => {
        sc[cur] = [0, 0, 0, 0];
        syncInkSliders();
        paintStrip();
        syncRangeMarks();
        syncInfo();
        ws.render();
      });

      const exportBtn = primaryBtn("按校色导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(sc)) {
          ws.toast("九组都是 0，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        exportBtn.disabled = true;
        try {
          await ws.export({ ...opts, suffix: "selective" });
        } finally {
          exportBtn.disabled = false;
        }
      });

      // 撤销之后 ws.selective 会整体换对象，这里必须重新读
      const onImage = () => {
        sc = ws.selective;
        amount.set(normalize(sc).amount);
        syncInkSliders();
        paintStrip();
        syncRangeMarks();
        syncInfo();
      };
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", onImage);

      rangeHost.append(rangeChips);
      buildInkRows();
      paintStrip();
      syncRangeMarks();
      syncInfo();

      return {
        nodes: [
          group(
            "选一个范围",
            rangeHost,
            hint("点名字换一组。改过的范围上会有一个小圆点 —— 九个组是各自独立的一摞滑杆，改红不会碰到蓝。"),
          ),
          group("能管到哪些颜色", strip, hint("上面一条是这一组覆盖的颜色（彩色组横轴是色相，灰组横轴是亮度），越暗的地方管得越狠；下面一条是当前墨量的力度。")),
          group("这一组的墨量", inkHost),
          group(
            "强度",
            field("总强度", amount.input, amount.out),
            hint("拉到 0 时九组滑杆不管怎么摆都不生效 —— 面板上还留着，画面纹丝不动，方便来回对比。"),
          ),
          group("输出格式", fmtSeg, qualityField),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            clearBtn,
            resetBtn,
            hint("只动墨量不动亮度：青品黄三版调色彩，明暗由色阶与曲线负责。黑版例外，它调的就是明暗本身。"),
          ),
        ],
        dispose() { off1(); off2(); off3(); },
      };
    },
  };
}

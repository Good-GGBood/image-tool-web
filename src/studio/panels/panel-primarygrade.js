// 一级调色：暗、中、亮三个色轮 + 三个亮度推子 + 对比 + 饱和。
// 与色彩平衡的分别写在 core/primarygrade.js 的文件头：那三个轮子是三种不同的算子。

import { el } from "../../ui/dom.js";
import {
  DEFAULT,
  MAX_AMOUNT,
  MAX_Y,
  MIN_Y,
  WHEELS,
  buildLuts,
  isIdentity,
  normalize,
  primaryGrade,
} from "../../core/primarygrade.js";
import { field, group, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const W = 232;
const H = 160;
const RING = 46;
const WHEEL_PX = 108;

export function primarygradePanel(ws) {
  return {
    title: "一级调色",
    desc: "暗、中、亮各一个色轮：暗部是抬黑位、中间调是掰曲线、亮部是乘法。三个轮子干的是三件不同的事。",
    build() {
      // 不能 const：撤销会把 ws.primarygrade 整个换成快照里的新对象
      let pg = ws.primarygrade;
      const opts = { format: "jpeg", quality: 0.92 };
      const info = el("div.stats");
      const sample = el("canvas.strip-pic");

      // 小样：左边原图、右边调过，中缝一条白线。
      // 造景带三段：暗部一块（左中）、中间调一片（灰阶横带）、亮部一处高光。
      function paintSource() {
        const cv = el("canvas");
        cv.width = W;
        cv.height = H;
        const ctx = cv.getContext("2d");
        const img = ctx.createImageData(W, H);
        const d = img.data;
        for (let y = 0; y < H; y += 1) {
          for (let x = 0; x < W; x += 1) {
            const p = (y * W + x) * 4;
            // 背景：从深灰蓝到浅暖灰
            const t = y / H;
            let r = 34 + t * 150;
            let g = 38 + t * 146;
            let b = 48 + t * 138;
            // 暗部块：左下一片深色
            const rd = Math.hypot(x - W * 0.2, y - H * 0.66);
            if (rd < 34) {
              const k = Math.pow(1 - rd / 34, 1.2);
              r = r * (1 - k) + 18 * k;
              g = g * (1 - k) + 22 * k;
              b = b * (1 - k) + 30 * k;
            }
            // 中间调：一条灰阶横带
            if (y > H * 0.42 && y < H * 0.56) {
              const k = x / W;
              r = 60 + k * 120;
              g = 62 + k * 118;
              b = 66 + k * 114;
            }
            // 亮部：右上高光
            const rh = Math.hypot(x - W * 0.76, y - H * 0.24);
            if (rh < 30) {
              const k = Math.pow(1 - rh / 30, 1.5);
              r = r * (1 - k) + 250 * k;
              g = g * (1 - k) + 248 * k;
              b = b * (1 - k) + 242 * k;
            }
            d[p] = r;
            d[p + 1] = g;
            d[p + 2] = b;
            d[p + 3] = 255;
          }
        }
        ctx.putImageData(img, 0, 0);
        return cv;
      }

      const source = paintSource();

      function paintSample(canvas, o) {
        const half = Math.floor(W / 2);
        const ctx = canvas.getContext("2d");
        canvas.width = W;
        canvas.height = H;
        ctx.clearRect(0, 0, W, H);
        ctx.drawImage(source, 0, 0);
        const crop = ctx.getImageData(half, 0, W - half, H);
        primaryGrade(crop.data, W - half, H, o);
        ctx.putImageData(crop, half, 0);
        ctx.fillStyle = "rgba(248,250,252,.92)";
        ctx.fillRect(half - 1, 0, 2, H);
        ctx.font = "11px system-ui, sans-serif";
        ctx.fillStyle = "rgba(12,16,22,.62)";
        ctx.fillText("原图", 8, H - 8);
        ctx.fillStyle = "rgba(255,255,255,.92)";
        ctx.fillText("调过", half + 8, H - 8);
        ctx.fillStyle = "rgba(12,16,22,.28)";
        ctx.fillText("调过", half + 7, H - 9);
      }

      // ---- 色轮 ----
      // 环上 360 度就是色相，圆心到边缘就是饱和度。点一下就定 hue + sat。
      function wheel(key) {
        const spec = WHEELS.find((w) => w.key === key);
        const canvas = el("canvas.wheel-pic");
        canvas.width = WHEEL_PX;
        canvas.height = WHEEL_PX;
        let dragging = false;

        function hueSatAt(ev) {
          const rect = canvas.getBoundingClientRect();
          const cx = rect.width / 2;
          const cy = rect.height / 2;
          const dx = ev.clientX - rect.left - cx;
          const dy = ev.clientY - rect.top - cy;
          const rr = Math.hypot(dx, dy);
          const max = cx - 2;
          // 环是这样画的：顶上是 hue 90，顺时针每 5° 一段。atan2 在屏幕坐标里
          // 顶上是 −90°、右边是 0°，所以反算要加 180 —— 加 90 会整个差 90°，
          // 实测点右下角出来的是绿而不是蓝。
          let hue = Math.round((Math.atan2(dy, dx) * 180) / Math.PI + 180);
          hue = ((hue % 360) + 360) % 360;
          const sat = Math.round(Math.min(1, rr / max) * 100);
          return { hue, sat: Math.max(0, Math.min(100, sat)) };
        }

        function paint() {
          const ctx = canvas.getContext("2d");
          const c = WHEEL_PX / 2;
          const rad = c - 2;
          ctx.clearRect(0, 0, WHEEL_PX, WHEEL_PX);
          // 环：36 段色相
          for (let i = 0; i < 72; i += 1) {
            const a0 = (i / 72) * Math.PI * 2 - Math.PI / 2;
            const a1 = ((i + 1) / 72) * Math.PI * 2 - Math.PI / 2;
            ctx.beginPath();
            ctx.moveTo(c, c);
            ctx.arc(c, c, rad, a0, a1);
            ctx.closePath();
            const hue = (i / 72) * 360 + 90;
            ctx.fillStyle = `hsl(${hue % 360} 72% 55%)`;
            ctx.globalAlpha = 0.34;
            ctx.fill();
          }
          ctx.globalAlpha = 1;
          // 环线
          ctx.beginPath();
          ctx.arc(c, c, rad, 0, Math.PI * 2);
          ctx.strokeStyle = "rgba(148,163,184,.42)";
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(c, c, rad * 0.5, 0, Math.PI * 2);
          ctx.strokeStyle = "rgba(148,163,184,.22)";
          ctx.stroke();
          // 当前点
          const sat = pg[spec.sat] / 100;
          // 当前点的角度必须和上面画环时用的角度公式一致：(hue − 180)°。
          // 环是从 −90°（屏幕正上方、hue 90）顺时针铺的，(i/72)*360 + 90 反解就得到这个式子。
          const ang = ((pg[spec.hue] - 180) * Math.PI) / 180;
          const px = c + Math.cos(ang) * sat * rad;
          const py = c + Math.sin(ang) * sat * rad;
          ctx.beginPath();
          ctx.arc(px, py, 5.5, 0, Math.PI * 2);
          ctx.fillStyle = `hsl(${pg[spec.hue]} 70% 52%)`;
          ctx.fill();
          ctx.lineWidth = 1.6;
          ctx.strokeStyle = "rgba(248,250,252,.96)";
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(px, py, 7.8, 0, Math.PI * 2);
          ctx.strokeStyle = "rgba(12,16,22,.34)";
          ctx.lineWidth = 1;
          ctx.stroke();
          // 圆心：归零
          ctx.beginPath();
          ctx.arc(c, c, 2.2, 0, Math.PI * 2);
          ctx.fillStyle = "rgba(148,163,184,.6)";
          ctx.fill();
        }

        const setFrom = (ev) => {
          const { hue, sat } = hueSatAt(ev);
          pg[spec.hue] = hue;
          pg[spec.sat] = sat;
          apply();
          paint();
        };

        canvas.addEventListener("pointerdown", (ev) => {
          dragging = true;
          canvas.setPointerCapture?.(ev.pointerId);
          setFrom(ev);
        });
        canvas.addEventListener("pointermove", (ev) => {
          if (dragging) setFrom(ev);
        });
        const end = (ev) => {
          if (!dragging) return;
          dragging = false;
          canvas.releasePointerCapture?.(ev.pointerId);
        };
        canvas.addEventListener("pointerup", end);
        canvas.addEventListener("pointercancel", end);

        const y = slider({
          min: MIN_Y,
          max: MAX_Y,
          step: 1,
          value: Math.round(pg[spec.y]),
          format: (v) => (v === 0 ? "不动" : v > 0 ? `+${v}` : `${v}`),
          onInput: (v) => {
            pg[spec.y] = v;
            apply();
          },
        });

        const resetOne = ghostBtn("归零", () => {
          pg[spec.hue] = DEFAULT[spec.hue];
          pg[spec.sat] = 0;
          pg[spec.y] = 0;
          y.set(0);
          apply();
          paint();
        });

        return { canvas, y, resetOne, paint, spec };
      }

      const wheels = WHEELS.map((w) => wheel(w.key));

      const amount = slider({
        min: 0,
        max: MAX_AMOUNT,
        step: 1,
        value: Math.round(pg.amount),
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          pg.amount = v;
          apply();
        },
      });

      const contrast = slider({
        min: -100,
        max: 100,
        step: 1,
        value: Math.round(pg.contrast),
        format: (v) => (v === 0 ? "不拉" : v > 0 ? `+${v}` : `${v}`),
        onInput: (v) => {
          pg.contrast = v;
          apply();
        },
      });

      const saturation = slider({
        min: -100,
        max: 100,
        step: 1,
        value: Math.round(pg.saturation),
        format: (v) => (v === 0 ? "不动" : v > 0 ? `+${v}` : `${v}`),
        onInput: (v) => {
          pg.saturation = v;
          apply();
        },
      });

      const quality = slider({
        min: 60,
        max: 95,
        step: 1,
        value: Math.round(opts.quality * 100),
        format: (v) => `${v}%`,
        onInput: (v) => {
          opts.quality = v / 100;
        },
      });
      const qualityField = field("质量", quality.input, quality.out);
      const fmtSeg = formatSeg(["jpeg", "png", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      // 「这张图」三条：黑位、中间、白位在拉满时各被推多少级 —— 一眼看出三个轮子的力度不一样
      function reach() {
        const o = normalize(pg);
        const lut = buildLuts(o);
        return {
          black: lut.r[0],
          mid: lut.r[128],
          white: lut.r[255],
        };
      }

      function syncInfo() {
        if (!ws.doc) {
          info.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const o = normalize(pg);
        const rc = reach();
        info.replaceChildren(
          statRow("状态", isIdentity(o) ? "未改动" : `调 ${Math.round(o.amount)}%`),
          statRow("黑位", `红通道 0 → ${rc.black}`),
          statRow("中间调", `红通道 128 → ${rc.mid}`),
          statRow("白位", `红通道 255 → ${rc.white}`),
          statRow("三段重心", `${wheels.map((w) => `${w.spec.label}${Math.round(pg[w.spec.y])}`).join(" · ")}`),
          statRow("输出尺寸", `${ws.preview.out.width} × ${ws.preview.out.height}`),
        );
      }

      function apply() {
        ws.primarygrade = { ...pg };
        paintSample(sample, isIdentity(pg) ? { ...DEFAULT, amount: 100, gainY: 40 } : normalize(pg));
        syncInfo();
        ws.render();
      }

      function pull() {
        pg = ws.primarygrade;
        wheels.forEach((w) => {
          w.y.set(Math.round(pg[w.spec.y]));
          w.paint();
        });
        amount.set(Math.round(pg.amount));
        contrast.set(Math.round(pg.contrast));
        saturation.set(Math.round(pg.saturation));
        paintSample(sample, isIdentity(pg) ? { ...DEFAULT, amount: 100, gainY: 40 } : normalize(pg));
        syncInfo();
      }

      const resetBtn = ghostBtn("全部还原", () => {
        pg = { ...normalize(DEFAULT) };
        pull();
        ws.render();
      });

      const exportBtn = primaryBtn("按一级调色导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(pg)) {
          ws.toast("三个轮子都在中心、亮度也没推，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        exportBtn.disabled = true;
        try {
          await ws.export({ ...opts, suffix: "primarygrade" });
        } finally {
          exportBtn.disabled = false;
        }
      });

      const onImage = () => pull();
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", pull);
      pull();

      const wheelGroups = wheels.map((w) =>
        group(
          `${w.spec.label}轮`,
          w.canvas,
          field("亮度", w.y.input, w.y.out),
          w.resetOne,
          hint(w.spec.hint),
        ),
      );

      return {
        nodes: [
          group("小样", sample, hint("左边原图、右边调过。三个轮子分别管底、中、顶三段，所以三段的变化互不重叠。")),
          ...wheelGroups,
          group("强度", field("调多少", amount.input, amount.out), hint("整体强度。0 时下面这些一个都不生效，方便对比。")),
          group(
            "另外两把",
            field("对比", contrast.input, contrast.out),
            field("饱和", saturation.input, saturation.out),
            hint("对比是绕中灰拉伸（逐通道），饱和是按亮度做等比外扩。两者都在三个轮子之后算。"),
          ),
          group("输出格式", fmtSeg, qualityField),
          group("尺寸", info),
          group("带走", exportBtn, resetBtn, hint("它排在交叉冲洗之后、查色表之前：先把三段的中性定好，再叠风格化的偏色。")),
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
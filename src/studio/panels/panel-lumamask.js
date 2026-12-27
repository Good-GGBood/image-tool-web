import { DEFAULT, MIN_WIDTH, PRESETS, bandOf, isIdentity, luminosityMask, normalize, presetOf, weightAt } from "../../core/lumamask.js";
import { encodeCanvas } from "../../core/encode.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, hint, statRow } from "../controls.js";
import { currentCanvas, download } from "../workspace.js";

const PREVIEW_EDGE = 1400;
const EXT = { png: "png", jpeg: "jpg", webp: "webp" };
const W = 260;
const H = 176;
const STRIP_H = 26;

const signed = (v) => (v === 0 ? "0" : `${v > 0 ? "+" : ""}${v}`);

/**
 * 明度蒙版：按「这块有多亮」选，只改这一档。和径向滤镜互补 ——
 * 那个按画在哪选，这个按亮度选，所以不需要在画布上拖，小样里给一条
 * 「亮度轴 + 选区」的示意图更能说明白在改什么。
 */
export function lumamaskPanel(ws) {
  return {
    title: "明度蒙版",
    desc: "按亮度选区：只有落在这一档亮度里的像素会被改，压天空、提中间调、抬暗部都是一个道理。",

    build() {
      // 撤销会把 ws.lumamask 整个换掉，缓存成常量就一直在改旧对象
      let lm = ws.lumamask;
      const opts = { format: "jpeg", quality: 0.92 };

      const sample = el("canvas.sample-pic");
      sample.width = W;
      sample.height = H;
      const strip = el("canvas.sample-pic");
      strip.width = W;
      strip.height = STRIP_H;

      const stats = el("div.stats");

      const amount = slider({
        min: 0,
        max: 100,
        step: 1,
        value: lm.amount,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          lm.amount = v;
          markCustom();
        },
      });

      const center = slider({
        min: 0,
        max: 100,
        step: 1,
        value: lm.center,
        format: (v) => `亮度 ${v}%`,
        onInput: (v) => {
          lm.center = v;
          markCustom();
        },
      });

      const width = slider({
        min: MIN_WIDTH,
        max: 100,
        step: 1,
        value: lm.width,
        format: (v) => `宽 ${v}%`,
        onInput: (v) => {
          lm.width = v;
          markCustom();
        },
      });

      const feather = slider({
        min: 0,
        max: 100,
        step: 1,
        value: lm.feather,
        format: (v) => (v === 0 ? "硬边" : v >= 85 ? `很软 ${v}` : `${v}`),
        onInput: (v) => {
          lm.feather = v;
          markCustom();
        },
      });

      const sideBox = chips(
        [
          [0, "改选中的"],
          [1, "改别的"],
        ],
        lm.invert,
        (v) => {
          lm.invert = v;
          markCustom();
        },
      );

      const exposure = slider({
        min: -100,
        max: 100,
        step: 1,
        value: lm.exposure,
        format: (v) => (v === 0 ? "不改" : `曝光 ${signed(v)}`),
        onInput: (v) => {
          lm.exposure = v;
          markCustom();
        },
      });

      const contrast = slider({
        min: -100,
        max: 100,
        step: 1,
        value: lm.contrast,
        format: (v) => (v === 0 ? "不改" : `对比 ${signed(v)}`),
        onInput: (v) => {
          lm.contrast = v;
          markCustom();
        },
      });

      const saturation = slider({
        min: -100,
        max: 100,
        step: 1,
        value: lm.saturation,
        format: (v) => (v === 0 ? "不改" : `饱和 ${signed(v)}`),
        onInput: (v) => {
          lm.saturation = v;
          markCustom();
        },
      });

      const warmth = slider({
        min: -100,
        max: 100,
        step: 1,
        value: lm.warmth,
        format: (v) => (v === 0 ? "不改" : v > 0 ? `暖 ${v}` : `冷 ${-v}`),
        onInput: (v) => {
          lm.warmth = v;
          markCustom();
        },
      });

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        matchPreset(),
        (key) => {
          Object.assign(lm, presetOf(key));
          syncSliders();
          presetBox.set(key);
          syncInfo();
          ws.render();
        },
      );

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

      const formatBox = formatSeg(["jpeg", "png", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      function matchPreset() {
        const hit = PRESETS.find(
          (p) =>
            Math.abs(p.center - lm.center) < 0.5 &&
            Math.abs(p.width - lm.width) < 0.5 &&
            Math.abs(p.feather - lm.feather) < 0.5 &&
            Math.abs(p.invert - lm.invert) < 0.5 &&
            Math.abs(p.exposure - lm.exposure) < 0.5 &&
            Math.abs(p.contrast - lm.contrast) < 0.5 &&
            Math.abs(p.saturation - lm.saturation) < 0.5 &&
            Math.abs(p.warmth - lm.warmth) < 0.5,
        );
        return hit ? hit.key : null;
      }

      function syncSliders() {
        amount.set(lm.amount);
        center.set(lm.center);
        width.set(lm.width);
        feather.set(lm.feather);
        sideBox.set(lm.invert);
        exposure.set(lm.exposure);
        contrast.set(lm.contrast);
        saturation.set(lm.saturation);
        warmth.set(lm.warmth);
      }

      function markCustom() {
        presetBox.set(matchPreset());
        syncInfo();
        paintSample();
        paintStrip();
        ws.render();
      }

      // 小样：一张「上天空下地面、中间一块中灰主体」的图，左半原样、右半只按选区改
      function paintSource() {
        const c = el("canvas");
        c.width = W;
        c.height = H;
        const ctx = c.getContext("2d");
        const sky = ctx.createLinearGradient(0, 0, 0, H * 0.52);
        sky.addColorStop(0, "rgb(96,146,206)");
        sky.addColorStop(1, "rgb(206,222,236)");
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, W, H * 0.52);
        const land = ctx.createLinearGradient(0, H * 0.52, 0, H);
        land.addColorStop(0, "rgb(72,82,64)");
        land.addColorStop(1, "rgb(30,34,30)");
        ctx.fillStyle = land;
        ctx.fillRect(0, H * 0.52, W, H * 0.48);
        // 中灰主体：正好落在默认的中间调选区上
        ctx.fillStyle = "rgb(146,132,118)";
        ctx.beginPath();
        ctx.ellipse(W * 0.42, H * 0.62, 34, 26, 0, 0, Math.PI * 2);
        ctx.fill();
        // 一块高光，方便看「压天空」时它有没有被误伤
        ctx.fillStyle = "rgb(250,250,252)";
        ctx.beginPath();
        ctx.arc(W * 0.8, H * 0.18, 13, 0, Math.PI * 2);
        ctx.fill();
        return c;
      }

      let source = paintSource();

      function paintSample() {
        const ctx = sample.getContext("2d");
        ctx.clearRect(0, 0, W, H);
        const half = Math.floor(W / 2);
        ctx.drawImage(source, 0, 0, half, H, 0, 0, half, H);

        const right = el("canvas");
        right.width = half;
        right.height = H;
        const rctx = right.getContext("2d");
        rctx.drawImage(source, half, 0, half, H, 0, 0, half, H);
        const img = rctx.getImageData(0, 0, half, H);
        // 小样的右边永远看得见东西：四个调整一个都没动时给演示值，强度太小时补到 70%。
        // 否则刚打开面板时右半和左半一模一样，这张对照图等于没画。
        const o = normalize(lm);
        const bare = o.exposure === 0 && o.contrast === 0 && o.saturation === 0 && o.warmth === 0;
        luminosityMask(img.data, half, H, {
          ...o,
          amount: Math.max(70, lm.amount),
          ...(bare ? { exposure: 45 } : {}),
        });
        rctx.putImageData(img, 0, 0);
        ctx.drawImage(right, half, 0);
        ctx.fillStyle = "rgba(246,248,252,.85)";
        ctx.fillRect(half - 1, 0, 2, H);
        ctx.font = "12px system-ui, sans-serif";
        ctx.fillStyle = "rgba(0,0,0,.5)";
        ctx.fillText("原图", 8, H - 8);
        ctx.fillText("只改选区", half + 8, H - 8);
      }

      // 亮度轴 + 选区示意：横轴 0–255，竖轴是权重。没有这张图，「宽度 30%」根本看不出宽窄
      function paintStrip() {
        const ctx = strip.getContext("2d");
        ctx.clearRect(0, 0, W, STRIP_H);
        const g = ctx.createLinearGradient(0, 0, W, 0);
        for (let i = 0; i <= 10; i += 1) {
          const v = Math.round((i / 10) * 255);
          g.addColorStop(i / 10, `rgb(${v},${v},${v})`);
        }
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, STRIP_H * 0.42);

        const o = normalize(lm);
        const { center, half, soft } = bandOf(o);
        ctx.beginPath();
        ctx.moveTo(0, STRIP_H);
        for (let x = 0; x < W; x += 1) {
          const luma = (x / (W - 1)) * 255;
          const w = weightAt(luma, o);
          ctx.lineTo(x, STRIP_H - 3 - w * (STRIP_H * 0.54));
        }
        ctx.lineTo(W, STRIP_H);
        ctx.closePath();
        ctx.fillStyle = o.invert ? "rgba(120,190,255,.42)" : "rgba(255,196,92,.46)";
        ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,.72)";
        ctx.lineWidth = 1.2;
        ctx.stroke();

        // 区间边界两根竖线，让「宽度」有刻度可读
        ctx.strokeStyle = "rgba(255,255,255,.5)";
        ctx.setLineDash([3, 3]);
        for (const edge of [center - half, center + half]) {
          const x = (edge / 255) * (W - 1);
          if (x < 0 || x > W - 1) continue;
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, STRIP_H);
          ctx.stroke();
        }
        ctx.setLineDash([]);
        // 羽化外沿
        if (soft > 0.5) {
          ctx.strokeStyle = "rgba(255,255,255,.24)";
          for (const edge of [center - half - soft, center + half + soft]) {
            const x = (edge / 255) * (W - 1);
            if (x < 0 || x > W - 1) continue;
            ctx.beginPath();
            ctx.moveTo(x, 0);
            ctx.lineTo(x, STRIP_H);
            ctx.stroke();
          }
        }
      }

      function syncInfo() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const out = ws.preview?.out ?? { width: 0, height: 0 };
        const o = normalize(lm);
        const { center, half } = bandOf(o);
        const lo = Math.max(0, Math.round(center - half));
        const hi = Math.min(255, Math.round(center + half));
        const span = hi - lo;
        stats.replaceChildren(
          statRow("强度", o.amount < 1 ? "没开" : `${Math.round(o.amount)}%`),
          statRow("选的亮度", `${lo} – ${hi}（共 ${span} 级）`),
          statRow("作用范围", o.invert === 1 ? "改这档以外" : "只改这档"),
          statRow("羽化", o.feather === 0 ? "硬边" : `约 ${Math.round((o.feather / 100) * 64)} 级过渡`),
          statRow("改什么", describe(o)),
          statRow("输出尺寸", `${out.width} × ${out.height}`),
        );
      }

      function describe(o) {
        const parts = [];
        if (o.exposure !== 0) parts.push(`曝光${signed(o.exposure)}`);
        if (o.contrast !== 0) parts.push(`对比${signed(o.contrast)}`);
        if (o.saturation !== 0) parts.push(`饱和${signed(o.saturation)}`);
        if (o.warmth !== 0) parts.push(o.warmth > 0 ? `暖${o.warmth}` : `冷${-o.warmth}`);
        return parts.length ? parts.join(" · ") : "还没选要改什么";
      }

      const saveBtn = primaryBtn("按明度蒙版导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(lm)) {
          ws.toast("强度是 0，或者四个调整都没动，导出跟原图一样", { type: "error", ttl: 4000 });
          return;
        }
        saveBtn.disabled = true;
        ws.status.show("正在渲染…");
        try {
          const src = currentCanvas(ws);
          const blob = await encodeCanvas(src, { format: opts.format, quality: opts.quality });
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          download(blob, `${base}-lumamask.${EXT[opts.format] || "jpg"}`);
          ws.status.done(`已导出 ${src.width} × ${src.height} · ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.toast(`导出失败：${err.message}`, { type: "error" });
          ws.status.error("导出失败");
        } finally {
          saveBtn.disabled = false;
        }
      });

      const resetBtn = ghostBtn("全清", () => {
        Object.assign(lm, DEFAULT);
        syncSliders();
        markCustom();
      });

      function refresh() {
        syncSliders();
        presetBox.set(matchPreset());
        syncInfo();
        paintSample();
        paintStrip();
        ws.render();
      }

      const onImage = () => {
        source = paintSource();
        refresh();
      };
      const onHistory = () => {
        lm = ws.lumamask;
        refresh();
      };
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", onHistory);
      refresh();

      return {
        nodes: [
          group("选哪一档", presetBox, field("强度", amount.input, amount.out), field("亮度中心", center.input, center.out), field("宽度", width.input, width.out)),
          group(
            "边缘",
            field("羽化", feather.input, feather.out),
            sideBox,
            hint("羽化是按亮度级算的：满羽化约 64 级过渡。硬边会在天空和云之间切出一条硬缝。"),
          ),
          group("选中的地方改什么", field("曝光", exposure.input, exposure.out), field("对比", contrast.input, contrast.out), field("饱和", saturation.input, saturation.out), field("冷暖", warmth.input, warmth.out)),
          group("亮度轴", strip, hint("上面那条灰阶是 0–255 的亮度，下面的波形是权重 —— 波峰所在的那一段才会被改。")),
          group("小样", sample),
          group("输出", formatBox, qualityField),
          group("结果", stats),
          group("带走", saveBtn, resetBtn, hint("压天空就把中心推到 80% 附近、宽度收窄；提暗部把中心拉到 15% 左右。")),
        ],
        dispose() {
          off1();
          off2();
          off3();
          ws.render();
        },
      };
    },
  };
}

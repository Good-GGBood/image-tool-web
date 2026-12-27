// 镜头脏污：镜片上的油膜、指纹、水渍。
// 脏东西本身是画面上固定的一片形状，只在亮处显形，还把光散到自己周围。

import { el } from "../../ui/dom.js";
import { DEFAULT, MAX_SIZE, MIN_SIZE, MAX_SPREAD, MIN_SPREAD, PRESETS, normalize, isIdentity, presetOf, lensDirt } from "../../core/lensdirt.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const FORMATS = ["jpeg", "png", "webp"];
const SAMPLE = 224;
const SAMPLE_H = 96;

/** 小样：暗底 + 几道斜纹 + 两个亮斑。脏污只吃亮处，所以亮斑旁边最能看出效果。 */
function paintSample(canvas, o) {
  const ctx = canvas.getContext("2d");
  const img = ctx.createImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  for (let y = 0; y < SAMPLE_H; y++) {
    const t = y / (SAMPLE_H - 1);
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      const line = Math.abs(((x * 1.6 + y * 0.8) % 30) - 15) < 1.6 ? 26 : 0;
      let v = 30 + t * 40 - line;
      // 两个亮斑：左上一个过曝窗，右下一个路灯
      const d1 = Math.hypot(x - 62, y - 26);
      const d2 = Math.hypot(x - 166, y - 62);
      if (d1 < 26) v = Math.max(v, 236 - d1 * 1.2);
      if (d2 < 16) v = Math.max(v, 214 - d2 * 2.4);
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
      d[i + 3] = 255;
    }
  }
  lensDirt(d, SAMPLE, SAMPLE_H, o);
  ctx.putImageData(img, 0, 0);
}

export function lensDirtPanel(ws) {
  return {
    title: "镜头脏污",
    desc: "镜片上的油膜、指纹、干水渍：脏点只在亮处显形，并把那块光散到自己周围。逆光、夜景路灯最容易出。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      let ld = ws.lensdirt;
      const info = el("div.stats");
      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const amount = slider({
        min: 0, max: 100, step: 2, value: ld.amount, format: (v) => (v === 0 ? "干净" : `脏 ${v}%`),
        onInput: (v) => { ld.amount = v; apply(); },
      });
      const density = slider({
        min: 0, max: 100, step: 2, value: ld.density, format: (v) => `铺开 ${v}%`,
        onInput: (v) => { ld.density = v; apply(); },
      });
      const size = slider({
        min: MIN_SIZE, max: MAX_SIZE, step: 2, value: ld.size, format: (v) => (v < 30 ? `${v}（细点）` : v > 75 ? `${v}（大块）` : `${v}`),
        onInput: (v) => { ld.size = v; apply(); },
      });
      const spread = slider({
        min: MIN_SPREAD, max: MAX_SPREAD, step: 2, value: ld.spread, format: (v) => `${v}`,
        onInput: (v) => { ld.spread = v; apply(); },
      });
      const glow = slider({
        min: 0, max: 100, step: 5, value: ld.glow, format: (v) => (v === 0 ? "不散光" : `散光 ${v}%`),
        onInput: (v) => { ld.glow = v; apply(); },
      });
      const seed = slider({
        min: 0, max: 99, step: 1, value: ld.seed, format: (v) => `第 ${v + 1} 张`,
        onInput: (v) => { ld.seed = v; apply(); },
      });

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        "none",
        (key) => {
          Object.assign(ld, presetOf(key));
          apply();
        },
      );

      const quality = slider({
        min: 30, max: 95, value: Math.round(opts.quality * 100), format: (v) => `${v}%`,
        onInput: (v) => { opts.quality = v / 100; },
      });
      const qualityField = field("质量", quality.input, quality.out);
      const fmtSeg = formatSeg(FORMATS, opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      function syncSliders() {
        const o = normalize(ld);
        amount.set(o.amount);
        density.set(o.density);
        size.set(o.size);
        spread.set(o.spread);
        glow.set(o.glow);
        seed.set(o.seed % 100);
      }

      function syncPresets() {
        const o = normalize(ld);
        const hit = PRESETS.find(
          (p) =>
            p.amount === o.amount &&
            p.density === o.density &&
            p.size === o.size &&
            p.spread === o.spread &&
            p.glow === o.glow &&
            p.seed === o.seed,
        );
        presetBox.set(hit ? hit.key : "");
      }

      function syncInfo() {
        if (!ws.doc) {
          info.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const o = normalize(ld);
        const { width, height } = ws.preview.out;
        info.replaceChildren(
          statRow("状态", isIdentity(o) ? "未改动" : `脏 ${o.amount}%`),
          statRow("脏点大小", isIdentity(o) ? "—" : o.size < 30 ? "细点为主" : o.size > 75 ? "大块油膜" : "中等斑块"),
          statRow("显形范围", isIdentity(o) ? "—" : `亮度高的 ${Math.round((1 - 0.4) * 100)}% 往上逐渐显形`),
          statRow("散光半径", isIdentity(o) ? "—" : `短边的 ${o.spread}%`),
          statRow("输出尺寸", `${width} × ${height}`),
        );
      }

      function repaint() {
        paintSample(sample, normalize(ld));
      }

      function apply() {
        syncSliders();
        repaint();
        ws.render();
        syncPresets();
        syncInfo();
      }

      const exportBtn = primaryBtn("带脏污导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(ld)) {
          ws.toast("脏污是 0，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        exportBtn.disabled = true;
        try {
          await ws.export({ ...opts, suffix: "lensdirt" });
        } finally {
          exportBtn.disabled = false;
        }
      });

      const resetBtn = ghostBtn("擦干净", () => {
        Object.assign(ld, { ...DEFAULT });
        apply();
      });

      const onImage = () => {
        ld = ws.lensdirt;
        syncSliders();
        syncPresets();
        repaint();
        syncInfo();
      };
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", onImage);
      onImage();

      return {
        nodes: [
          group("小样", sample, hint("两块亮斑旁边最有看头：脏点就在那儿显出来，暗处基本不动。")),
          group("预设", presetBox),
          group(
            "脏多少",
            field("强度", amount.input, amount.out),
            field("铺开", density.input, density.out),
            hint("强度是脏点的可见度，铺开是脏东西占多大面积。强度 0 就是干净镜片，一点不动。"),
          ),
          group(
            "脏成什么样",
            field("大小", size.input, size.out),
            field("散光", glow.input, glow.out),
            hint("小是细密水渍与指纹，大是整片油膜。散光是脏点把光糊到自己周围的那圈，逆光时最明显。"),
          ),
          group(
            "散多远",
            field("半径", spread.input, spread.out),
            hint("散光摊开的半径，按短边算。半径大而散光弱，看着就是一层薄雾。"),
          ),
          group("变化", field("形状", seed.input, seed.out), hint("换一张换一组斑块，同一个参数不会出两次一样的脏法。")),
          group("输出格式", fmtSeg, qualityField),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("脏污是按画幅铺满的，没有镜头中心到边角的渐变：要那种效果配暗角或径向滤镜。"),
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

// 交叉冲洗：正片当负片冲（或反过来），三个通道各走一条形状不同的曲线。
// 参数存在 ws.crossprocess 上，预览与导出都读它。

import { el } from "../../ui/dom.js";
import {
  DEFAULT,
  MAX_CAST,
  MAX_CONTRAST,
  MAX_FADE,
  STYLES,
  buildLuts,
  crossProcess,
  isIdentity,
  normalize,
} from "../../core/crossprocess.js";
import { field, group, seg, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const W = 240;
const H = 168;

export function crossprocessPanel(ws) {
  return {
    title: "交叉冲洗",
    desc: "把正片当负片冲（或反过来）：暗部偏青、亮部偏黄，红蓝两条曲线在中间调交叉。出来的偏色不是「调」出来的。",
    build() {
      // 不能 const：撤销会把 ws.crossprocess 整个换成快照里的新对象
      let cx = ws.crossprocess;
      const opts = { format: "jpeg", quality: 0.92 };
      const info = el("div.stats");
      const sample = el("canvas.strip-pic");

      // 小样：左边原图、右边冲过，中缝一条白线。
      // 造景刻意带上「暗部、亮部、肤色、天空」四块 —— 交叉冲洗的四条特征各占一处。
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
            // 天空：从深蓝渐变到浅青
            const t = y / H;
            let r = 60 + t * 90;
            let g = 92 + t * 78;
            let b = 132 + t * 40;
            // 地面：从暗褐到中灰
            if (y > H * 0.62) {
              const k = (y - H * 0.62) / (H * 0.38);
              r = 54 + k * 34;
              g = 46 + k * 30;
              b = 40 + k * 26;
            }
            // 主体：暖色圆（模拟人脸／暖光）
            const cx1 = W * 0.32;
            const cy1 = H * 0.48;
            const rr = Math.hypot(x - cx1, y - cy1);
            if (rr < 30) {
              const k = 1 - rr / 30;
              r = r * (1 - k) + 228 * k;
              g = g * (1 - k) + 176 * k;
              b = b * (1 - k) + 138 * k;
            }
            // 高光：左上角一盏灯
            const rh = Math.hypot(x - W * 0.78, y - H * 0.22);
            if (rh < 26) {
              const k = Math.pow(1 - rh / 26, 1.6);
              r = r * (1 - k) + 255 * k;
              g = g * (1 - k) + 250 * k;
              b = b * (1 - k) + 236 * k;
            }
            // 暗部：右下角一片阴影
            const rs = Math.hypot(x - W * 0.9, y - H * 0.9);
            if (rs < 48) {
              const k = Math.pow(1 - rs / 48, 1.3) * 0.72;
              r *= 1 - k;
              g *= 1 - k;
              b *= 1 - k;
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
        // 右半：拿同一块源像素跑一遍核心
        const crop = ctx.getImageData(half, 0, W - half, H);
        crossProcess(crop.data, W - half, H, o);
        ctx.putImageData(crop, half, 0);
        // 中缝
        ctx.fillStyle = "rgba(248,250,252,.92)";
        ctx.fillRect(half - 1, 0, 2, H);
        ctx.font = "11px system-ui, sans-serif";
        ctx.fillStyle = "rgba(12,16,22,.62)";
        ctx.fillText("原图", 8, H - 8);
        ctx.fillStyle = "rgba(255,255,255,.92)";
        ctx.fillText("冲过", half + 8, H - 8);
        ctx.fillStyle = "rgba(12,16,22,.28)";
        ctx.fillText("冲过", half + 7, H - 9);
      }

      // 冲出来的四条特征里最直观的一条：暗部与亮部各偏哪个方向
      function shiftOf(o) {
        const { r, b } = buildLuts(o);
        const dark = 32;
        const light = 224;
        return { dark: b[dark] - r[dark], light: r[light] - b[light] };
      }

      const styleBox = seg(STYLES.map((s) => [s.key, s.label]), cx.style, (key) => {
        cx.style = key;
        apply();
      });

      const contrast = slider({
        min: 0,
        max: MAX_CONTRAST,
        step: 1,
        value: Math.round(cx.contrast),
        format: (v) => (v === 0 ? "不拉" : v >= 90 ? `${v}% 硬肩` : `${v}%`),
        onInput: (v) => {
          cx.contrast = v;
          apply();
        },
      });

      const cast = slider({
        min: 0,
        max: MAX_CAST,
        step: 1,
        value: Math.round(cx.cast),
        format: (v) => (v === 0 ? "不偏色" : `${v}%`),
        onInput: (v) => {
          cx.cast = v;
          apply();
        },
      });

      const fade = slider({
        min: 0,
        max: MAX_FADE,
        step: 1,
        value: Math.round(cx.fade),
        format: (v) => (v === 0 ? "不抬" : `黑位抬 ${Math.round(v * 0.46)} 级`),
        onInput: (v) => {
          cx.fade = v;
          apply();
        },
      });

      const amount = slider({
        min: 0,
        max: 100,
        step: 1,
        value: Math.round(cx.amount),
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          cx.amount = v;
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

      function syncInfo() {
        if (!ws.doc) {
          info.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const o = normalize(cx);
        const sh = shiftOf(o);
        const style = STYLES.find((s) => s.key === o.style)?.label ?? "正片负冲";
        info.replaceChildren(
          statRow("状态", isIdentity(o) ? "未改动" : `冲 ${Math.round(o.amount)}%`),
          statRow("冲法", style),
          statRow(
            "暗部",
            Math.abs(sh.dark) < 2 ? "不偏" : sh.dark > 0 ? `偏青（蓝多 ${Math.round(sh.dark)} 级）` : `偏暖（红多 ${Math.round(-sh.dark)} 级）`,
          ),
          statRow(
            "亮部",
            Math.abs(sh.light) < 2 ? "不偏" : sh.light > 0 ? `偏黄（红多 ${Math.round(sh.light)} 级）` : `偏冷（蓝多 ${Math.round(-sh.light)} 级）`,
          ),
          statRow("黑位", o.fade < 0.5 ? "纯黑" : `抬到 ${Math.round(o.fade * 0.46)} 级`),
          statRow("输出尺寸", `${ws.preview.out.width} × ${ws.preview.out.height}`),
        );
      }

      function apply() {
        ws.crossprocess = { ...cx };
        paintSample(sample, isIdentity(cx) ? { ...DEFAULT, amount: 100 } : normalize(cx));
        syncInfo();
        ws.render();
      }

      function pull() {
        cx = ws.crossprocess;
        contrast.set(Math.round(cx.contrast));
        cast.set(Math.round(cx.cast));
        fade.set(Math.round(cx.fade));
        amount.set(Math.round(cx.amount));
        styleBox.set(cx.style);
        paintSample(sample, isIdentity(cx) ? { ...DEFAULT, amount: 100 } : normalize(cx));
        syncInfo();
      }

      const resetBtn = ghostBtn("还原", () => {
        cx = { ...normalize(DEFAULT) };
        pull();
        ws.render();
      });

      const exportBtn = primaryBtn("按交叉冲洗导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(cx)) {
          ws.toast("强度是 0，一个通道都没动，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        exportBtn.disabled = true;
        try {
          await ws.export({ ...opts, suffix: "crossprocess" });
        } finally {
          exportBtn.disabled = false;
        }
      });

      const onImage = () => pull();
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", pull);
      pull();

      return {
        nodes: [
          group(
            "小样",
            sample,
            hint("左边原图、右边冲过。暗部往青里走、亮部往黄里走 —— 两边方向相反，这才叫交叉冲洗。"),
          ),
          group("冲法", styleBox, hint("正片负冲最常用：对比拉满、暗部偏青、亮部偏黄。负片正冲是反着来，出来更平、整体偏品红。")),
          group("强度", field("冲多少", amount.input, amount.out)),
          group(
            "对比",
            field("拉多狠", contrast.input, contrast.out),
            hint("拉到 90% 以上肩部变硬，高光会削平一段 —— 那是交叉冲洗最好看的地方。"),
          ),
          group("偏色", field("偏多少", cast.input, cast.out), hint("红蓝两条曲线的偏移量。0 时三个通道重合，只剩对比。")),
          group("黑位", field("抬多少", fade.input, fade.out), hint("抬黑位模拟染料铺不匀，暗部不再是纯黑。它同时会把最亮处压下来一点。")),
          group("输出格式", fmtSeg, qualityField),
          group("尺寸", info),
          group("带走", exportBtn, resetBtn, hint("它排在色彩平衡之后、查色表之前：先把三段的中性校正好，再故意掰歪。")),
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

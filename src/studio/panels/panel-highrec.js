import { DEFAULT, MAX_CLIP, MIN_CLIP, MIN_RADIUS, MAX_RADIUS, highlightRecovery, isIdentity, normalize, radiusOf } from "../../core/highrec.js";
import { encodeCanvas } from "../../core/encode.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { field, group, slider, formatSeg, primaryBtn, ghostBtn, hint, statRow } from "../controls.js";
import { currentCanvas, download } from "../workspace.js";

const EXT = { png: "png", jpeg: "jpg", webp: "webp" };
const W = 260;
const H = 168;

/**
 * 高光溢出恢复：按「旁边还活着的颜色」把撞到 255 的那一片涂回一点色相。
 * 和色调映射互补 —— 那个按光量压整幅，撞顶的照样撞顶；这个只认「已经撞了」的位置。
 */
export function highrecPanel(ws) {
  return {
    title: "高光溢出恢复",
    desc: "三个通道都撞到 255 的地方已经没有色相了：照着旁边还能读出颜色的地方，把这一片按比例缩回门限，纯白变暖白。",

    build() {
      // 撤销会把 ws.highrec 整个换掉，缓存成常量就一直在改旧对象
      let hr = ws.highrec;
      const opts = { format: "jpeg", quality: 0.92 };

      const sample = el("canvas.sample-pic");
      sample.width = W;
      sample.height = H;
      const stats = el("div.stats");

      const amount = slider({
        min: 0,
        max: 100,
        step: 1,
        value: hr.amount,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          hr.amount = v;
          syncInfo();
          paintSample();
          ws.render();
        },
      });

      const clipAt = slider({
        min: MIN_CLIP,
        max: MAX_CLIP,
        step: 1,
        value: hr.clipAt,
        format: (v) => (v >= 254 ? "251 以上都算撞顶" : `${v} 以上算撞顶`),
        onInput: (v) => {
          hr.clipAt = v;
          syncInfo();
          paintSample();
          ws.render();
        },
      });

      const radius = slider({
        min: MIN_RADIUS,
        max: MAX_RADIUS,
        step: 1,
        value: hr.radius,
        format: (v) => (v <= 1 ? "只看紧邻" : `跨约 ${v}%`),
        onInput: (v) => {
          hr.radius = v;
          syncInfo();
          paintSample();
          ws.render();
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

      const formatBox = formatSeg(["jpeg", "png", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      function syncSliders() {
        amount.set(hr.amount);
        clipAt.set(hr.clipAt);
        radius.set(hr.radius);
      }

      // 小样：一整个「过曝的窗 + 暖色的墙」。窗中心离任何边界都远，是这个效果的验收点 ——
      // 只补边缘一圈的做法到了中心就是一块白洞，这张图一眼能看出来。
      function paintSource() {
        const c = el("canvas");
        c.width = W;
        c.height = H;
        const ctx = c.getContext("2d");
        const wall = ctx.createLinearGradient(0, 0, W, H);
        wall.addColorStop(0, "rgb(196,132,66)");
        wall.addColorStop(1, "rgb(158,96,52)");
        ctx.fillStyle = wall;
        ctx.fillRect(0, 0, W, H);
        // 窗：硬边的过曝白斑，周围直接就是暖墙 —— 参考色只能从墙上取
        ctx.fillStyle = "rgb(255,255,255)";
        ctx.beginPath();
        ctx.ellipse(W * 0.5, H * 0.44, W * 0.26, H * 0.28, 0, 0, Math.PI * 2);
        ctx.fill();
        // 一块暗的衣服，证明没撞顶的地方一个字节都不动
        ctx.fillStyle = "rgb(52,44,40)";
        ctx.fillRect(W * 0.08, H * 0.74, W * 0.3, H * 0.22);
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
        // 右边永远看得见东西：强度太小时补到 70%，否则刚打开面板左右一模一样
        const o = normalize(hr);
        highlightRecovery(img.data, half, H, { ...o, amount: Math.max(70, o.amount) });
        rctx.putImageData(img, 0, 0);
        ctx.drawImage(right, half, 0);
        ctx.fillStyle = "rgba(246,248,252,.85)";
        ctx.fillRect(half - 1, 0, 2, H);
        ctx.font = "12px system-ui, sans-serif";
        ctx.fillStyle = "rgba(0,0,0,.5)";
        ctx.fillText("原图", 8, H - 8);
        ctx.fillText("补过", half + 8, H - 8);
      }

      // 这张图有多少像素撞了顶、有多少格子真拿到了参考色 —— 两个数决定效果值不值得开
      function measure() {
        if (!ws.doc) return null;
        const maxEdge = 640;
        const k = Math.min(1, maxEdge / Math.max(ws.doc.width, ws.doc.height));
        const w = Math.max(1, Math.round(ws.doc.width * k));
        const h = Math.max(1, Math.round(ws.doc.height * k));
        const canvas = el("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(ws.doc.source, 0, 0, w, h);
        const img = ctx.getImageData(0, 0, w, h);
        const res = highlightRecovery(img.data, w, h, { ...normalize(hr), amount: 100 });
        return res;
      }

      function syncInfo() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const out = ws.preview?.out ?? { width: 0, height: 0 };
        const o = normalize(hr);
        const m = measure();
        const share = m && m.clipped > 0 ? (m.clipped / Math.max(1, out.width * out.height)) * 100 : 0;
        stats.replaceChildren(
          statRow("强度", o.amount < 1 ? "没开" : `${Math.round(o.amount)}%`),
          statRow("算撞顶的门限", `${o.clipAt} 以上`),
          statRow("参考跨度", `约 ${radiusOf(o.radius, out.width, out.height)} 像素`),
          statRow("这张图撞顶", m ? `${m.clipped} 个像素（${share.toFixed(2)}%）` : "还没算"),
          statRow("能拿到参考色", m && m.clipped > 0 ? `${Math.round(m.hint * 100)}% 的格子` : "—"),
          statRow("输出尺寸", `${out.width} × ${out.height}`),
        );
      }

      const saveBtn = primaryBtn("按溢出恢复导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(hr)) {
          ws.toast("强度是 0，导出跟原图一样", { type: "error", ttl: 4000 });
          return;
        }
        saveBtn.disabled = true;
        ws.status.show("正在渲染…");
        try {
          const src = currentCanvas(ws);
          const blob = await encodeCanvas(src, { format: opts.format, quality: opts.quality });
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          download(blob, `${base}-highrec.${EXT[opts.format] || "jpg"}`);
          ws.status.done(`已导出 ${src.width} × ${src.height} · ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.toast(`导出失败：${err.message}`, { type: "error" });
          ws.status.error("导出失败");
        } finally {
          saveBtn.disabled = false;
        }
      });

      const resetBtn = ghostBtn("全清", () => {
        Object.assign(hr, DEFAULT);
        syncSliders();
        syncInfo();
        paintSample();
        ws.render();
      });

      function refresh() {
        syncSliders();
        syncInfo();
        paintSample();
        ws.render();
      }

      const onImage = () => {
        source = paintSource();
        refresh();
      };
      const onHistory = () => {
        hr = ws.highrec;
        refresh();
      };
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", onHistory);
      refresh();

      return {
        nodes: [
          group("强度与门限", field("强度", amount.input, amount.out), field("撞顶门限", clipAt.input, clipAt.out)),
          group(
            "参考色",
            field("扩散", radius.input, radius.out),
            hint("参考色从「没撞顶的邻居」里取，再糊开灌满整块白斑。跨度太小只补到边界一圈，太大又会把隔壁的颜色抹过来。"),
          ),
          group("小样", sample),
          group("输出", formatBox, qualityField),
          group("结果", stats),
          group("带走", saveBtn, resetBtn, hint("逆光、窗、水面反光是它最有用的地方。整片天空都撞顶又没有一点别的颜色时，没有参考色可补，它不会硬造。")),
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

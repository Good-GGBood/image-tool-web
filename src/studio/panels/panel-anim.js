// GIF 和 APNG 共用帧顺序、节奏和画幅。保留两个工具入口与各自的画质选项。
import { el } from "../../ui/dom.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { field, group, chips, seg, slider, statRow, hint, ghostBtn } from "../controls.js";
import { exportJob } from "../export-job.js";
import { animationTask, frameOrder, frameBudget } from "../animation-task.js";
import { framePreview } from "../frame-preview.js";
import { layoutSources } from "../layout-source.js";

const RATES = [["500", "2 帧/秒"], ["200", "5 帧/秒"], ["100", "10 帧/秒"], ["60", "≈16 帧/秒"]];
const QUALITY = [["0", "无损"], ["256", "256 色"], ["64", "64 色"]];

export const animPanel = ws => animationPanel(ws, "gif");
export const apngPanel = ws => animationPanel(ws, "apng");

function animationPanel(ws, format) {
  const gif = format === "gif";
  return {
    title: gif ? "动图 GIF" : "动图 APNG",
    desc: gif ? "按底部顺序合成动图，最多 256 色。需要保留半透明时可用「动图 APNG」。"
      : "按底部顺序合成动图。无损模式可保留渐变和半透明，部分聊天软件只显示首帧。",
    build() {
      const opts = { format, maxEdge: 720, delay: 200, plays: 0, maxColors: 256, colors: 0 };
      const info = el("div.stats");
      let direction = "forward";
      let frames = [];
      const source = layoutSources(ws, () => { job.cancel(); onDocs(); });
      const valid = () => source.valid() && delay.reportValidity() && plays.reportValidity();
      const preview = framePreview(ws, source, opts, valid);
      const order = seg([["forward", "正序"], ["reverse", "倒序"], ["bounce", "往返"]], direction, key => {
        job.cancel();
        direction = key;
        syncFrames();
      });
      order.setAttribute("aria-label", "播放顺序");
      const rateChips = chips(RATES, String(opts.delay), key => {
        preview.stop();
        delay.value = key;
        opts.delay = Number(key);
        refresh();
      });
      const delay = el("input", {
        type: "number", min: 20, max: 60000, step: gif ? 10 : 1, required: true, value: opts.delay,
        oninput: () => {
          preview.stop();
          rateChips.set(delay.value);
          if (!delay.validity.valid) return;
          opts.delay = delay.valueAsNumber;
          refresh();
        },
      });
      const plays = el("input", {
        type: "number", min: 0, max: gif ? 65536 : 4294967295, step: 1, required: true, value: opts.plays,
        oninput: () => {
          preview.stop();
          if (!plays.validity.valid) return;
          opts.plays = plays.valueAsNumber;
          refresh();
        },
      });
      const edge = slider({
        min: 120, max: 1600, step: 20, value: opts.maxEdge, format: v => v + "px",
        onInput: v => { opts.maxEdge = v; preview.sync(frames, preview.index); refresh(); },
      });
      function quality() {
        if (!gif) return group("画质",
          chips(QUALITY, String(opts.colors), key => { opts.colors = Number(key); refresh(); }),
          hint("无损模式保留整帧 RGBA。减少颜色后会尝试只写变化区域，文件大小取决于画面。"));
        const colors = slider({
          min: 2, max: 256, step: 2, value: opts.maxColors, format: v => v + " 色",
          onInput: v => { opts.maxColors = v; refresh(); },
        });
        return group("画质", field("颜色数", colors.input, colors.out),
          hint("透明区域会占用一格颜色。透明度通道小于 128 的像素会完全透明，其余完全不透明。"));
      }

      function refresh() {
        if (!frames.length) {
          info.replaceChildren(statRow("提示", source.error || "请先导入至少两张图片"));
          return;
        }
        const { width, height, pixels, large, suggested } = frameBudget(source.items, opts.maxEdge);
        const sec = frames.length * opts.delay / 1000;
        const rows = [
          statRow("帧数", frames.length + " 帧"),
          statRow("画幅", width + " × " + height),
          statRow("每轮时长", sec.toFixed(2) + " 秒"),
          statRow("播放", opts.plays ? opts.plays + " 次" : "无限循环"),
          statRow("帧率", (1000 / opts.delay).toFixed(1) + " 帧/秒"),
          statRow("压缩", gif ? opts.maxColors + " 色" : opts.colors ? opts.colors + " 色 + 帧间差分" : "无损真彩"),
        ];
        rows.push(statRow("帧像素约占", formatBytes(pixels * 4)));
        if (large) {
          rows.push(hint("仅帧像素已超过 8000 万，建议缩小长边或减少图片。"));
          if (suggested) rows.push(ghostBtn(`长边调至 ${suggested} px`, () => {
            edge.set(suggested);
            edge.input.dispatchEvent(new Event("input", { bubbles: true }));
          }));
        }
        info.replaceChildren(...rows);
      }

      const job = exportJob(ws, {
        title: gif ? "编成动图并下载" : "编成 APNG 并下载",
        minDocs: 2,
        valid,
        async execute({ signal, update }) {
          preview.stop();
          const settings = { ...opts };
          const list = frames;
          const base = stripExt(baseName(list[0].doc.file.name)) || "anim";
          const { blob, full } = await animationTask(list, settings, signal, update, source.paint().drawImage);
          const note = "已导出 " + formatBytes(blob.size) + " · " + list.length + " 帧" +
            (gif ? "" : " · 自检通过，" + full + " 帧整幅") +
            (settings.plays ? " · 播放 " + settings.plays + " 次" : " · 无限循环");
          return { blob, name: base + "-anim." + (gif ? "gif" : "png"), note };
        },
      });
      function syncFrames(select = false) {
        const order = frameOrder(source.items.length, direction);
        frames = order.map(i => source.items[i]);
        preview.sync(frames, select ? order.indexOf(ws.active) : 0);
        refresh();
      }
      function onDocs() {
        source.sync();
        syncFrames();
      }
      const offDocs = ws.on("docs", onDocs);
      const offLoad = ws.on("load", onDocs);
      const offSelect = ws.on("select", () => { source.sync(); syncFrames(true); });
      onDocs();

      return {
        keepOnDocChange: true,
        nodes: [
          source.node,
          group("播放顺序", order, hint("至少两张图片。往返时首尾各停一次。画幅不同时居中补透明边。")),
          preview.node,
          group("节奏", rateChips, field("每帧时长（毫秒）", delay), field("播放次数", plays),
            hint("每帧 20 到 60000 毫秒" + (gif ? "，以 10 毫秒递增" : "") + "。播放次数填 0 表示无限循环。")),
          group("画幅", field("长边", edge.input, edge.out)),
          quality(),
          group("结果", info, job.progress, job.button),
        ],
        dispose() {
          job.dispose();
          offDocs();
          offLoad();
          offSelect();
          source.dispose();
          preview.dispose();
        },
      };
    },
  };
}

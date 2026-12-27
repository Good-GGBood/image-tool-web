// 扫描件增强：手机拍的书页、合同、发票，拉成「像扫出来的」。
//
// 这个面板不自绘：没有要拖的东西（照明场是自动估的），画布上走通用预览。
// 所以多给一张小样：上半原样、下半处理后 —— 纸背平不平，缩略图上反而更明显。

import {
  DEFAULT,
  PRESETS,
  docscan,
  isIdentity,
} from "../../core/docscan.js";
import { makeCanvas, ctx2d } from "../../core/encode.js";
import { el } from "../../ui/dom.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const SAMPLE_W = 132;
const SAMPLE_H = 96;

/**
 * 造一张「手机拍的书页」小样：左边光不够、右边过曝，中间几行“字”，右下角一颗红章。
 * 按 opts 真跑一遍 docscan，所以小样就是最终效果本身（不是示意画）。
 */
function sampleOf(opts) {
  const cv = makeCanvas(SAMPLE_W, SAMPLE_H);
  const ctx = ctx2d(cv);
  const img = ctx.createImageData(SAMPLE_W, SAMPLE_H);
  const d = img.data;
  for (let y = 0; y < SAMPLE_H; y += 1) {
    for (let x = 0; x < SAMPLE_W; x += 1) {
      // 纸背：从左往右变亮（斜着打光），上下再各压一点，模拟手机举着拍
      const u = x / SAMPLE_W;
      const v = (y - SAMPLE_H / 2) / (SAMPLE_H / 2);
      const light = 120 + u * 92 - Math.abs(v) * 22;
      let r = light + 8;
      let g = light + 2;
      let b = light - 10;
      // 印的字：四行短横线，越往下越淡（褪色的旧件）
      const band = Math.floor((y - 16) / 17);
      if (band >= 0 && band < 4 && y % 17 >= 4 && y % 17 < 9) {
        const inx = (x - 12) % 40;
        if (x > 12 && x < SAMPLE_W - 14 && inx < 22) {
          const k = 0.2 + band * 0.08;
          r = light * k;
          g = light * k;
          b = light * k * 1.04;
        }
      }
      // 红章：右下角一圈
      const dx = x - (SAMPLE_W - 30);
      const dy = y - (SAMPLE_H - 26);
      const dd = Math.sqrt(dx * dx + dy * dy);
      if (dd > 8 && dd < 12) {
        r = 176 + u * 34;
        g = 46;
        b = 42;
      }
      const p = (y * SAMPLE_W + x) * 4;
      d[p] = r;
      d[p + 1] = g;
      d[p + 2] = b;
      d[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  docscan(d, SAMPLE_W, SAMPLE_H, opts);
  ctx.putImageData(img, 0, 0);
  return cv;
}

export function docscanPanel(ws) {
  return {
    title: "扫描件增强",
    desc: "手机拍的书页、合同、发票：先把纸背的照明不匀除掉，再把纸推到白、字压到黑。红章、蓝图这类有彩色的东西会保住颜色，不会被一起压成黑块。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      const info = el("div.stats");
      const pic = el("canvas.sample-pic", { width: SAMPLE_W * 2 + 6, height: SAMPLE_H });
      const head = el("div.sample-head", {}, pic);

      const amount = slider({
        min: 0, max: 100, value: DEFAULT.amount, format: (v) => (v > 0 ? `${v}%` : "不处理"),
        onInput: (v) => { set("amount", v); },
      });
      const level = slider({
        min: 0, max: 100, value: DEFAULT.level, format: (v) => (v > 0 ? `${v}%` : "不匀也不管"),
        onInput: (v) => { set("level", v); },
      });
      const paper = slider({
        min: 0, max: 100, value: DEFAULT.paper, format: (v) => (v > 0 ? `${v}%` : "不推"),
        onInput: (v) => { set("paper", v); },
      });
      const text = slider({
        min: 0, max: 100, value: DEFAULT.text, format: (v) => (v > 0 ? `${v}%` : "不压"),
        onInput: (v) => { set("text", v); },
      });
      const punch = slider({
        min: 0, max: 100, value: DEFAULT.punch, format: (v) => (v > 0 ? `${v}%` : "不拉对比"),
        onInput: (v) => { set("punch", v); },
      });

      const presetBox = chips(PRESETS.map((p) => [p.key, p.label]), "none", (key) => {
        const p = PRESETS.find((x) => x.key === key);
        if (!p) return;
        Object.assign(ws.docscan, {
          amount: p.amount, level: p.level, paper: p.paper, text: p.text, punch: p.punch,
        });
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
      });

      function set(key, v) {
        ws.docscan[key] = v;
        ws.render();
        syncPresets();
        syncInfo();
        paint();
      }

      function syncSliders() {
        const o = ws.docscan;
        amount.set(o.amount);
        level.set(o.level);
        paper.set(o.paper);
        text.set(o.text);
        punch.set(o.punch);
      }

      function syncPresets() {
        const o = ws.docscan;
        const hit = PRESETS.find(
          (p) => p.amount === o.amount && p.level === o.level && p.paper === o.paper
            && p.text === o.text && p.punch === o.punch,
        );
        presetBox.set(hit ? hit.key : null);
      }

      /** 小样：左原样、右处理后，中间一条细线。 */
      function paint() {
        const ctx = ctx2d(pic);
        const before = sampleOf(DEFAULT);
        const after = sampleOf(ws.docscan);
        ctx.drawImage(before, 0, 0);
        ctx.drawImage(after, SAMPLE_W + 6, 0);
        ctx.fillStyle = "rgba(255,255,255,.3)";
        ctx.fillRect(SAMPLE_W + 2, 0, 2, SAMPLE_H);
        ctx.font = "600 9px system-ui, -apple-system, sans-serif";
        ctx.fillStyle = "rgba(255,255,255,.92)";
        ctx.fillText("原样", 4, 11);
        ctx.fillText("处理后", SAMPLE_W + 10, 11);
      }

      function syncInfo() {
        const o = ws.docscan;
        if (!ws.doc) {
          info.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        info.replaceChildren(
          statRow("状态", isIdentity(o) ? "未改动" : `处理 ${o.amount}%`),
          statRow("去纸背", o.level > 0 ? `${o.level}%（照明场按格距估，格比字粗）` : "不处理"),
          statRow("纸 / 墨", `${o.paper}% / ${o.text}%`),
          statRow("彩色保护", "红章、蓝图这类不压黑"),
          statRow("输出尺寸", `${ws.doc.width} × ${ws.doc.height}`),
        );
      }

      const q = slider({ min: 30, max: 95, value: 92, format: (v) => `${v}%`, onInput: (v) => { opts.quality = v / 100; } });
      const qualityField = field("质量", q.input, q.out);
      const fmtSeg = formatSeg(["jpeg", "png", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      const resetBtn = ghostBtn("还原默认", () => {
        Object.assign(ws.docscan, DEFAULT);
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
        paint();
      });

      const exportBtn = primaryBtn("按扫描件导出", () => {
        if (!ws.doc) return;
        if (isIdentity(ws.docscan)) {
          ws.toast("强度是 0，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        ws.export({ format: opts.format, quality: opts.quality, suffix: "docscan" });
      });

      const onLoad = () => { syncSliders(); syncInfo(); syncPresets(); paint(); };
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", onLoad);
      const offHist = ws.on("history", onLoad);

      onLoad();

      return {
        nodes: [
          group("小样", head,
            hint("左原样、右处理后。手机举着拍一张，左边这种「一边亮一边暗」最常见；印章是拿来验彩色保护的。"),
          ),
          group("一键预设", presetBox),
          group("去纸背",
            field("照明均匀", level.input, level.out),
            hint("把这张纸「本该多亮」估成一张地图除掉它，纸背就平了。字比纸背小得多，缩图之后被平均掉，剩下的就是纸背本身。"),
          ),
          group("定调",
            field("纸推白", paper.input, paper.out),
            field("墨压黑", text.input, text.out),
            field("提神", punch.input, punch.out),
            hint("推白只动亮部、压黑只动暗部，中间的灰层次留在原地；提神是绕中线线性拉开，拉过头笔画会断。"),
          ),
          group("总强度", field("处理强度", amount.input, amount.out)),
          group("输出格式", fmtSeg, qualityField),
          group("结果", info,
            hint("它排在像素链第一步：后面白平衡、色阶、调色都假设底子是平的，先调色等于把照明不匀当画面内容调进颜色里。"),
            exportBtn),
        ],
        dispose() {
          offLoad();
          offSelect();
          offHist();
        },
      };
    },
  };
}

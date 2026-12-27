// 样机：把画面放进一台设备的屏幕里 —— 手机、平板、浏览器窗口、笔记本。
// 预览走 drawCustom —— 输出尺寸比原图大，走不了通用预览。

import { outputSize } from "../../core/transform.js";
import {
  DEFAULT,
  DEVICES,
  MAX_BEZEL,
  MAX_GLARE,
  MAX_PAD,
  MAX_RADIUS,
  MAX_SHADOW,
  MIN_BEZEL,
  MIN_PAD,
  MIN_RADIUS,
  geomOf,
  isIdentity,
  mockupSize,
  paintMockup,
} from "../../core/mockup.js";
import { makeCanvas, encodeCanvas } from "../../core/encode.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, hint, statRow } from "../controls.js";
import { download, currentCanvas } from "../workspace.js";

/** 预览只用这么大的源图 —— 与装裱、圆角卡片同一个理由 */
const PREVIEW_EDGE = 1000;

const DEVICE_NOTE = {
  phone: "竖图出竖机、横图出横机 —— 屏幕比例就是这张图的比例，不裁不拉。",
  tablet: "比手机更像一块板：边框一样厚，上边框里有一个摄像头。",
  browser: "上面多一条标题栏：三个圆点加一根地址栏，都是按边框粗细派生的。",
  laptop: "下面多一截底座，所以左右也要让开一点 —— 那是屏幕翻盖的转轴。",
};

const EXT = { png: "png", jpeg: "jpg", webp: "webp" };

export function mockupPanel(ws) {
  return {
    title: "样机",
    desc: "把画面放进手机、平板、浏览器窗口或笔记本的屏幕里。壳的厚度、刘海、地址栏全由边框派生。",
    build() {
      let mk = { ...DEFAULT };
      let format = "png";
      let quality = 0.92;

      const stats = el("div.stats");
      const noteEl = el("p.muted");

      // 和装裱一样，参数只活在这个面板里，不进 workspace 状态
      const keep = (patch) => {
        mk = { ...mk, ...patch };
      };

      const deviceBox = chips(
        DEVICES,
        mk.device,
        (key) => {
          keep({ device: key });
          syncDevice();
          refresh();
        }
      );

      const bodyInput = el("input.color-input", {
        type: "color",
        value: mk.body,
        oninput: () => {
          keep({ body: bodyInput.value });
          refresh();
        },
      });

      const bezel = slider({
        min: MIN_BEZEL,
        max: MAX_BEZEL,
        step: 1,
        value: mk.bezel,
        format: (v) => (v === 0 ? "没有壳" : `短边的 ${v}%`),
        onInput: (v) => {
          keep({ bezel: v });
          refresh();
        },
      });

      const radius = slider({
        min: MIN_RADIUS,
        max: MAX_RADIUS,
        step: 1,
        value: mk.radius,
        format: (v) => (v === 0 ? "方角" : `短边的 ${v}%`),
        onInput: (v) => {
          keep({ radius: v });
          refresh();
        },
      });

      const pad = slider({
        min: MIN_PAD,
        max: MAX_PAD,
        step: 1,
        value: mk.pad,
        format: (v) => (v === 0 ? "贴边" : `短边的 ${v}%`),
        onInput: (v) => {
          keep({ pad: v });
          refresh();
        },
      });

      const glare = slider({
        min: 0,
        max: MAX_GLARE,
        step: 1,
        value: mk.glare,
        format: (v) => (v === 0 ? "不反光" : v >= 70 ? "很强" : v >= 35 ? "中等" : "很淡"),
        onInput: (v) => {
          keep({ glare: v });
          refresh();
        },
      });

      const shadow = slider({
        min: 0,
        max: MAX_SHADOW,
        step: 1,
        value: mk.shadow,
        format: (v) => (v === 0 ? "不投影" : v >= 70 ? "很重" : v >= 35 ? "中等" : "很淡"),
        onInput: (v) => {
          keep({ shadow: v });
          refresh();
        },
      });

      const qualitySlider = slider({
        min: 60,
        max: 95,
        value: Math.round(quality * 100),
        format: (v) => `${v}%`,
        onInput: (v) => {
          quality = v / 100;
        },
      });

      const bodyField = field("壳色", bodyInput);
      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      const fmtSeg = formatSeg(["png", "jpeg", "webp"], format, (f) => {
        format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = format === "png";

      function syncDevice() {
        noteEl.textContent = DEVICE_NOTE[mk.device] || "";
      }

      function refresh() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          ws.render();
          return;
        }
        const src = outputSize(ws.state);
        const g = geomOf(src.width, src.height, mk);
        const rows = [
          statRow("原尺寸", `${src.width} × ${src.height}`),
          statRow("输出尺寸", `${g.width} × ${g.height}`),
          statRow("设备", labelOf(mk.device)),
          statRow("壳厚度", g.bezel > 0 ? `${g.bezel} 像素` : "没有"),
          statRow("屏幕", `${g.screen.w} × ${g.screen.h}`),
        ];
        if (isIdentity(mk)) rows.push(statRow("状态", "全是 0：输出跟原图一样大"));
        stats.replaceChildren(...rows);
        ws.render();
      }

      function labelOf(key) {
        const hit = DEVICES.find(([k]) => k === key);
        return hit ? hit[1] : key;
      }

      ws.drawCustom = () => {
        if (!ws.doc) return;
        const src = currentCanvas(ws, PREVIEW_EDGE);
        const out = mockupSize(src.width, src.height, mk);
        const boxW = Math.max(80, ws.stage.clientWidth - 40);
        const boxH = Math.max(80, ws.stage.clientHeight - 40);
        const k = Math.min(1, boxW / out.width, boxH / out.height);

        const c = ws.canvas;
        c.width = Math.max(1, Math.round(out.width * k));
        c.height = Math.max(1, Math.round(out.height * k));
        c.style.width = `${c.width}px`;
        c.style.height = `${c.height}px`;

        const ctx = c.getContext("2d");
        paintMockup(ctx, src, src.width, src.height, c.width, c.height, mk);
        ws.preview = {
          width: c.width,
          height: c.height,
          out: { width: out.width, height: out.height },
          scale: k,
        };
      };

      const saveBtn = primaryBtn("套上样机并下载", async () => {
        if (!ws.doc) return;
        saveBtn.disabled = true;
        ws.status.show("正在套样机…");
        try {
          const src = currentCanvas(ws);
          const out = mockupSize(src.width, src.height, mk);
          const canvas = makeCanvas(out.width, out.height);
          // 外壳一定会铺满，不存在透明边；只有「全关」时才是原图，那时候格式随便选
          paintMockup(canvas.getContext("2d"), src, src.width, src.height, out.width, out.height, mk);
          const blob = await encodeCanvas(canvas, { format, quality });
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          download(blob, `${base}-mockup.${EXT[format]}`);
          ws.status.done(`已导出 ${out.width} × ${out.height} · ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.toast(`套样机失败：${err.message}`, { type: "error" });
          ws.status.error("套样机失败");
        } finally {
          saveBtn.disabled = false;
        }
      });

      const resetBtn = ghostBtn("拆掉壳", () => {
        mk = { ...DEFAULT, bezel: 0, radius: 0, pad: 0, glare: 0, shadow: 0 };
        bezel.set(mk.bezel);
        radius.set(mk.radius);
        pad.set(mk.pad);
        glare.set(mk.glare);
        shadow.set(mk.shadow);
        refresh();
      });

      const onImage = () => refresh();
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);

      syncDevice();
      refresh();

      return {
        nodes: [
          group("设备", deviceBox, noteEl),
          group("壳", field("边框", bezel.input, bezel.out), bodyField),
          group("形状", field("圆角", radius.input, radius.out), field("留白", pad.input, pad.out)),
          group("光", field("玻璃反光", glare.input, glare.out), field("投影", shadow.input, shadow.out)),
          group("输出", fmtSeg, qualityField),
          group("尺寸", stats),
          group(
            "带走",
            saveBtn,
            hint("样机会改画布尺寸，导出比原图大一圈。屏幕比例始终等于原图比例。"),
            resetBtn
          ),
        ],
        dispose() {
          off1();
          off2();
          ws.drawCustom = null;
          ws.render();
        },
      };
    },
  };
}

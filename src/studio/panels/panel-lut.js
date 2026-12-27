// 查色表：套一张 .cube（3D LUT），或者先用内置的几套看效果。
// 表和图片一样只在本地解析：读成文本、parseCube 转成 Float32Array，全程不上传。
// 预览走通用管线（lut 已经在 applyPixelEffects 里），所以这里不需要 drawCustom。

import { BUILTINS, DEFAULT, builtinLut, isIdentity, parseCube, sampleLut } from "../../core/lut.js";
import { stripExt } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, hint, statRow } from "../controls.js";

const EXT = { png: "png", jpeg: "jpg", webp: "webp" };

/** 顶部色带：把一条灰阶 + 几个纯色过一遍表，表调了什么一眼能看出来 */
function paintStrip(lut) {
  const W = 264;
  const H = 28;
  const canvas = el("canvas.lut-strip");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (isIdentity(lut)) {
    ctx.fillStyle = "#161a23";
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#5b6478";
    ctx.font = "11px system-ui, sans-serif";
    ctx.fillText("还没选表", 10, 18);
    return canvas;
  }
  const pure = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
    [1, 1, 0],
    [0, 1, 1],
    [1, 0, 1],
    [0.6, 0.42, 0.28],
    [0.22, 0.38, 0.58],
  ];
  const total = 256 + pure.length * 8;
  const cell = W / total;
  let x = 0;
  const put = (s) => {
    ctx.fillStyle = `rgb(${Math.round(s[0] * 255)},${Math.round(s[1] * 255)},${Math.round(s[2] * 255)})`;
    ctx.fillRect(Math.floor(x), 0, Math.ceil(cell) + 1, H);
    x += cell;
  };
  for (let v = 0; v < 256; v++) put(sampleLut(lut, v / 255, v / 255, v / 255));
  for (const p of pure) for (let i = 0; i < 8; i++) put(sampleLut(lut, p[0], p[1], p[2]));
  return canvas;
}

/** 交换红蓝的表：一眼能看出"表真的生效了"，比内置那几套更容易验证 */
function swapTable() {
  const size = 17;
  const data = new Float32Array(size ** 3 * 3);
  const denom = size - 1;
  let i = 0;
  for (let bi = 0; bi < size; bi++) {
    for (let gi = 0; gi < size; gi++) {
      for (let ri = 0; ri < size; ri++) {
        data[i++] = bi / denom;
        data[i++] = gi / denom;
        data[i++] = ri / denom;
      }
    }
  }
  return { size, data };
}

export function lutPanel(ws) {
  return {
    title: "查色表",
    desc: "套一张 .cube 查色表：调色师给的那张表，直接按表上色。没有文件也能先点内置的几套看看效果。",

    build() {
      // 撤销会把 ws.lut 换成快照里的新对象，缓存成常量就一直在改旧的那个
      let lut = ws.lut;
      let fmt = "jpeg";
      let quality = 0.92;
      const stats = el("div.stats");
      const head = el("div.lut-head");

      const strength = slider({
        min: 0,
        max: 100,
        value: Math.round((lut.strength ?? 1) * 100),
        format: (v) => (v === 0 ? "原样" : `${v}%`),
        onInput: (v) => {
          lut.strength = v / 100;
          refresh();
        },
      });

      const presetBox = chips(
        [["", "不用表"], ...BUILTINS.map((b) => [b.id, b.label])],
        "",
        (id) => {
          if (!id) {
            Object.assign(lut, DEFAULT);
            strength.set(100);
          } else {
            const table = builtinLut(id);
            lut.id = id;
            lut.name = BUILTINS.find((b) => b.id === id)?.label ?? id;
            lut.size = table.size;
            lut.data = table.data;
            lut.strength = 1;
            strength.set(100);
          }
          refresh();
        },
      );

      const fileInput = el("input", {
        type: "file",
        accept: ".cube,text/plain",
        hidden: true,
        onchange: async () => {
          const file = fileInput.files?.[0];
          fileInput.value = "";
          if (!file) return;
          try {
            const table = parseCube(await file.text());
            lut.id = "custom";
            lut.name = table.title || stripExt(file.name) || "自选表";
            lut.size = table.size;
            lut.data = table.data;
            if (!(lut.strength > 0)) lut.strength = 1;
            strength.set(Math.round(lut.strength * 100));
            refresh();
            ws.status.done(`读入 ${lut.name}（${table.size}³ 表）`);
          } catch (err) {
            ws.toast(`读不了这张表：${err.message}`, { type: "error", ttl: 6000 });
          }
        },
      });
      const loadBtn = ghostBtn("选 .cube 文件", () => fileInput.click());
      const demoBtn = ghostBtn("造一张红蓝互换的表", () => {
        const table = swapTable();
        lut.id = "custom";
        lut.name = "红蓝互换";
        lut.size = table.size;
        lut.data = table.data;
        lut.strength = 1;
        strength.set(100);
        refresh();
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
      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);
      const formatBox = formatSeg(["jpeg", "png", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
        refresh();
      });

      const saveBtn = primaryBtn("按表导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(lut)) {
          ws.toast("没选表，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        saveBtn.disabled = true;
        ws.status.show("正在套表…");
        try {
          await ws.export({ format: fmt, quality, suffix: "lut" });
        } catch (err) {
          ws.toast(`导出失败：${err.message}`, { type: "error" });
          ws.status.error("导出失败");
        } finally {
          saveBtn.disabled = false;
        }
      });

      const resetBtn = ghostBtn("不用表", () => {
        Object.assign(lut, DEFAULT);
        strength.set(100);
        refresh();
      });

      function syncPresets() {
        // 自选的表不该点亮任何一个 chip，"不用表"也不该亮：传一个匹配不到的值
        if (!lut.size) presetBox.set("");
        else presetBox.set(BUILTINS.some((b) => b.id === lut.id) ? lut.id : "__custom");
      }

      function syncInfo() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const out = ws.preview?.out ?? { width: 0, height: 0 };
        stats.replaceChildren(
          statRow("当前表", isIdentity(lut) ? "不用表" : lut.name || "自选表"),
          statRow("表的大小", lut.size ? `${lut.size} × ${lut.size} × ${lut.size}` : "—"),
          statRow("强度", isIdentity(lut) ? "—" : `${Math.round((lut.strength ?? 1) * 100)}%`),
          statRow("输出尺寸", `${out.width} × ${out.height}`),
        );
      }

      function refresh() {
        syncPresets();
        syncInfo();
        head.replaceChildren(paintStrip(lut));
        ws.render();
      }

      const off1 = ws.on("load", refresh);
      const off2 = ws.on("select", refresh);
      const off3 = ws.on("history", () => {
        lut = ws.lut;
        strength.set(Math.round((lut.strength ?? 1) * 100));
        refresh();
      });

      refresh();

      return {
        nodes: [
          group("当前表", head, presetBox, loadBtn, demoBtn, fileInput),
          group("强度", field("混合", strength.input, strength.out), hint("表一般是按满强度调的，直接套容易过头，六到八成之间最好用。")),
          group("输出", formatBox, qualityField),
          group("结果", stats),
          group("带走", saveBtn, resetBtn, hint("表只在本地读，不会上传。换成别的表之后，之前导出的图要重导一次。")),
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

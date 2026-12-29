// 雪碧图：把底部列表里的图排进一张画布，顺手生成 CSS 与坐标清单。
//
// 跟其它多图工具的分工：
//   stitch       拼成一张大图，给人看
//   contactsheet 缩成小格标名字，为了挑片
//   socialsize   一张图按各平台尺寸各出一份
//   sprite       排出**给代码用**的图集：类名、background-position、1x/2x 换算都在输出里
//
// 预览直接画在中间画布上（ws.drawCustom），跟着列表变；导出是一个 ZIP：png + css + json。

import { el } from "../../ui/dom.js";
import { createZip } from "../../core/zip.js";
import { encodeCanvas, makeCanvas, ctx2d } from "../../core/encode.js";
import { formatBytes } from "../../core/format.js";
import { DEFAULT, DPRS, MAX_GAP, MAX_HEIGHT, MIN_HEIGHT, cssText, fitSizes, manifest, normalize, pack, uniqueKeys } from "../../core/sprite.js";
import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { download } from "../workspace.js";

const COLUMN_CHOICES = [
  [0, "自动"],
  [2, "2 列"],
  [4, "4 列"],
  [6, "6 列"],
  [8, "8 列"],
];

export function spritePanel(ws) {
  return {
    title: "雪碧图",
    desc: "把列表中所有图排进一张画布，同时给出 CSS 类名与坐标 —— 前端拿到的是一张图加一段样式，不是手工对位置。",
    build() {
      const opts = { ...DEFAULT };
      const out = { format: "png", quality: 0.92 };
      const stats = el("div.stats");
      const note = el("div.hint");
      let atlas = { width: 0, height: 0, cells: [], fill: 0, cssWidth: 0, cssHeight: 0, rows: 0, cols: 0 };
      let entries = [];

      const height = slider({
        min: MIN_HEIGHT,
        max: MAX_HEIGHT,
        step: 8,
        value: opts.maxHeight,
        format: (v) => `${v} px`,
        onInput: (v) => {
          opts.maxHeight = v;
          draw();
        },
      });

      const gap = slider({
        min: 0,
        max: MAX_GAP,
        value: opts.gap,
        format: (v) => (v ? `${v} px` : "不留缝"),
        onInput: (v) => {
          opts.gap = v;
          draw();
        },
      });

      const cols = chips(COLUMN_CHOICES, 0, (v) => {
        opts.columns = v;
        draw();
      });

      const dprBox = chips(DPRS, opts.dpr, (v) => {
        opts.dpr = v;
        draw();
      });

      const potBox = chips(
        [
          [1, "补到 2 的幂"],
          [0, "紧贴内容"],
        ],
        1,
        (v) => {
          opts.pot = v === 1;
          draw();
        },
      );

      /** 排一次版：读列表尺寸 → 缩 → 打包 → 更新预览与统计 */
      function draw() {
        const o = normalize(opts);
        const docs = ws.docs;
        entries = uniqueKeys(docs.map((d) => d.file?.name || "image")).map((key, i) => ({
          key,
          name: docs[i]?.file?.name || `image${i + 1}`,
        }));
        const sizes = fitSizes(
          docs.map((d) => ({ width: d.width, height: d.height })),
          o,
        );
        atlas = pack(sizes, o);

        ws.drawCustom = () => {
          if (!docs.length || !atlas.cells.length) return;
          const boxW = Math.max(80, ws.stage.clientWidth - 40);
          const boxH = Math.max(80, ws.stage.clientHeight - 40);
          const k = Math.min(1, boxW / atlas.width, boxH / atlas.height);
          const c = ws.canvas;
          c.width = Math.max(1, Math.round(atlas.width * k));
          c.height = Math.max(1, Math.round(atlas.height * k));
          c.style.width = `${c.width}px`;
          c.style.height = `${c.height}px`;
          const ctx = c.getContext("2d");
          ctx.clearRect(0, 0, c.width, c.height);
          // 棋盘底：png 有透明区时能看出来
          const tile = 8;
          for (let y = 0; y < c.height; y += tile) {
            for (let x = 0; x < c.width; x += tile) {
              ctx.fillStyle = (x / tile + y / tile) % 2 ? "#1b2030" : "#11141b";
              ctx.fillRect(x, y, tile, tile);
            }
          }
          ctx.imageSmoothingQuality = "high";
          docs.forEach((d, i) => {
            const cell = atlas.cells[i];
            if (!cell) return;
            ctx.drawImage(d.source, 0, 0, d.width, d.height, cell.x * k, cell.y * k, cell.w * k, cell.h * k);
          });
          ctx.strokeStyle = "rgba(255,255,255,0.18)";
          ctx.lineWidth = 1;
          atlas.cells.forEach((cell) => ctx.strokeRect(cell.x * k + 0.5, cell.y * k + 0.5, cell.w * k - 1, cell.h * k - 1));
          ws.preview = { width: c.width, height: c.height, out: { width: atlas.width, height: atlas.height }, scale: k };
        };
        ws.render();
        sync();
      }

      function sync() {
        if (!ws.docs.length) {
          stats.replaceChildren(statRow("提示", "先拖几张图片进来"));
          note.textContent = "雪碧图是给代码用的：排好之后导出 ZIP，里面是图、CSS、坐标清单三样。";
          return;
        }
        stats.replaceChildren(
          statRow("张数", String(atlas.cells.length)),
          statRow("画布", `${atlas.width} × ${atlas.height}`),
          statRow("矩阵", `${atlas.cols} 列 × ${atlas.rows} 行`),
          statRow("填充率", `${(atlas.fill * 100).toFixed(1)}%`),
          statRow("CSS 尺寸", `${atlas.cssWidth} × ${atlas.cssHeight}（${opts.dpr}x）`),
        );
        note.textContent =
          `第一个类名是 .${normalize(opts).prefix}-${entries[0]?.key || "img1"}；坐标以 CSS 像素给出，` +
          `background-size 兜住 ${opts.dpr} 倍的图。补到 2 的幂会留边，但有些引擎只吃 2 次幂纹理。`;
      }

      /** 把图集画到离屏画布（导出用，不经过屏幕缩放） */
      function atlasCanvas() {
        const c = makeCanvas(Math.max(1, atlas.width), Math.max(1, atlas.height));
        const ctx = ctx2d(c);
        ws.docs.forEach((d, i) => {
          const cell = atlas.cells[i];
          if (!cell) return;
          ctx.drawImage(d.source, 0, 0, d.width, d.height, cell.x, cell.y, cell.w, cell.h);
        });
        return c;
      }

      const zipBtn = primaryBtn("导出 ZIP（图 + CSS + JSON）", async () => {
        if (!ws.docs.length || !atlas.cells.length) {
          ws.toast("先拖几张图片进来", { type: "error" });
          return;
        }
        zipBtn.disabled = true;
        try {
          const o = normalize(opts);
          const ext = out.format === "jpeg" ? "jpg" : out.format;
          const imageName = `sprite@${o.dpr}x.${ext}`;
          const blob = await encodeCanvas(atlasCanvas(), { format: out.format, quality: out.quality });
          const css = cssText(entries, atlas, { ...o, imageName });
          const json = JSON.stringify(manifest(entries, atlas, o), null, 2);
          const zip = await createZip([
            { name: imageName, blob },
            { name: "sprite.css", blob: new Blob([css], { type: "text/css;charset=utf-8" }) },
            { name: "sprite.json", blob: new Blob([json], { type: "application/json;charset=utf-8" }) },
          ]);
          download(zip, "sprite.zip");
          ws.status.done(`已导出 ${formatBytes(zip.size)}：${atlas.cells.length} 张 · ${atlas.width}×${atlas.height}`);
        } finally {
          zipBtn.disabled = false;
        }
      });

      const cssBtn = ghostBtn("只看 CSS", () => {
        if (!atlas.cells.length) {
          ws.toast("先拖几张图片进来", { type: "error" });
          return;
        }
        const o = normalize(opts);
        const text = cssText(entries, atlas, { ...o, imageName: `sprite@${o.dpr}x.${out.format === "jpeg" ? "jpg" : out.format}` });
        download(new Blob([text], { type: "text/css;charset=utf-8" }), "sprite.css");
        ws.toast("CSS 已导出");
      });

      const q = slider({ min: 50, max: 100, step: 1, value: 92, format: (v) => `${v}`, onInput: (v) => { out.quality = v / 100; } });
      const qualityField = field("质量", q.input, q.out);
      qualityField.hidden = true;
      const fmtSeg = formatSeg(["png", "webp", "jpeg"], out.format, (f) => {
        out.format = f;
        qualityField.hidden = f === "png";
      });

      const offDocs = ws.on("docs", draw);
      const offLoad = ws.on("load", draw);
      draw();

      return {
        nodes: [
          group("单图尺寸", field("每张多高", height.input, height.out), hint("按这个高度等比缩放，所以所有格子一样高、行里只累加宽度。")),
          group("间距", field("图标间距", gap.input, gap.out), hint("格子之间留缝，放大缩小都不会串色（浏览器采样会微微越界）。")),
          group("排列", cols, hint("自动按张数开方取列数；行优先从左往右填。")),
          group("倍图", dprBox, hint("2x 表示图上像素是 CSS 像素的两倍，CSS 里会自动折半。")),
          group("画布尺寸", potBox, hint("补到 2 的幂更保险；紧贴内容更省体积也更省显存。")),
          group("统计", stats, note),
          group("带走", fmtSeg, qualityField, zipBtn, cssBtn, hint("ZIP 里三样：图、sprite.css、sprite.json（两套坐标）。")),
          group(
            "怎么用",
            hint(
              "把 ZIP 解到项目里，在样式表里 @import 或者直接粘 sprite.css，然后 <i class=\"spr-xxx\"></i> 就能用。" +
                "类名由文件名清洗得来：英文与数字留下，其它字符变连字符，中文名会退化成 img<序号> —— " +
                "要好看的类名就把文件先改成英文。" +
                "想让图和 CSS 换个位置，只改 sprite.css 里那句 url() 就行，坐标不用动。",
            ),
          ),
        ],
        dispose() {
          offDocs();
          offLoad();
        },
      };
    },
  };
}

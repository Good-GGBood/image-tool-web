// 色彩空间转换：把图从「它自己的 RGB」搬到目标 RGB。
//
// 跟上一项（色彩配置体检）配套：体检告诉你「这张是 Display P3」，这里负责把它变成 sRGB。
// 没有色彩管理的软件（多数网页、多数聊天工具）一律按 sRGB 解释像素，P3 的图在那种地方就是过饱和的。
//
// 面板自己做像素搬运，不进渲染管线：渲染管线是"调参 → 预览 → 导出"的流程，
// 而色彩空间是"这张图本来是什么"，不该变成一个可以叠加的效果参数。
// 所以这里读源图像素、转完直接编码下载，不带状态、不进撤销栈。

import { applyTransform, gamutCheck, gamutVerdict, profileOf, transform } from "../../core/colorspace.js";
import { identifySpace, inflateIcc, locateIcc, parseIcc } from "../../core/icc.js";
import { baseName, formatBytes, stripExt } from "../../core/format.js";
import { ctx2d, encodeCanvas, makeCanvas } from "../../core/encode.js";
import { el } from "../../ui/dom.js";
import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { download } from "../workspace.js";

const TARGETS = [
  ["srgb", "sRGB"],
  ["p3", "Display P3"],
  ["adobe", "Adobe RGB"],
];

/** 从 ICC 的认定结果映射到内置空间；认不出就返回 null，交给用户手选 */
function spaceKeyOf(parsed) {
  const name = parsed?.space?.name || "";
  if (name === "sRGB") return "srgb";
  if (name === "Display P3") return "p3";
  if (name === "Adobe RGB (1998)") return "adobe";
  return null;
}

export function colorSpacePanel(ws) {
  return {
    title: "色彩空间转换",
    desc: "把图从它自己的 RGB 搬到目标 RGB：P3 转 sRGB 再发出去，或者反过来给宽色域输出。矩阵 + 传输函数，不是简单拉曲线。",
    build() {
      const opts = { format: "png", quality: 0.92 };
      const state = { target: "srgb", source: "srgb", auto: true };
      let parsed = null;
      let srcKind = "";

      const stats = el("div.stats");
      const gamutBox = el("div.stats");
      const note = el("div.hint");
      const srcLine = el("div.hint", { text: "还没读源图" });

      const srcBox = chips(
        [["srgb", "sRGB"], ["p3", "Display P3"], ["adobe", "Adobe RGB"]],
        state.source,
        (key) => {
          state.source = key;
          state.auto = false;
          sync();
        },
      );
      const dstBox = chips(TARGETS, state.target, (key) => {
        state.target = key;
        sync();
      });

      const fmtSeg = formatSeg(["png", "jpeg"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      const quality = slider({
        min: 50, max: 100, step: 1, value: Math.round(opts.quality * 100),
        format: (v) => `${v}`,
        onInput: (v) => { opts.quality = v / 100; },
      });
      const qualityField = field("质量", quality.input, quality.out);
      qualityField.hidden = opts.format === "png";

      /** 读源图的配置，决定「它本来是什么空间」 */
      async function readSource() {
        parsed = null;
        srcKind = "";
        state.auto = true;
        const doc = ws.doc;
        if (!doc?.file) {
          srcLine.textContent = "还没读源图";
          sync();
          return;
        }
        try {
          const bytes = new Uint8Array(await doc.file.arrayBuffer());
          const found = locateIcc(bytes);
          if (!found) {
            srcKind = "没带配置（按 sRGB 处理）";
            state.source = "srgb";
            sync();
            return;
          }
          const raw = found.compressed ? await inflateIcc(found.data) : found.data;
          parsed = parseIcc(raw);
          srcKind = `${found.kind} · ${parsed.space.name}`;
          const key = spaceKeyOf(parsed);
          if (key) state.source = key;
          else state.auto = false; // 认不出就让用户自己选，别替他猜
        } catch (err) {
          srcKind = `配置读不了：${err.message || err}`;
        }
        sync();
      }

      function sync() {
        const doc = ws.doc;
        srcLine.textContent = doc?.file
          ? `${doc.file.name} · ${srcKind || "正在读配置…"}`
          : "还没读源图";
        srcBox.set(state.source);
        dstBox.set(state.target);
        if (!doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          gamutBox.replaceChildren();
          note.textContent = "";
          return;
        }
        const same = state.source === state.target;
        stats.replaceChildren(
          statRow("源空间", `${profileOf(state.source).label}${state.auto ? "（按配置）" : "（手选）"}`),
          statRow("目标", profileOf(state.target).label),
          statRow("转换", same ? "不需要（源与目标相同）" : "矩阵 + 传输函数"),
        );
        const checks = gamutCheck(profileOf(state.source), profileOf(state.target));
        gamutBox.replaceChildren(
          ...checks.map((c) => statRow(`${c.label}基色`, c.outside ? `超出 ${(c.overshoot * 100).toFixed(0)}%` : "在色域内")),
        );
        note.textContent = same ? "源和目标一样，转换等于不转。" : gamutVerdict(checks);
      }

      const runBtn = primaryBtn("转换并导出", async () => {
        const doc = ws.doc;
        if (!doc) {
          ws.toast("先选一张图片", { type: "error" });
          return;
        }
        if (state.source === state.target) {
          ws.toast("源和目标是同一个空间，不用转");
          return;
        }
        runBtn.disabled = true;
        ws.status.show("正在转换…");
        try {
          const canvas = makeCanvas(doc.width, doc.height);
          const ctx = ctx2d(canvas);
          ctx.drawImage(doc.source, 0, 0, doc.width, doc.height);
          const img = ctx.getImageData(0, 0, doc.width, doc.height);
          const t = transform(profileOf(state.source), profileOf(state.target));
          applyTransform(img.data, t);
          ctx.putImageData(img, 0, 0);
          const blob = await encodeCanvas(canvas, { format: opts.format, quality: opts.quality });
          const base = stripExt(baseName(doc.file?.name || "image")) || "image";
          const ext = opts.format === "jpeg" ? "jpg" : "png";
          download(blob, `${base}-${state.target}.${ext}`);
          ws.status.done(`已导出 ${formatBytes(blob.size)} · ${profileOf(state.target).label}`);
        } catch (err) {
          ws.toast(`转换失败：${err.message || err}`, { type: "error", ttl: 5000 });
          ws.status.error("转换失败");
        } finally {
          runBtn.disabled = false;
        }
      });

      const againBtn = ghostBtn("重新读源图", () => readSource());

      const onImage = () => readSource();
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      readSource();

      return {
        nodes: [
          group("源", srcLine, srcBox, hint("默认按图里的 ICC 配置判断；认不出来（自定义配置）就自己选，我不替你猜。")),
          group("目标", dstBox, hint("发给别人、发到网页上，选 sRGB。宽色域输出（P3 屏、印刷）才选另外两个。")),
          group("色域", gamutBox, note),
          group("输出格式", fmtSeg, qualityField),
          group("尺寸", stats),
          group("带走", runBtn, againBtn, hint("导出的是新文件，不改原图、不进撤销栈 —— 色彩空间不是效果，是这张图本来的属性。")),
          group(
            "怎么读",
            hint(
              "转换走的是矩阵 + 传输函数：8 位值 → 去掉传输函数变成线性光 → 乘 3×3 矩阵到 XYZ → 乘目标逆矩阵 → 套上目标传输函数。" +
                "三个空间（sRGB / Display P3 / Adobe RGB）都是这种 matrix/TRC 型，不需要解 A2B/B2A 查找表。" +
                "两个容易错的地方：ICC 里的基色矩阵是已经适配到 D50 的（这里用 Bradford 变换从 D65 适配过去，" +
                "算出来的 sRGB 矩阵与 ICC 标准表逐位相同）；转换不是逐通道的，矩阵会把三个通道混在一起，所以不能只套一条曲线。" +
                "色域那一栏是把源的三个基色搬到目标里看坐标，超出 0..1 的部分会被压到边界上 —— 那是转换的损失，不是 bug。",
            ),
          ),
        ],
        dispose() {
          off1();
          off2();
        },
      };
    },
  };
}

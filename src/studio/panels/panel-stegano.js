// 盲水印：把一行字写进像素的最低位。看不见，但能读回来。
// 与「图片水印」方向相反 —— 那个画上去给人看，这个藏进去给人读。
//
// 它进像素管线（排在最后一步），所以预览、普通「下载」、批量导出全都带着这行字，
// 不用非得走本面板的按钮。
//
// 「读一遍」读的是你**载进来的那张原图**，不是当前画面 —— 若读当前画面，
// 就等于先把上面输入框里的字重新写一遍再读，永远对得上，验不出任何东西。

import { el } from "../../ui/dom.js";
import {
  MAX_PLANES,
  MAX_SEED,
  MIN_PLANES,
  byteLengthOf,
  capacityOf,
  extract,
  isIdentity,
  normalize,
} from "../../core/stegano.js";
import { encodeCanvas } from "../../core/encode.js";
import { baseName, formatBytes, stripExt } from "../../core/format.js";
import { currentCanvas, download } from "../workspace.js";
import { field, group, formatSeg, slider, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const EXT = { jpeg: "jpg", png: "png", webp: "webp" };

const WHY = {
  empty: "这张图太小了，连头部都放不下",
  nomagic: "没读到标记：走位号不对，或者这张图本来就没藏过字",
  short: "长度对不上，图被裁过或压过",
  badcrc: "校验不过：这条位被改过",
};

/** 占比很小时别显示成 0% */
function pctText(used, cap) {
  const pct = (used / cap) * 100;
  if (pct <= 0) return "0%";
  if (pct < 1) return "不到 1%";
  return `${Math.round(pct)}%`;
}

export function steganoPanel(ws) {
  return {
    title: "盲水印",
    desc: "把一行字写进像素最低位：画面上看不出来，把图丢回来还能读出这行字。只在 PNG 里靠得住 —— 有损压缩会把这几位重算掉。",
    build() {
      let st = ws.stegano;
      const fmt = { value: "png" };
      const info = el("div.stats");
      const note = hint("");
      // 载进来的原图里能读出什么（与输入框里的字无关）
      let found = "";

      const text = el("input", {
        type: "text",
        value: st.text,
        placeholder: "比如 photo by 小码酱 2026-12-07",
        oninput: () => {
          st.text = text.value;
          apply();
        },
      });

      const planes = slider({
        min: MIN_PLANES, max: MAX_PLANES, step: 1, value: st.planes,
        format: (v) => `${v} 位${v === 1 ? "（最隐蔽）" : v === 3 ? "（最抗造，会看出噪点）" : "（折中）"}`,
        onInput: (v) => { st.planes = v; apply(); },
      });

      const seed = slider({
        min: 0, max: MAX_SEED, step: 1, value: st.seed,
        format: (v) => (v === 0 ? "0（自然顺序）" : `第 ${v} 号`),
        onInput: (v) => { st.seed = v; probe(); apply(); },
      });

      const fmtSeg = formatSeg(["png", "jpeg", "webp"], fmt.value, (v) => {
        fmt.value = v;
        sync();
      });

      const readBtn = ghostBtn("从原图读一遍", () => readBack());
      const saveBtn = primaryBtn("导出这张带水印的图", () => save());

      function apply() {
        ws.stegano = { ...st };
        syncInfo();
        ws.render();
      }

      function sync() {
        const lossy = fmt.value !== "png";
        note.textContent = lossy
          ? "有损格式会把最低位重算掉，藏进去的字读不回来 —— 真要带走请用 PNG。"
          : "PNG 无损：这几位一个都不会变。发到聊天软件里被压过一遍就没了。";
        note.classList.toggle("is-warn", lossy);
      }

      /** 按导出的原始尺寸取像素：走位按 width × height 铺，缩过一遍就全错位 */
      function rawOf() {
        const c = el("canvas");
        const src = ws.doc.source;
        c.width = src.width;
        c.height = src.height;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(src, 0, 0);
        return { w: c.width, h: c.height, img: ctx.getImageData(0, 0, c.width, c.height) };
      }

      function probe() {
        found = "";
        if (!ws.doc) return;
        try {
          const { w, h, img } = rawOf();
          const res = extract(img.data, w, h, normalize(st));
          if (res.status === "ok") found = res.text;
        } catch { /* 读不出来就当没有 */ }
      }

      function syncInfo() {
        const w = ws.doc?.width ?? 0;
        const h = ws.doc?.height ?? 0;
        const cap = w && h ? capacityOf(w, h, st.planes) : 0;
        const used = byteLengthOf(st.text);
        if (!ws.doc) {
          info.replaceChildren(statRow("提示", "先选一张图片"));
          saveBtn.disabled = true;
          return;
        }
        info.replaceChildren(
          statRow("要写进去", used ? `${used} 字节` : "还没写，导出就是原样"),
          statRow("这张图里读到", found || "没有（或走位号不对）"),
          statRow("容量", `${cap} 字节（${w} × ${h} · ${st.planes} 个位平面）`),
          statRow("占了多少", cap ? pctText(used, cap) : "—"),
          statRow("输出尺寸", `${w} × ${h}`),
        );
        saveBtn.disabled = used > cap;
      }

      async function readBack() {
        if (!ws.doc) return;
        probe();
        syncInfo();
        if (found) {
          ws.toast(`读出来：${found}`, { type: "success", ttl: 6000 });
          return;
        }
        let status = "nomagic";
        try {
          const { w, h, img } = rawOf();
          status = extract(img.data, w, h, normalize(st)).status;
        } catch { /* 保持 nomagic */ }
        ws.toast(WHY[status] ?? status, { type: status === "ok" ? "success" : "error", ttl: 5000 });
      }

      async function save() {
        if (!ws.doc || saveBtn.disabled) return;
        const label = saveBtn.textContent;
        saveBtn.disabled = true;
        saveBtn.textContent = "正在导出…";
        try {
          const canvas = currentCanvas(ws);
          const blob = await encodeCanvas(canvas, { format: fmt.value, quality: 0.92 });
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          download(blob, `${base}-stegano.${EXT[fmt.value] ?? "png"}`);
          ws.toast(`已导出 ${formatBytes(blob.size)}`, { type: "success", ttl: 3000 });
        } catch (err) {
          ws.toast(String(err.message || err), { type: "error", ttl: 5000 });
        } finally {
          saveBtn.textContent = label;
          saveBtn.disabled = false;
          syncInfo();
        }
      }

      function pull() {
        st = ws.stegano;
        text.value = st.text;
        planes.set(st.planes);
        seed.set(st.seed);
        probe();
        syncInfo();
      }

      const offLoad = ws.on("load", pull);
      const offSelect = ws.on("select", pull);
      const offHistory = ws.on("history", pull);

      sync();
      pull();

      return {
        nodes: [
          group("藏什么", text, hint("一段 UTF-8 文本。人眼看不出差别，文件里多了这行字。")),
          group("藏多深", field("位平面", planes.input, planes.out), field("走位号", seed.input, seed.out), hint("位平面越多容量越大，也越容易被看出来。走位号相当于口令：号不对就读不出来。")),
          group("输出格式", fmtSeg, note),
          group("结果", info),
          group("带走", readBtn, saveBtn, hint("「从原图读一遍」读的是你载进来的那张图，跟输入框里的字无关。想验自己刚写的那行，先导出，再把导出的 PNG 载进来读。")),
        ],
        dispose() {
          offLoad();
          offSelect();
          offHistory();
        },
      };
    },
  };
}

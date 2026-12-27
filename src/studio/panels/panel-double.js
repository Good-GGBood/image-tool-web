// 双重曝光：把第二张照片叠到当前这张上。
//
// 小样画的是一份固定的示意底图 + 一份固定的示意叠图，不是用户自己的两张 —— 这个面板要解决的是
// 「八种模式到底差在哪」，冻住内容才能来回比较；真正叠成什么样，主画布上就是。
//
// 第二张按 cover 铺满：两张照片比例多半不同，拉伸会把树拍成电线杆，cover 只裁边缘。

import { el } from "../../ui/dom.js";
import { formatBytes } from "../../core/format.js";
import { makeCanvas, ctx2d } from "../../core/encode.js";
import { releaseSource } from "../../core/decode.js";
import { createImagePicker } from "../../core/image-import.js";
import { DEFAULT, MODES, doubleExposure, layout, isIdentity, modeOf, normalize } from "../../core/doubleexposure.js";
import { field, group, chips, seg, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const FORMATS = ["jpeg", "png", "webp", "avif"];
const MAX_TOP = 24e6; // 第二张要铺满画面，太小会糊，太大只是浪费显存
const SAMPLE = 236;
const SAMPLE_H = 132;
const THUMB = 112;
const THUMB_H = 63;

/** 示意底图：天空 + 地平线 + 一棵树，明暗都有，任何模式的变化都看得见。 */
function paintSampleBase(ctx, w, h) {
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, "#20304a");
  sky.addColorStop(0.6, "#7d5a44");
  sky.addColorStop(1, "#241a16");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = "rgba(255,232,196,.86)";
  ctx.beginPath();
  ctx.arc(w * 0.72, h * 0.28, h * 0.11, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#14100e";
  ctx.fillRect(w * 0.14, h * 0.62, w * 0.03, h * 0.38);
  ctx.beginPath();
  ctx.ellipse(w * 0.155, h * 0.56, w * 0.1, h * 0.16, 0, 0, Math.PI * 2);
  ctx.fill();
}

/** 示意叠图：几条粗白带 + 一个亮圆 —— 叠上去能看出是「亮的地方互叠」还是「只留亮/暗」。 */
function paintSampleTop(ctx, w, h) {
  ctx.fillStyle = "#050506";
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "#f2f6ff";
  for (let i = 0; i < 4; i++) {
    ctx.fillRect(0, h * (0.16 + i * 0.22), w, h * 0.07);
  }
  ctx.fillStyle = "#ffb648";
  ctx.beginPath();
  ctx.arc(w * 0.3, h * 0.5, h * 0.2, 0, Math.PI * 2);
  ctx.fill();
}

/** 把示意底图与示意叠图各渲一次，之后每次换模式只做一次逐像素混合。 */
function makeSamplePair() {
  const base = makeCanvas(SAMPLE, SAMPLE_H);
  paintSampleBase(ctx2d(base), SAMPLE, SAMPLE_H);
  const top = makeCanvas(SAMPLE, SAMPLE_H);
  paintSampleTop(ctx2d(top), SAMPLE, SAMPLE_H);
  return {
    base: ctx2d(base).getImageData(0, 0, SAMPLE, SAMPLE_H),
    top: ctx2d(top).getImageData(0, 0, SAMPLE, SAMPLE_H),
  };
}

function paintSample(canvas, pair, opts) {
  const ctx = ctx2d(canvas);
  const base = new Uint8ClampedArray(pair.base.data);
  doubleExposure(base, pair.top.data, SAMPLE, SAMPLE_H, opts);
  ctx.putImageData(new ImageData(base, SAMPLE, SAMPLE_H), 0, 0);
}

export function doublePanel(ws) {
  return {
    title: "双重曝光",
    desc: "把另一张照片叠上来，八种混合模式按摄影那套算。第二张按铺满处理，不拉伸变形。",
    build() {
      const dx = ws.double;
      const pair = makeSamplePair();
      const stats = el("div.stats");

      const head = el("div.px-head");
      const pic = el("canvas.px-pic", { width: SAMPLE, height: SAMPLE_H });
      head.append(pic);

      const thumb = el("canvas.thumb-pic", { width: THUMB, height: THUMB_H });
      const thumbLine = el("div.hint", { text: dx.src ? "第二张已经就位" : "还没选第二张" });

      const picker = createImagePicker();
      const pick = el("input", { type: "file", accept: "image/*", hidden: true });

      const modeBox = chips(MODES, dx.mode, (key) => {
        dx.mode = key;
        apply();
      });

      const opacity = slider({
        min: 0, max: 100, step: 1, value: dx.opacity,
        format: (v) => (v === 0 ? "不叠" : `${v}%`),
        onInput: (v) => { dx.opacity = v; apply(); },
      });
      const scale = slider({
        min: 10, max: 300, step: 5, value: dx.scale,
        format: (v) => `${v}%`,
        onInput: (v) => { dx.scale = v; apply(); },
      });
      const offX = slider({
        min: -50, max: 50, step: 5, value: dx.offsetX,
        format: (v) => (v === 0 ? "居中" : v > 0 ? `右 ${v}%` : `左 ${-v}%`),
        onInput: (v) => { dx.offsetX = v; apply(); },
      });
      const offY = slider({
        min: -50, max: 50, step: 5, value: dx.offsetY,
        format: (v) => (v === 0 ? "居中" : v > 0 ? `下 ${v}%` : `上 ${-v}%`),
        onInput: (v) => { dx.offsetY = v; apply(); },
      });
      const flipBox = seg([["off", "不翻"], ["on", "水平翻转"]], dx.flipH ? "on" : "off", (key) => {
        dx.flipH = key === "on";
        apply();
      });

      let fmt = "jpeg";
      let quality = 0.9;
      const qualitySlider = slider({
        min: 30, max: 95, step: 1, value: 90,
        format: (v) => `${v}%`,
        onInput: (v) => { quality = v / 100; },
      });
      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);
      const formatBox = formatSeg(FORMATS, fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });

      function syncSliders() {
        opacity.set(dx.opacity);
        scale.set(dx.scale);
        offX.set(dx.offsetX);
        offY.set(dx.offsetY);
        modeBox.set(dx.mode);
        flipBox.set(dx.flipH ? "on" : "off");
      }

      function paintThumb() {
        const ctx = ctx2d(thumb);
        ctx.clearRect(0, 0, THUMB, THUMB_H);
        if (!dx.src) {
          ctx.fillStyle = "rgba(255,255,255,.06)";
          ctx.fillRect(0, 0, THUMB, THUMB_H);
          return;
        }
        const box = layout(dx.src.width, dx.src.height, THUMB, THUMB_H, { ...dx, scale: 100, offsetX: 0, offsetY: 0 });
        ctx.save();
        ctx.translate(THUMB / 2, THUMB_H / 2);
        if (dx.flipH) ctx.scale(-1, 1);
        ctx.drawImage(dx.src, box.sx, box.sy, box.sw, box.sh, -box.dw / 2, -box.dh / 2, box.dw, box.dh);
        ctx.restore();
      }

      function syncInfo() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const out = ws.preview?.out ?? { width: 0, height: 0 };
        const o = normalize(dx);
        const rows = [
          statRow("模式", modeOf(o.mode)?.label ?? o.mode),
          statRow("不透明度", `${o.opacity}%`),
          statRow("输出尺寸", `${out.width} × ${out.height}`),
        ];
        if (dx.src) {
          const box = layout(dx.src.width, dx.src.height, out.width, out.height, o);
          rows.push(statRow("第二张原尺寸", `${dx.src.width} × ${dx.src.height}`));
          rows.push(statRow("铺上去", `${Math.round(box.dw)} × ${Math.round(box.dh)}`));
          rows.push(
            statRow(
              "裁掉",
              box.dw > out.width + 0.5 || box.dh > out.height + 0.5
                ? `${Math.round(Math.max(0, box.dw - out.width))} × ${Math.round(Math.max(0, box.dh - out.height))}`
                : "没裁",
            ),
          );
        } else {
          rows.push(statRow("第二张", "还没选"));
        }
        stats.replaceChildren(...rows);
      }

      function apply() {
        ws.render();
        paintSample(pic, pair, isIdentity(dx) ? { ...dx, opacity: 100 } : dx);
        paintThumb();
        syncInfo();
      }

      const load = async (file) => {
        if (!file) return;
        if (file.size > 30 * 1024 * 1024) {
          ws.toast("第二张太大了，换一张小一点的", { type: "error" });
          return;
        }
        ws.status.show("正在读第二张…");
        try {
          const img = await picker.read(file);
          if (!img) { ws.status.done(); return; }
          if (img.width * img.height > MAX_TOP) {
            releaseSource(img.source);
            ws.toast("这张图太大了，换一张小一点的", { type: "error" });
            ws.status.error("第二张太大");
            return;
          }
          // 换第二张时把上一张放掉：ImageBitmap 不释放会一直占显存。
          // 但千万别释放底图 —— 用户可能先选了第二张、再选主图，两者撞上是可能的。
          if (dx.src && dx.src !== ws.doc?.source) releaseSource(dx.src);
          dx.src = img.source;
          thumbLine.textContent = `${file.name} · ${formatBytes(file.size)}`;
          ws.status.done("第二张已就位");
          apply();
        } catch (err) {
          ws.toast(`读不了这张图：${err.message || err}`, { type: "error" });
          ws.status.error("第二张读取失败");
        }
      };

      pick.addEventListener("change", () => {
        load(pick.files[0]);
        pick.value = "";
      });

      const pickBtn = ghostBtn("选第二张图", () => pick.click());
      pickBtn.disabled = !ws.doc;
      const clearBtn = ghostBtn("去掉第二张", () => {
        picker.cancel();
        if (dx.src && dx.src !== ws.doc?.source) releaseSource(dx.src);
        dx.src = null;
        thumbLine.textContent = "还没选第二张";
        apply();
      });

      const exportBtn = primaryBtn("叠好并下载", () => {
        if (!ws.doc) return;
        if (!dx.src) {
          ws.toast("先选第二张图", { type: "error" });
          return;
        }
        if (isIdentity(dx)) {
          ws.toast("不透明度是 0，等于没叠，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        ws.export({ format: fmt, quality, suffix: "double" });
      });

      const resetBtn = ghostBtn("恢复默认", () => {
        dx.mode = DEFAULT.mode;
        dx.opacity = DEFAULT.opacity;
        dx.scale = DEFAULT.scale;
        dx.offsetX = DEFAULT.offsetX;
        dx.offsetY = DEFAULT.offsetY;
        dx.flipH = DEFAULT.flipH;
        syncSliders();
        apply();
      });

      const onImage = () => {
        syncSliders();
        paintThumb();
        syncInfo();
      };
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", onImage);

      syncSliders();
      paintSample(pic, pair, dx);
      paintThumb();
      syncInfo();

      return {
        nodes: [
          group("小样", head,
            hint("小样用的是固定的两张示意图，专门用来看八种模式差在哪。真正叠出来的样子在主画布上。")),
          group("第二张", thumb, thumbLine, pick, pickBtn, clearBtn,
            hint("按铺满处理：比例不同就裁掉多余的那边，不拉伸。想整体挪位置用下面的位移。")),
          group("混合模式", modeBox,
            hint("滤色只变亮、正片叠底只变暗、叠加放大反差、柔光最温和、差值做反相撞色。正常就是直接盖上去。")),
          group("叠多少",
            field("不透明度", opacity.input, opacity.out),
            hint("双重曝光的味道全在这一档上。压到六到八成，两张才都看得见；满档容易被上面那张吃掉。")),
          group("第二张怎么放",
            field("缩放", scale.input, scale.out),
            field("左右", offX.input, offX.out),
            field("上下", offY.input, offY.out),
            flipBox,
            hint("缩放小于 100% 会露出底图的边缘 —— 想要「第二张只占一角」就是靠这个和位移做出来的。")),
          group("输出", formatBox, qualityField),
          group("结果", stats),
          group("带走", exportBtn, resetBtn),
        ],
        dispose() {
          picker.cancel();
          off1();
          off2();
          off3();
        },
      };
    },
  };
}

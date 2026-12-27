import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { DEFAULT, MODES, isIdentity, normalize, replaceSky } from "../../core/skyreplace.js";

const W = 260;
const H = 176;

// 小样要同时有「天」「地」「一块不该被换掉的白」：白墙和天空一样亮，
// 但天空平坦、白墙有窗格，而且白墙四周被地面包住、跟顶上的天不连通。
// 只给一片蓝天看不出这三条判据各自在挡什么。
function paintSource() {
  const canvas = el("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  const img = ctx.createImageData(W, H);
  const d = img.data;
  const horizon = Math.round(H * 0.6);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const u = x / (W - 1);
      const v = y / (H - 1);
      let r;
      let g;
      let b;
      if (y < horizon) {
        // 天空：从偏白的浅蓝渐变到顶部的深蓝，越往上越蓝
        const t = y / horizon;
        r = Math.round(126 + t * 78);
        g = Math.round(166 + t * 56);
        b = Math.round(212 + t * 26);
        // 几缕很淡的云：亮度起伏但不至于被当成纹理
        const cloud = Math.sin(u * 9.4 + 0.6) * Math.cos(v * 15.2) * 4;
        r += cloud;
        g += cloud;
        b += cloud;
      } else {
        // 地面：草，越往下越暗
        const t = (y - horizon) / (H - horizon);
        r = Math.round(74 - t * 26 + Math.sin(x * 0.9) * 5);
        g = Math.round(104 - t * 30 + Math.cos(x * 1.3) * 6);
        b = Math.round(64 - t * 22 + Math.sin(x * 0.7) * 4);
      }
      // 一栋白墙：够亮、有窗格（不平坦）、四周被地面围住（与天不连通）
      const inWall = u > 0.3 && u < 0.52 && v > 0.26 && v < 0.68;
      if (inWall) {
        const win = (u > 0.33 && u < 0.395 && v > 0.33 && v < 0.44) || (u > 0.43 && u < 0.495 && v > 0.33 && v < 0.44);
        r = win ? 96 : 224;
        g = win ? 120 : 226;
        b = win ? 140 : 230;
      }
      // 树梢：压在天空下沿，边缘是过渡带
      const treeY = horizon - 10 + Math.sin(u * 21) * 7;
      if (y > treeY && y < horizon + 6) {
        r = 52;
        g = 78;
        b = 46;
      }
      d[i] = Math.max(0, Math.min(255, Math.round(r)));
      d[i + 1] = Math.max(0, Math.min(255, Math.round(g)));
      d[i + 2] = Math.max(0, Math.min(255, Math.round(b)));
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

// 左边原图、右边换过的天，中缝一道白线
function paintSample(canvas, source, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const half = W >> 1;

  // 先把整幅原图画进缓冲再算 —— replaceSky 要看到完整的画面才知道天在哪，
  // 只画左半边的话右半边是透明的，算出来右边一片黑。
  const work = el("canvas");
  work.width = W;
  work.height = H;
  const wctx = work.getContext("2d");
  if (!wctx) return;
  wctx.drawImage(source, 0, 0);
  const full = wctx.getImageData(0, 0, W, H);
  const res = replaceSky(full.data, W, H, o);

  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(source, 0, 0, half, H, 0, 0, half, H);
  const right = ctx.createImageData(half, H);
  for (let y = 0; y < H; y++) {
    const from = (y * W + half) * 4;
    right.data.set(res.data.subarray(from, from + half * 4), y * half * 4);
  }
  ctx.putImageData(right, half, 0);

  ctx.fillStyle = "rgba(246,248,252,0.9)";
  ctx.fillRect(half - 1, 0, 2, H);

  ctx.font = "600 11px system-ui, sans-serif";
  ctx.fillStyle = "rgba(255,255,255,0.82)";
  ctx.textAlign = "left";
  ctx.fillText("原图", 8, H - 9);
  ctx.textAlign = "right";
  ctx.fillText("换过天", W - 8, H - 9);
}

export function skyreplacePanel(ws) {
  const source = paintSource();
  const DEMO = { ...normalize({}), strength: 100 };

  return {
    title: "天空替换",
    desc: "把天换成黄昏、蓝调、阴天或星空：只认「从顶上连下来的一整片平坦又偏蓝的亮区」，所以白墙、雪地、浅色屋顶不会被一起换掉。",
    build() {
      let sk = { ...ws.skyreplace };
      let fmt = "jpeg";
      let quality = 0.92;

      const sample = el("canvas.px-pic");
      sample.width = W;
      sample.height = H;

      const strength = slider({
        min: 0,
        max: 100,
        step: 1,
        value: sk.strength,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          sk.strength = v;
          apply();
        },
      });

      const threshold = slider({
        min: 8,
        max: 92,
        step: 1,
        value: sk.threshold,
        format: (v) => (v < 34 ? "只认最亮的" : v > 66 ? "连灰白的天也要" : `${v}%`),
        onInput: (v) => {
          sk.threshold = v;
          apply();
        },
      });

      const feather = slider({
        min: 0,
        max: 100,
        step: 1,
        value: sk.feather,
        format: (v) => (v === 0 ? "硬边" : `${v}%`),
        onInput: (v) => {
          sk.feather = v;
          apply();
        },
      });

      const sun = slider({
        min: 0,
        max: 100,
        step: 1,
        value: sk.sun,
        format: (v) => (v === 0 ? "没太阳" : `${v}%`),
        onInput: (v) => {
          sk.sun = v;
          apply();
        },
      });

      const sunX = slider({
        min: 0,
        max: 100,
        step: 1,
        value: sk.sunX,
        format: (v) => `左 ${v}%`,
        onInput: (v) => {
          sk.sunX = v;
          apply();
        },
      });

      const sunY = slider({
        min: 0,
        max: 100,
        step: 1,
        value: sk.sunY,
        format: (v) => `上 ${v}%`,
        onInput: (v) => {
          sk.sunY = v;
          apply();
        },
      });

      const glow = slider({
        min: 0,
        max: 100,
        step: 1,
        value: sk.glow,
        format: (v) => (v === 0 ? "干净" : `${v}%`),
        onInput: (v) => {
          sk.glow = v;
          apply();
        },
      });

      const detail = slider({
        min: 0,
        max: 100,
        step: 1,
        value: sk.detail,
        format: (v) => (v === 0 ? "完全换掉" : `${v}%`),
        onInput: (v) => {
          sk.detail = v;
          apply();
        },
      });

      const seed = slider({
        min: 1,
        max: 99,
        step: 1,
        value: sk.seed,
        format: (v) => `第 ${v} 张`,
        onInput: (v) => {
          sk.seed = v;
          apply();
        },
      });

      const modeBox = chips(
        MODES.map((m) => [m[0], m[1]]),
        sk.mode,
        (key) => {
          sk.mode = key;
          apply();
        },
      );

      const qualitySlider = slider({
        min: 30,
        max: 95,
        step: 1,
        value: quality * 100,
        format: (v) => `${v}%`,
        onInput: (v) => {
          quality = v / 100;
        },
      });

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      const formatBox = formatSeg(["jpeg", "png", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });

      const info = el("div.stats");

      const exportBtn = primaryBtn("这样导出", () => {
        if (isIdentity(sk)) {
          ws.toast("强度是 0，一点天都没换，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "skyreplace" });
      });

      const resetBtn = ghostBtn("不动", () => {
        Object.assign(sk, { ...DEFAULT, strength: 0 });
        syncSliders();
        ws.skyreplace = { ...sk };
        apply();
      });

      function syncSliders() {
        strength.set(sk.strength);
        threshold.set(sk.threshold);
        feather.set(sk.feather);
        sun.set(sk.sun);
        sunX.set(sk.sunX);
        sunY.set(sk.sunY);
        glow.set(sk.glow);
        detail.set(sk.detail);
        seed.set(sk.seed);
        modeBox.set(sk.mode);
      }

      function syncInfo() {
        paintSample(sample, source, isIdentity(sk) ? DEMO : normalize(sk));
        if (!ws.doc) {
          info.replaceChildren(statRow("尺寸", "还没有图"));
          return;
        }
        const n = normalize(sk);
        const out = ws.doc.source;
        info.replaceChildren(
          statRow("状态", isIdentity(sk) ? "未改动" : `换 ${n.strength}%`),
          statRow("天色", MODES.find((m) => m[0] === n.mode)?.[1] ?? n.mode),
          statRow("太阳", n.sun === 0 ? "不画太阳" : `左 ${n.sunX}% · 上 ${n.sunY}%`),
          statRow("过渡带", n.feather === 0 ? "硬边" : `约 ${Math.round((n.feather / 100) * Math.min(out.width, out.height) * 0.03)} 像素`),
          statRow("输出尺寸", `${out.width} × ${out.height}`),
        );
      }

      function apply() {
        ws.skyreplace = { ...sk };
        syncInfo();
        ws.render();
      }

      function onImage() {
        sk = { ...ws.skyreplace };
        syncSliders();
        syncInfo();
      }

      const offLoad = ws.on("load", onImage);
      const offSelect = ws.on("select", onImage);
      const offHistory = ws.on("history", onImage);

      syncInfo();

      return {
        nodes: [
          group(
            "小样",
            sample,
            hint("左边是原图、右边是换过的。左边那栋白墙和天一样亮，但它有窗格、四周又被地面围着，所以换成右边的样子时它不会被换掉。"),
          ),
          group(
            "天色",
            modeBox,
            hint("四种天色是四套配色加四种光：黄昏带低太阳，蓝调几乎没太阳，阴天整片平光，星空会在天上撒一层星点。"),
          ),
          group(
            "找天",
            field("强度", strength.input, strength.out),
            field("门槛", threshold.input, threshold.out),
            field("过渡", feather.input, feather.out),
            hint("门槛只决定「多亮才算天」，连通和「同一片蓝」是另外两条判据：一块白得发亮但被地面围住的墙，或者蓝得不一样的一块玻璃，都不会被算进来。"),
          ),
          group(
            "太阳",
            field("大小", sun.input, sun.out),
            field("左右", sunX.input, sunX.out),
            field("高低", sunY.input, sunY.out),
            field("光晕", glow.input, glow.out),
            hint("太阳落在天里才有意义，压到地面以下会被地面挡住。光晕是太阳周围那圈散开的光，阴天和星空里它更像一层月色。"),
          ),
          group(
            "细节",
            field("留多少", detail.input, detail.out),
            hint("新天空本身是干净的。留一点原图的明暗起伏，云丝、光束、树影的轮廓会透过来，看着不像贴上去的一张纸。"),
          ),
          group(
            "随机",
            field("第几张", seed.input, seed.out),
            hint("星星的位置和亮度全靠这个号算出来：同一号每次一样，预览和导出对得上。"),
          ),
          group("输出格式", formatBox, qualityField, hint("天空是大片渐变，JPEG 质量低于 80 会出现一圈圈色带，星空里更明显。")),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("换天排在所有调色之前：白平衡、色阶、曲线会作用在换好的天上，这样整张图的光才是一致的。"),
          ),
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

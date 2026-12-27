// 动图 GIF：把多张图当成连续帧写进一个 GIF89a。零 DOM，只吃 ImageData 形状的对象。
// 与 gif.js（单帧）的分工：这里负责多帧、每帧时长、循环与全局色表。

// 不 import gif.js —— 它会静态引 gifenc，把整个编码器拖进主包。
export const GIF_MIME = "image/gif";
// gifenc 放在函数里懒加载：面板是静态 import 本文件的，模块顶层引 gifenc 会把它
// 一起拖进主包（多 12KB gz），而只有真点了「编成动图」才需要它。
let gifencLib = null;
async function loadGifenc() {
  if (!gifencLib) {
    const ns = await import("gifenc");
    // gifenc 的 CJS 与 ESM 导出形态不同，两种都兜住。
    gifencLib = ns.GIFEncoder ? ns : ns.default;
  }
  return gifencLib;
}

export const DEFAULT = {
  delay: 200,
  loop: true,
  maxColors: 256,
};

/** 量化用的采样上限：800×800 的十帧是 640 万像素，全塞给 quantize 会明显卡。 */
const MAX_SAMPLES = 200_000;

function clampColors(n) {
  const v = Math.round(Number(n) || 256);
  return Math.max(2, Math.min(256, v));
}

/**
 * GIF 没有半透明：alpha < 128 归全透明，其余拉满。
 * 不这么做，浏览器会把半透明像素当黑底，整段动图发灰。
 */
function normalize(frame) {
  const { data, width, height } = frame;
  const rgba = new Uint8ClampedArray(data.length);
  let hasAlpha = false;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) {
      hasAlpha = true;
      rgba[i] = rgba[i + 1] = rgba[i + 2] = rgba[i + 3] = 0;
    } else {
      rgba[i] = data[i];
      rgba[i + 1] = data[i + 1];
      rgba[i + 2] = data[i + 2];
      rgba[i + 3] = 255;
    }
  }
  return { rgba, width, height, hasAlpha };
}

/** 从所有帧里等步长取样，拼成一块给 quantize，得到全局色表。 */
function sampleAll(frames) {
  let total = 0;
  for (const f of frames) total += (f.width * f.height) | 0;
  const step = Math.max(1, Math.floor(total / MAX_SAMPLES));
  const count = Math.ceil(total / step);
  const out = new Uint8ClampedArray(count * 4);

  let o = 0;
  for (const f of frames) {
    const px = f.width * f.height;
    for (let p = 0; p < px; p += step) {
      const i = p * 4;
      out[o++] = f.rgba[i];
      out[o++] = f.rgba[i + 1];
      out[o++] = f.rgba[i + 2];
      out[o++] = f.rgba[i + 3];
    }
  }
  // 取样步长会让实际写入少于 count，末尾补黑不影响直方图
  return out;
}

/**
 * @param {Array<{data:Uint8ClampedArray,width:number,height:number}>} frames 至少一帧
 * @param {{delay?:number,loop?:boolean,maxColors?:number}} opts delay 单位毫秒
 * @returns {Promise<Blob>}
 */
export async function encodeAnimatedGif(frames, opts = {}) {
  const o = { ...DEFAULT, ...opts };
  const { GIFEncoder, quantize, applyPalette } = await loadGifenc();
  const list = (Array.isArray(frames) ? frames : []).filter((f) => f && f.width > 0 && f.height > 0);
  if (!list.length) throw new Error("没有可用的帧");

  const norm = list.map(normalize);
  const hasAlpha = norm.some((f) => f.hasAlpha);
  const format = hasAlpha ? "rgba4444" : "rgb565";
  const palette = quantize(sampleAll(norm), clampColors(o.maxColors), {
    format,
    oneBitAlpha: hasAlpha,
  });

  // GIF 的时长单位是 1/100 秒，写 0 会让浏览器自己猜（通常是 100ms）
  const delay = Math.max(2, Math.round((Number(o.delay) || DEFAULT.delay) / 10) * 10);

  const gif = GIFEncoder();
  norm.forEach((f, i) => {
    const index = applyPalette(f.rgba, palette, format);
    gif.writeFrame(index, f.width, f.height, {
      // 首帧写全局色表，后面的帧复用它 —— 每帧各带一张色表会大出一倍
      palette: i === 0 ? palette : undefined,
      delay,
      repeat: o.loop ? 0 : -1,
      transparent: hasAlpha,
      transparentIndex: 0,
      // 2 = 每帧画前清空，否则透明区域会叠上一帧
      dispose: 2,
    });
  });
  gif.finish();

  return new Blob([gif.bytes()], { type: GIF_MIME });
}

// 单帧、多帧 GIF 共用一份透明处理、采样和编码逻辑。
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

// gifenc 的量化和映射从 buffer 起点读到末尾，视图可能只占其中的一段。
function pixels(frame) {
  const { data } = frame;
  return data.byteOffset === 0 && data.byteLength === data.buffer.byteLength
    ? data : new Uint8ClampedArray(data);
}

// 透明像素不参与颜色聚类，单独保留索引 0。低色数下量化器可能把透明和实色合并。
// 跨帧只数不透明像素，从中均匀取样，避免小面积实色或后面的帧被采样步长漏掉。
function sampleOpaque(frames) {
  let total = 0;
  let opaque = 0;
  for (const { data } of frames) {
    total += data.length / 4;
    for (let i = 3; i < data.length; i += 4) if (data[i] >= 128) opaque++;
  }
  const count = Math.min(MAX_SAMPLES, opaque);
  const samples = new Uint8ClampedArray(count * 4);
  let seen = 0;
  let taken = 0;
  let next = 0;
  if (count) {
    for (const { data } of frames) {
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 128 || seen++ !== next) continue;
        const j = taken++ * 4;
        samples[j] = data[i];
        samples[j + 1] = data[i + 1];
        samples[j + 2] = data[i + 2];
        samples[j + 3] = 255;
        next = Math.floor(taken * opaque / count);
      }
    }
  }
  return { samples, hasAlpha: opaque !== total };
}

function repeatCount({ plays, loop }) {
  if (!Number.isFinite(plays)) return loop ? 0 : -1;
  const n = Math.max(0, Math.min(65536, Math.round(plays)));
  // NETSCAPE2.0 记录首次播放后的重复次数。只播一次要省略扩展，0 表示无限循环。
  return n === 0 ? 0 : n === 1 ? -1 : n - 1;
}

/**
 * @param {Array<{data:Uint8ClampedArray,width:number,height:number}>} frames 至少一帧
 * @param {{delay?:number,loop?:boolean,plays?:number,maxColors?:number}} opts delay 单位毫秒
 * @returns {Promise<Blob>}
 */
export async function encodeAnimatedGif(frames, opts = {}) {
  const o = { ...DEFAULT, ...opts };
  const { GIFEncoder, quantize, applyPalette } = await loadGifenc();
  const list = (Array.isArray(frames) ? frames : []).filter((f) => f && f.width > 0 && f.height > 0);
  if (!list.length) throw new Error("没有可用的帧");

  const { width, height } = list[0];
  if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 65535)) throw new Error("GIF 画幅超出范围");
  for (const f of list) {
    if (f.width !== width || f.height !== height) throw new Error("GIF 帧尺寸不一致");
    if (f.data?.length !== width * height * 4) throw new Error("帧数据长度与画幅对不上");
  }

  const { samples, hasAlpha } = sampleOpaque(list);
  const slots = clampColors(o.maxColors) - Number(hasAlpha);
  const colors = samples.length ? quantize(samples, slots, { format: "rgb565" }) : [];
  const palette = hasAlpha ? [[0, 0, 0], ...colors] : colors;
  const delay = Math.max(20, Math.min(655350, Math.round((Number(o.delay) || DEFAULT.delay) / 10) * 10));
  const gif = GIFEncoder();
  list.forEach((f, i) => {
    const index = colors.length ? applyPalette(pixels(f), colors, "rgb565") : new Uint8Array(width * height);
    if (hasAlpha) {
      for (let p = 0; p < index.length; p++) index[p] = f.data[p * 4 + 3] < 128 ? 0 : index[p] + 1;
    }
    gif.writeFrame(index, f.width, f.height, {
      // 首帧写全局色表，后面的帧复用它 —— 每帧各带一张色表会大出一倍
      palette: i === 0 ? palette : undefined,
      delay,
      repeat: repeatCount(o),
      transparent: hasAlpha,
      transparentIndex: 0,
      // 2 = 每帧画前清空，否则透明区域会叠上一帧
      dispose: 2,
    });
  });
  gif.finish();

  return new Blob([gif.bytes()], { type: GIF_MIME });
}

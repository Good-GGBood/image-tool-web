// 编码：Canvas -> Blob。优先 OffscreenCanvas，回落 <canvas>.toBlob。

const MIME = {
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  avif: "image/avif",
  gif: "image/gif",
};

export const EXT = { jpeg: "jpg", png: "png", webp: "webp", avif: "avif", gif: "gif" };

export function makeCanvas(width, height) {
  if (typeof OffscreenCanvas === "function") {
    return new OffscreenCanvas(width, height);
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export function ctx2d(canvas, options = { alpha: true }) {
  const ctx = canvas.getContext("2d", options);
  if (!ctx) throw new Error("当前浏览器不支持 Canvas 2D");
  return ctx;
}

export async function canvasToBlob(canvas, type, quality) {
  const blob = typeof canvas.convertToBlob === "function"
    ? await canvas.convertToBlob({ type, quality })
    : await new Promise(resolve => canvas.toBlob(resolve, type, quality));
  if (!blob?.size) throw new Error("导出失败，可能是尺寸超出浏览器上限");
  // 某些浏览器遇到不支持的格式会返回 PNG，直接保存会让扩展名与内容不符。
  if (type && blob.type !== type) {
    throw new Error("浏览器未能按 " + type + " 编码，请选择其他格式");
  }
  return blob;
}

// WASM 兜底：不支持原生 AVIF 编码的浏览器（Safari 16.3 及更早、老 Firefox），
// 懒加载单线程编码器（wasm ~1.1MB gz），只在用户真的选 AVIF 时才下载。
let wasmAvif = null;
let gifEncode = null;

async function wasmAvifEncode(canvas, quality) {
  if (!wasmAvif) {
    const mod = await import("./avif-wasm.js");
    wasmAvif = mod.default;
  }
  const ctx = ctx2d(canvas);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  // jsquash 的 quality 是 0-100，与 canvas 的 0-1 不同。
  // speed：0-10，越大越快越大体积。6 要 4s，10 只 0.7s 但体积涨 70%，取 8 折中。
  const buf = await wasmAvif(data, { quality: Math.round(clampQuality(quality) * 100), speed: 8 });
  return new Blob([buf], { type: MIME.avif });
}

/**
 * 编码；JPEG 无 alpha，先铺白底。
 * @returns {Promise<Blob>}
 */
export async function encodeCanvas(canvas, { format = "jpeg", quality = 0.85, background = null } = {}) {
  const type = MIME[format] ?? MIME.jpeg;
  const q = format === "png" ? undefined : clampQuality(quality);

  // GIF 没有原生编码器，也没有质量参数，走 gifenc 的量化 + LZW（懒加载，只在真选 GIF 时下载）
  if (format === "gif") {
    if (!gifEncode) {
      const mod = await import("./gif.js");
      gifEncode = mod.encodeGif;
    }
    return gifEncode(canvas);
  }

  if (format === "avif" && !(await supportsType(MIME.avif))) {
    return wasmAvifEncode(canvas, quality);
  }

  if (format !== "jpeg" && !background) return canvasToBlob(canvas, type, q);
  const opaque = flatten(canvas, background);
  try {
    return await canvasToBlob(opaque, type, q);
  } finally {
    opaque.width = opaque.height = 1;
  }
}

function flatten(canvas, background) {
  const tmp = makeCanvas(canvas.width, canvas.height);
  const ctx = ctx2d(tmp);
  ctx.fillStyle = background ?? "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(canvas, 0, 0);
  return tmp;
}

function clampQuality(q) {
  const n = Number(q);
  if (!Number.isFinite(n)) return 0.85;
  // Canvas 编码质量有效区间约 0.3-0.95，再低反而不减体积还会糊
  return Math.min(0.95, Math.max(0.3, n));
}

/** 探测浏览器是否支持某格式编码（原生）。AVIF 有 WASM 兜底，见 supportsFormat。 */
const supportCache = new Map();

async function supportsType(type) {
  if (supportCache.has(type)) return supportCache.get(type);
  let ok = false;
  try {
    const c = makeCanvas(4, 4);
    ctx2d(c); // OffscreenCanvas 必须先拿到 2D 上下文才能 convertToBlob
    const blob = await canvasToBlob(c, type, 0.8);
    ok = blob.type === type;
  } catch {
    ok = false;
  }
  supportCache.set(type, ok);
  return ok;
}

/** 用户视角的"能不能导出这个格式"：原生不支持 AVIF 时还有 WASM 兜底。 */
export async function supportsFormat(format) {
  const type = MIME[format];
  if (!type) return false;
  if (format === "avif") return true;
  // GIF 由 JS 编码器产出，与浏览器能力无关
  if (format === "gif") return true;
  return supportsType(type);
}

/**
 * 目标体积：优先试最高质量。仍未命中时，保留最后一次机会给最低质量。
 * @param {(quality:number)=>Promise<Blob>} encode
 * @param {number} targetBytes
 * @param {{lo?:number,hi?:number,steps?:number,signal?:AbortSignal}} opts
 */
export async function encodeToTarget(encode, targetBytes, { lo = 0.3, hi = 0.95, steps = 6, signal } = {}) {
  if (!Number.isFinite(targetBytes) || targetBytes <= 0 || !Number.isInteger(steps) || steps < 1) {
    throw new RangeError("无效的目标体积或编码次数");
  }
  let best = null;
  let smallest = null;
  let low = lo;
  let high = hi;

  for (let i = 0; i < steps; i++) {
    signal?.throwIfAborted();
    const lastChance = !best && i === steps - 1;
    const q = i === 0 ? hi : lastChance ? lo : (low + high) / 2;
    const blob = await encode(q);
    signal?.throwIfAborted();
    if (blob.size <= targetBytes) {
      best = blob;
      smallest = null;
      low = q;
      if (q === hi || blob.size >= targetBytes * 0.95) break;
    } else {
      if (!best && (!smallest || blob.size < smallest.size)) smallest = blob;
      high = q;
    }
    if (best && high - low < 0.02) break;
  }
  return { blob: best ?? smallest, reached: best !== null };
}

/** PNG / GIF 只编码一次，仍按实际字节数判断是否达标。 */
export async function encodeOutput(canvas, { format, quality, targetBytes, signal }) {
  signal?.throwIfAborted();
  if (!targetBytes || format === "png" || format === "gif") {
    const blob = await encodeCanvas(canvas, { format, quality });
    signal?.throwIfAborted();
    return { blob, reached: !targetBytes || blob.size <= targetBytes };
  }
  // 同一幅 JPEG 只需铺一次白底，避免每次试质量都分配一张全尺寸画布。
  const jpeg = format === "jpeg" ? flatten(canvas) : null;
  try {
    return await encodeToTarget(
      q => jpeg ? canvasToBlob(jpeg, MIME.jpeg, q) : encodeCanvas(canvas, { format, quality: q }),
      targetBytes,
      { steps: format === "avif" ? 3 : 6, signal },
    );
  } finally {
    if (jpeg) jpeg.width = jpeg.height = 1;
  }
}

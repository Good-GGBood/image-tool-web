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

export function ctx2d(canvas) {
  const ctx = canvas.getContext("2d", { alpha: true });
  if (!ctx) throw new Error("当前浏览器不支持 Canvas 2D");
  return ctx;
}

function canvasToBlob(canvas, type, quality) {
  if (typeof canvas.convertToBlob === "function") {
    return canvas.convertToBlob({ type, quality });
  }
  return new Promise((res, rej) => {
    canvas.toBlob(
      (b) => (b ? res(b) : rej(new Error("导出失败，可能是尺寸超出浏览器上限"))),
      type,
      quality,
    );
  });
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

  if (format === "jpeg" || background) {
    const ctx = ctx2d(canvas);
    const tmp = makeCanvas(canvas.width, canvas.height);
    const tctx = ctx2d(tmp);
    tctx.fillStyle = background ?? "#ffffff";
    tctx.fillRect(0, 0, canvas.width, canvas.height);
    tctx.drawImage(canvas, 0, 0);
    void ctx;
    return canvasToBlob(tmp, type, q);
  }
  return canvasToBlob(canvas, type, q);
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
 * 目标体积：二分质量，3-6 次收敛。
 * @param {(quality:number)=>Promise<Blob>} encode
 * @param {number} targetBytes
 * @param {{lo?:number,hi?:number,steps?:number}} opts
 */
export async function encodeToTarget(encode, targetBytes, { lo = 0.3, hi = 0.95, steps = 6 } = {}) {
  let best = null;
  let low = lo;
  let high = hi;

  for (let i = 0; i < steps; i++) {
    const mid = (low + high) / 2;
    const blob = await encode(mid);
    if (!best || (blob.size <= targetBytes && blob.size > (best.size <= targetBytes ? best.size : -1))) {
      best = blob;
    }
    if (blob.size > targetBytes) high = mid;
    else low = mid;

    if (Math.abs(blob.size - targetBytes) / targetBytes < 0.05 && blob.size <= targetBytes) {
      best = blob;
      break;
    }
    if (high - low < 0.02) break;
  }

  // 全部超目标：返回最低质量的
  if (best && best.size > targetBytes) {
    return { blob: best, reached: false };
  }
  return { blob: best, reached: true };
}

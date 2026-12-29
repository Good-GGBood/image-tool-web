// 解码：File/Blob -> ImageBitmap。零 DOM 依赖，可在 Worker 里跑。
// 说明：所有现代浏览器解码时都会按 EXIF Orientation 自动转正
// （createImageBitmap 需 imageOrientation: 'from-image'，<img> 默认 from-image），
// 因此这里不再手写旋转矩阵。

/** 硬上限：超过则拒绝处理 */
export const HARD_MAX_PIXELS = 120e6;

/** 某些系统只提供扩展名。只对缺失或通用 MIME 类型做兜底，最后仍以浏览器解码为准。 */
export function isImageFile(file) {
  const type = (file?.type || "").toLowerCase();
  return type.startsWith("image/") ||
    ((!type || type === "application/octet-stream") &&
      /\.(?:jpe?g|jfif|png|apng|gif|webp|avif|bmp|svg|ico|heic|heif|tiff?)$/i.test(file?.name || ""));
}

function canUseBitmapOptions() {
  // Safari 15 之前的 createImageBitmap 不认 options 对象，会抛错
  if (typeof createImageBitmap !== "function") return false;
  return true;
}

async function viaBitmap(blob, opts) {
  try {
    return await createImageBitmap(blob, opts);
  } catch {
    return await createImageBitmap(blob);
  }
}

async function viaImg(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    if (img.decode) await img.decode();
    else
      await new Promise((res, rej) => {
        img.onload = res;
        img.onerror = () => rej(new Error("图片解码失败"));
      });
    return img;
  } finally {
    // 交给调用方绘制后再释放太麻烦，这里延迟一帧释放，img 已完成解码
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

/**
 * 认出几个"解码失败后值得单独说明"的格式。
 * 只读前 16 字节，认不出就返回 null —— 不要为了错误提示去做格式嗅探器。
 */
async function sniff(blob) {
  const head = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
  const ascii = (from, to) => String.fromCharCode(...head.slice(from, to));
  // HEIC/HEIF：偏移 4 是 "ftyp"，主品牌 heic / heix / mif1 / hevc
  if (head.length >= 12 && ascii(4, 8) === "ftyp") {
    const brand = ascii(8, 12);
    if (brand === "heic" || brand === "heix" || brand === "mif1" || brand === "hevc") return "heic";
  }
  return null;
}

/**
 * @param {Blob} blob
 * @returns {Promise<{source: ImageBitmap|HTMLImageElement, width:number, height:number}>}
 */
export async function decodeImage(blob) {
  if (!(blob instanceof Blob)) throw new Error("不是有效的图片文件");

  const useBitmap = canUseBitmapOptions();
  let source;
  try {
    source = useBitmap ? await viaBitmap(blob, { imageOrientation: "from-image" }) : await viaImg(blob);
  } catch {
    // 浏览器抛的是英文原文（The source image could not be decoded.），这里统一成中文。
    // HEIC 单说：它太常见（iPhone 默认格式），而"文件可能已损坏"会让人以为照片坏了。
    if (await sniff(blob).catch(() => null) === "heic") {
      throw new Error("这是 iPhone 的 HEIC 格式，当前浏览器解不了；在手机「设置 → 相机 → 格式」改成「兼容性最佳」再拍，或先导出成 JPG");
    }
    throw new Error("这张图解码失败，文件可能已损坏，或者是浏览器不支持的格式");
  }

  const width = source.width || source.naturalWidth || 0;
  const height = source.height || source.naturalHeight || 0;
  try {
    checkPixels(width, height);
  } catch (error) {
    releaseSource(source);
    throw error;
  }

  return { source, width, height };
}

export function releaseSource(source) {
  if (!source) return;
  if (typeof source.close === "function") source.close();
}

/** 像素数 -> 人类可读，用于提示 */
function megapixels(w, h) {
  return (w * h) / 1e6;
}

export function checkPixels(w, h) {
  if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w < 1 || h < 1) {
    throw new Error("无法读取图片尺寸，文件可能已损坏");
  }
  const mp = megapixels(w, h);
  if (mp > HARD_MAX_PIXELS / 1e6) {
    throw new Error(`图片尺寸过大（${Math.round(mp)}MP），请先降到 ${HARD_MAX_PIXELS / 1e6}MP 以内`);
  }
  return mp;
}

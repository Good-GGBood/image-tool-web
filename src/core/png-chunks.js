// 静态 PNG 和 APNG 共用的块写入器。输出按真实负载分配，调色板、帧头和滤波开销均不限于固定余量。
export const SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function u32(value) {
  const data = new Uint8Array(4);
  new DataView(data.buffer).setUint32(0, value);
  return data;
}

export function makeChunk(type, body, prefix = null) {
  const data = body instanceof Uint8Array ? body : new Uint8Array(body);
  const length = data.length + (prefix?.length ?? 0);
  const out = new Uint8Array(12 + length);
  const view = new DataView(out.buffer);
  view.setUint32(0, length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  if (prefix) out.set(prefix, 8);
  out.set(data, 8 + (prefix?.length ?? 0));
  view.setUint32(8 + length, crc32(out.subarray(4, 8 + length)));
  return out;
}

function control(frame, sequence, delay) {
  const body = new Uint8Array(26);
  const view = new DataView(body.buffer);
  const { width, height, x, y } = frame.rect;
  [sequence, width, height, x, y].forEach((value, i) => view.setUint32(i * 4, value));
  view.setUint16(20, delay);
  view.setUint16(22, 1000);
  body[24] = frame.dispose;
  body[25] = frame.blend;
  return makeChunk("fcTL", body);
}

function pixels(frame) {
  const { data } = frame;
  if (data.byteOffset === 0 && data.byteLength === data.buffer.byteLength) return data.buffer;
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
}

// upng-js 2.1.0 的 encode 只预留 RGBA 长度 + 100 字节，可能静默截断。
// 复用锁定版本的量化、滤波和压缩，容器各块按实际长度写入。
export async function packPng(images, { colors = 0, delay = 200, plays = 0, trueColor = false } = {}) {
  const mod = await import("upng-js");
  const { encode } = mod.default ?? mod;
  const { width, height } = images[0];
  const animated = images.length > 1;
  let compressed;
  if (animated && colors === 0) {
    // 无损动图每帧独立写入 RGBA，透明像素直接覆盖前帧。复用滤波缓冲。
    const stride = width * 4;
    const temp = new Uint8Array((stride + 1) * height);
    compressed = {
      depth: 8, ctype: 6,
      frames: images.map(image => ({
        rect: { width, height, x: 0, y: 0 }, dispose: 0, blend: 0,
        cimg: encode._filterZero(image.data, height, 4, stride, temp),
      })),
    };
  } else {
    compressed = encode.compressPNG(images.map(pixels), width, height, colors, trueColor || animated);
  }

  const { depth, ctype, plte, gotAlpha, frames } = compressed;
  const header = new Uint8Array(13);
  header.set(u32(width));
  header.set(u32(height), 4);
  header[8] = depth;
  header[9] = ctype;
  const parts = [SIGNATURE, makeChunk("IHDR", header), makeChunk("sRGB", [1])];
  if (animated) parts.push(makeChunk("acTL", [...u32(frames.length), ...u32(plays)]));
  if (ctype === 3) {
    const palette = new Uint8Array(3 * plte.length);
    plte.forEach((color, i) => palette.set([color, color >>> 8, color >>> 16], i * 3));
    parts.push(makeChunk("PLTE", palette));
    if (gotAlpha) parts.push(makeChunk("tRNS", plte.map(color => color >>> 24)));
  }
  let seq = 0;
  for (const [i, frame] of frames.entries()) {
    if (animated) parts.push(control(frame, seq++, delay));
    parts.push(i === 0 ? makeChunk("IDAT", frame.cimg) : makeChunk("fdAT", frame.cimg, u32(seq++)));
  }
  parts.push(makeChunk("IEND", []));
  return new Blob(parts, { type: "image/png" });
}

// 盲水印：把一段文字藏进像素最不重要的那几个位里，画面上一点也看不出来，
// 但拿这张 PNG 回来就能读出来 —— 给作品打一行看不见的署名。
//
// 它改的是最低位：RGB 每个通道的 1 号位（值 1）挪一格，颜色只差 1/255，
// 人眼分辨不出、直方图上看不见，但文件一旦有损重编码就全没了。所以只支持 PNG。
//
// 三个必须说清的设计：
//   1. 位序要打散。按「第 1 位、第 2 位、第 3 位…」顺序写，肉眼看不出来，
//      但任何人把通道值减去偶数都能看见一段有规律的 0/1。所以按 seed 生成一个
//      步长与像素数互质的走位，把位摊到整幅图上 —— 不互质会绕回起点，覆盖不全。
//   2. 头部自带魔数、长度和校验。没有魔数，随便一张图也能读出一串乱码；
//      没有校验，位被改过一半时照样"读出"一段看似正常的文字。
//   3. 容量必须事前算清楚并如实报出来。写不下就一个字都不写，不要写一半。

const ENCODER = new TextEncoder();
const DECODER = new TextDecoder("utf-8", { fatal: true });

export const DEFAULT = { text: "", planes: 1, seed: 7 };

export const MIN_PLANES = 1;
export const MAX_PLANES = 3;
export const MAX_SEED = 9999;
export const MAX_TEXT_BYTES = 65535;

/** 魔数 + 16 位长度 + 32 位校验。 */
export const HEADER_BITS = 80;
export const MAGIC = 0x494d4731; // "IMG1"

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function num(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts) {
  const o = opts ?? {};
  const text = typeof o.text === "string" ? o.text : o.text == null ? "" : String(o.text);
  return {
    text,
    planes: clamp(Math.round(num(o.planes, DEFAULT.planes)), MIN_PLANES, MAX_PLANES),
    seed: clamp(Math.round(num(o.seed, DEFAULT.seed)), 0, MAX_SEED),
  };
}

export function isIdentity(opts) {
  return normalize(opts).text.length === 0;
}

/** 一张图最多能藏多少字节。 */
export function capacityOf(width, height, planes) {
  const p = clamp(Math.round(num(planes, 1)), MIN_PLANES, MAX_PLANES);
  const bits = Math.max(0, width * height * 3 * p - HEADER_BITS);
  return Math.floor(bits / 8);
}

/** FNV-1a 32 位：够快，够把「位被改坏」这件事认出来。 */
export function checksum(bytes) {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function byteLengthOf(text) {
  return ENCODER.encode(typeof text === "string" ? text : String(text ?? "")).length;
}

function gcd(a, b) {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

/**
 * 走位：返回一个把 0..total-1 走一遍的顺序，total 是**像素总数**而不是这次要写的位有多少。
 *
 * 这一条是被 bug 逼出来的：走位若按「这次要写多少位」算，读的时候就必须先知道长度才能
 * 复现同样的走位，而长度本身正藏在走位里 —— 循环依赖。按像素总数算，读写两边一开始就
 * 知道这个数，头部和正文落在同一套位置上。
 *
 * 步长与 total 互质时 `(start + j * step) % total` 恰好遍历全部下标；不互质就在小圈子里
 * 打转，剩下的像素永远轮不到 —— 容量看着够，实际写不满。
 */
export function walkOf(total, seed, data = null, limit = total) {
  const order = new Int32Array(Math.max(0, Math.min(limit, total)));
  if (total <= 0) return order;
  const s = Math.round(num(seed, DEFAULT.seed));
  let step = 1 + (((s % total) + total) % total);
  while (gcd(step, total) !== 1) step += 1;
  let at = ((s % total) + total) % total;
  let used = 0;
  for (let j = 0; j < total && used < order.length; j++) {
    // Canvas 预乘透明度会舍入 RGB。只用全不透明像素，跳过的点不改变后续步长。
    if (!data || data[at * 4 + 3] === 255) order[used++] = at;
    at = (at + step) % total;
  }
  return order.subarray(0, used);
}

// 长度字段只有 16 位，大图也不必为每一个像素分配索引。
function slots(data, pixels, { planes, seed }) {
  const limit = Math.ceil((HEADER_BITS + MAX_TEXT_BYTES * 8) / (3 * planes));
  const order = walkOf(pixels, seed, data, limit);
  const capacity = Math.min(MAX_TEXT_BYTES, capacityOf(order.length, 1, planes));
  return { order, capacity };
}

function headerBits(length, crc) {
  const bits = new Uint8Array(HEADER_BITS);
  let k = 0;
  for (let i = 31; i >= 0; i--) bits[k++] = (MAGIC >>> i) & 1;
  for (let i = 15; i >= 0; i--) bits[k++] = (length >>> i) & 1;
  for (let i = 31; i >= 0; i--) bits[k++] = (crc >>> i) & 1;
  return bits;
}

/** 第 slot 个位落在哪个像素、哪个通道、第几个位平面。 */
function slotAt(slot, order, planes) {
  const per = 3 * planes;
  const pixel = order[Math.floor(slot / per)];
  const channel = slot % 3;
  const plane = Math.floor(slot / 3) % planes;
  return pixel * 4 + channel;
}

function putBit(data, index, plane, bit) {
  const mask = 1 << plane;
  if (bit) data[index] |= mask;
  else data[index] &= ~mask & 0xff;
}

function getBit(data, index, plane) {
  return (data[index] >> plane) & 1;
}

/**
 * 把文字写进像素最低位。
 * @returns {{ok:boolean,status:string,capacity:number,used:number,pixels:number}}
 *   status: empty / toolong / over / ok
 */
export function embed(data, width, height, opts) {
  const o = normalize(opts);
  const { order, capacity } = slots(data, width * height, o);
  if (!o.text) return { ok: false, status: "empty", capacity, used: 0, pixels: 0 };
  const bytes = ENCODER.encode(o.text);
  if (bytes.length > MAX_TEXT_BYTES) return { ok: false, status: "toolong", capacity, used: bytes.length, pixels: 0 };
  if (bytes.length > capacity) return { ok: false, status: "over", capacity, used: bytes.length, pixels: 0 };

  const head = headerBits(bytes.length, checksum(bytes));
  const per = 3 * o.planes;
  const count = Math.ceil((HEADER_BITS + bytes.length * 8) / per);

  let slot = 0;
  for (let i = 0; i < HEADER_BITS; i++) {
    putBit(data, slotAt(slot, order, o.planes), Math.floor(slot / 3) % o.planes, head[i]);
    slot++;
  }
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    for (let k = 7; k >= 0; k--) {
      putBit(data, slotAt(slot, order, o.planes), Math.floor(slot / 3) % o.planes, (b >> k) & 1);
      slot++;
    }
  }
  return { ok: true, status: "ok", capacity, used: bytes.length, pixels: count };
}

/**
 * 从像素最低位读回文字。
 * @returns {{status:string,text:string,length:number,capacity:number}}
 *   status: empty（图太小）/ nomagic（这张图里没有藏字）/ short（位不够）/ badcrc（校验不过）/ ok
 */
export function extract(data, width, height, opts) {
  const o = normalize(opts);
  const pixels = width * height;
  const current = slots(data, pixels, o);
  const result = readSlots(data, o, current);
  if (result.status === "ok") return result;
  // 兼容旧版：带透明区的旧图也有可能恰好保留了全部位。校验通过才接受。
  const legacy = slots(null, pixels, o);
  if (current.order.some((v, i) => legacy.order[i] !== v) || current.order.length !== legacy.order.length) {
    const old = readSlots(data, o, legacy);
    if (old.status === "ok") return { ...old, capacity: current.capacity };
  }
  return result;
}

function readSlots(data, o, { order, capacity }) {
  if (capacity < 1) return { status: "empty", text: "", length: 0, capacity };
  const head = new Uint8Array(HEADER_BITS);
  for (let slot = 0; slot < HEADER_BITS; slot++) {
    head[slot] = getBit(data, slotAt(slot, order, o.planes), Math.floor(slot / 3) % o.planes);
  }
  let magic = 0;
  for (let i = 0; i < 32; i++) magic = ((magic << 1) | head[i]) >>> 0;
  if (magic !== MAGIC) return { status: "nomagic", text: "", length: 0, capacity };

  let length = 0;
  for (let i = 32; i < 48; i++) length = ((length << 1) | head[i]) >>> 0;
  let crc = 0;
  for (let i = 48; i < 80; i++) crc = ((crc << 1) | head[i]) >>> 0;

  if (length === 0 || length > MAX_TEXT_BYTES) return { status: "short", text: "", length, capacity };
  if (length > capacity) return { status: "short", text: "", length, capacity };

  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i++) {
    let b = 0;
    for (let k = 0; k < 8; k++) {
      const slot = HEADER_BITS + i * 8 + k;
      b = (b << 1) | getBit(data, slotAt(slot, order, o.planes), Math.floor(slot / 3) % o.planes);
    }
    bytes[i] = b;
  }
  if (checksum(bytes) !== crc) return { status: "badcrc", text: "", length, capacity };
  let text = "";
  try {
    text = DECODER.decode(bytes);
  } catch {
    return { status: "badcrc", text: "", length, capacity };
  }
  return { status: "ok", text, length, capacity };
}

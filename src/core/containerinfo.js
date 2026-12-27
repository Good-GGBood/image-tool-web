// WebP / AVIF 容器体检：只读容器结构，不解像素。
//
// 跟前面两项是一套：jpeginfo 读 JPEG 的段、pnginfo 读 PNG 的块、这个读 WebP 的 RIFF 块与
// AVIF 的 ISOBMFF 盒。三种格式的问题都藏在结构里，而结构只有几 KB：
//   WebP：有损还是无损（VP8 / VP8L）、画布多大、带不带 alpha、几帧、ICC/EXIF/XMP 吃掉多少
//   AVIF：主品牌是什么、位深几位、色度怎么采样、有没有 alpha 辅助轨、元数据在哪、mdat 多大
//
// 三个必须说清的事：
//   1. WebP 的 RIFF 块长度必须**偶数字节对齐**（奇数长度后面补一个 0），不按这个走会整串错位。
//   2. AVIF 是盒中盒：`meta` 是 FullBox（前面多 4 字节 version/flags），其他容器盒直接开始。
//      把 `meta` 当普通容器解析，第一个盒的长度就会读到 version/flags 上去。
//   3. 位深/色度采样是从 `av1C` 的 4 个字节里按位读的，不是猜的；没有 av1C 就不报这两项。
//
// 零 DOM、零依赖。

/* ============================== WebP（RIFF） ============================== */

/** libwebp mux 里的 VP8X 标志位 */
export const WEBP_FLAGS = {
  ICCP: 0x20,
  ALPHA: 0x10,
  EXIF: 0x08,
  XMP: 0x04,
  ANIM: 0x02,
};

const le16 = (b, at) => b[at] | (b[at + 1] << 8);
const le24 = (b, at) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
const le32 = (b, at) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;

const fourcc = (b, at) => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);

/** VP8（有损）的帧头：3 字节 frame tag 之后是 0x9d 0x01 0x2a，再往后 2+2 字节宽高（各 14 位） */
function vp8Size(p, at, end) {
  if (at + 10 > end) return null;
  if (p[at + 3] !== 0x9d || p[at + 4] !== 0x01 || p[at + 5] !== 0x2a) return null;
  return { width: le16(p, at + 6) & 0x3fff, height: le16(p, at + 8) & 0x3fff };
}

/** VP8L（无损）：0x2f 签名后 4 字节里塞着 宽-1 / 高-1 / alpha / 版本 */
function vp8lSize(p, at, end) {
  if (at + 5 > end || p[at] !== 0x2f) return null;
  const bits = le32(p, at + 1);
  return {
    width: (bits & 0x3fff) + 1,
    height: ((bits >>> 14) & 0x3fff) + 1,
    alpha: (bits >>> 28) & 1,
  };
}

/**
 * 体检一份 WebP。
 * @param {Uint8Array} b
 */
export function inspectWebp(b) {
  const out = {
    isWebp: false,
    variant: "未知",
    width: 0,
    height: 0,
    alpha: false,
    animated: false,
    frames: 0,
    loop: 0,
    hasIcc: false,
    hasExif: false,
    hasXmp: false,
    chunks: [],
    imageBytes: 0,
    metaBytes: 0,
    bytes: b ? b.length : 0,
    truncated: false,
    error: null,
    verdict: [],
  };
  if (!b || b.length < 12) {
    out.error = "太短，不是 WebP";
    return out;
  }
  if (fourcc(b, 0) !== "RIFF" || fourcc(b, 8) !== "WEBP") {
    out.error = "不是 WebP：RIFF/WEBP 头对不上";
    return out;
  }
  out.isWebp = true;
  const riffSize = le32(b, 4) + 8;
  if (riffSize > b.length) out.truncated = true;

  const end = Math.min(b.length, riffSize || b.length);
  let sawExtended = false;
  let at = 12;
  const anmf = [];
  while (at + 8 <= end) {
    const type = fourcc(b, at);
    const size = le32(b, at + 4);
    const body = at + 8;
    if (body + size > end) {
      out.truncated = true;
      break;
    }
    out.chunks.push({ type, size });
    if (type === "VP8 ") {
      out.variant = "有损（VP8）";
      out.imageBytes += size;
      const dim = vp8Size(b, body, body + size);
      if (dim) {
        out.width = dim.width;
        out.height = dim.height;
      }
    } else if (type === "VP8L") {
      out.variant = "无损（VP8L）";
      out.imageBytes += size;
      const dim = vp8lSize(b, body, body + size);
      if (dim) {
        out.width = dim.width;
        out.height = dim.height;
        if (dim.alpha) out.alpha = true;
      }
    } else if (type === "VP8X") {
      sawExtended = true;
      out.variant = "扩展（VP8X）";
      const flags = b[body];
      out.hasIcc = !!(flags & WEBP_FLAGS.ICCP);
      out.alpha = out.alpha || !!(flags & WEBP_FLAGS.ALPHA);
      out.hasExif = !!(flags & WEBP_FLAGS.EXIF);
      out.hasXmp = !!(flags & WEBP_FLAGS.XMP);
      out.animated = !!(flags & WEBP_FLAGS.ANIM);
      if (body + 10 <= end) {
        out.width = le24(b, body + 4) + 1;
        out.height = le24(b, body + 7) + 1;
      }
    } else if (type === "ALPH") {
      out.alpha = true;
      out.imageBytes += size;
    } else if (type === "ANIM") {
      out.animated = true;
      if (body + 6 <= end) out.loop = le16(b, body + 4);
    } else if (type === "ANMF") {
      out.frames += 1;
      anmf.push(size);
      out.imageBytes += size;
    } else if (type === "ICCP" || type === "EXIF" || type === "XMP ") {
      out.metaBytes += size;
    }
    // RIFF 块必须偶数字节对齐
    at = body + size + (size & 1);
  }

  // 有 VP8X 时，真正决定画质的是后面的 VP8/VP8L；变体名要把两层都说出来
  if (sawExtended) {
    if (out.chunks.some((c) => c.type === "VP8L")) out.variant = "扩展 + 无损";
    else if (out.chunks.some((c) => c.type === "VP8 ")) out.variant = "扩展 + 有损";
    else out.variant = "扩展（VP8X）";
  }
  if (!out.frames && out.animated) out.frames = 1;

  if (out.truncated) out.verdict.push("RIFF 长度与实际字节数对不上：文件可能被截断。");
  if (out.variant.startsWith("无损")) out.verdict.push("无损 WebP：像素一点没丢，体积通常比同画面的 PNG 小两三成。");
  if (out.variant.startsWith("有损")) out.verdict.push("有损 WebP：像 JPEG 一样丢了高频细节，肉眼在小图上通常看不出来。");
  if (out.animated) out.verdict.push(`这是动图 WebP：${out.frames} 帧，循环 ${out.loop || "无限"} 次。`);
  if (out.alpha) out.verdict.push("带 alpha：透明通道单独存（ALPH 块或 VP8L 内嵌）。");
  // 只在图像数据足够大时才算这笔账：几百字节的小图上「元数据更大」是噪声，不是结论
  if (out.imageBytes >= 4096 && out.metaBytes > out.imageBytes / 4) {
    out.verdict.push(`元数据 ${out.metaBytes} B，占了图像数据（${out.imageBytes} B）的四分之一以上：删掉能明显瘦身。`);
  }
  if (!out.verdict.length) out.verdict.push("结构正常：RIFF 头与块长度自洽，没有多余数据。");
  return out;
}

/* ============================== AVIF（ISOBMFF） ============================== */

/** 这些盒是容器：内容直接就是子盒 */
const CONTAINERS = new Set([
  "moov", "trak", "mdia", "minf", "stbl", "edts", "dinf", "mvex", "moof", "traf",
  "iprp", "ipco", "sinf", "schi", "iref", "grpl",
]);

const be32 = (b, at) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const be16 = (b, at) => (b[at] << 8) | b[at + 1];

/** 走一段字节里的盒子 */
function boxes(b, start, end) {
  const list = [];
  let at = start;
  while (at + 8 <= end) {
    let size = be32(b, at);
    const type = fourcc(b, at + 4);
    let head = 8;
    if (size === 1) {
      // 64 位 largesize
      if (at + 16 > end) break;
      size = be32(b, at + 8) * 0x100000000 + be32(b, at + 12);
      head = 16;
    } else if (size === 0) {
      size = end - at; // 一直到末尾
    }
    if (size < head || at + size > end) {
      list.push({ type, size: end - at, head, broken: true });
      break;
    }
    list.push({ type, size, head, start: at + head, end: at + size });
    at += size;
  }
  return list;
}

/** 递归收集，只下探已知容器盒；meta 是 FullBox，要跳过 4 字节 version/flags */
function walk(b, list, out, depth) {
  for (const box of list) {
    out.push({ type: box.type, size: box.size, depth });
    if (box.broken || depth > 6) continue;
    if (box.type === "meta") {
      walk(b, boxes(b, box.start + 4, box.end), out, depth + 1);
    } else if (CONTAINERS.has(box.type)) {
      walk(b, boxes(b, box.start, box.end), out, depth + 1);
    }
  }
}

/** av1C：第 2 字节高位是 seq_profile/level，第 3 字节里有 high_bitdepth / twelve_bit / 色度采样 */
function readAv1C(b, at, end) {
  if (at + 4 > end) return null;
  const b1 = b[at + 1];
  const b2 = b[at + 2];
  const profile = b1 >> 5;
  const highBitDepth = (b2 >> 6) & 1;
  const twelveBit = (b2 >> 5) & 1;
  const monochrome = (b2 >> 4) & 1;
  const subX = (b2 >> 3) & 1;
  const subY = (b2 >> 2) & 1;
  const depth = highBitDepth ? (twelveBit ? 12 : 10) : 8;
  const chroma = monochrome ? "单色" : subX && subY ? "4:2:0" : subX ? "4:2:2" : "4:4:4";
  return { profile, depth, chroma, level: b1 & 0x1f };
}

/** iinf 里的 infe：拿条目类型，用来判断有没有 Exif / XMP */
function readItemTypes(b, list, out) {
  for (const box of list) {
    if (box.broken) continue;
    if (box.type === "iinf") {
      const kids = boxes(b, box.start + 6, box.end); // version(1)+flags(3)+entry_count(2)
      for (const infe of kids) {
        if (infe.type !== "infe" || infe.broken) continue;
        const version = b[infe.start];
        const at = infe.start + 4 + (version >= 3 ? 4 : 2) + 2; // version/flags + item_ID + protection
        if (at + 4 <= infe.end) out.itemTypes.push(fourcc(b, at));
      }
    } else if (CONTAINERS.has(box.type) || box.type === "meta") {
      const inner = box.type === "meta" ? boxes(b, box.start + 4, box.end) : boxes(b, box.start, box.end);
      readItemTypes(b, inner, out);
    }
  }
}

/**
 * 体检一份 AVIF / HEIC（ISOBMFF）。
 * @param {Uint8Array} b
 */
export function inspectAvif(b) {
  const out = {
    isAvif: false,
    brand: "",
    brands: [],
    sequence: false,
    width: 0,
    height: 0,
    depth: 0,
    chroma: "",
    profile: -1,
    hasAlpha: false,
    hasExif: false,
    hasXmp: false,
    itemTypes: [],
    boxes: [],
    mdatBytes: 0,
    metaBytes: 0,
    bytes: b ? b.length : 0,
    truncated: false,
    error: null,
    verdict: [],
  };
  if (!b || b.length < 12) {
    out.error = "太短，不是 AVIF";
    return out;
  }
  const top = boxes(b, 0, b.length);
  const ftyp = top.find((x) => x.type === "ftyp");
  if (!ftyp || ftyp.broken) {
    out.error = "没有 ftyp 盒：不是 ISOBMFF 容器";
    return out;
  }
  out.brand = fourcc(b, ftyp.start);
  for (let at = ftyp.start + 8; at + 4 <= ftyp.end; at += 4) out.brands.push(fourcc(b, at));
  if (!["avif", "avis", "mif1", "msf1", "heic", "heix", "hevc"].includes(out.brand)) {
    out.error = `不认识的主品牌 ${out.brand}`;
    return out;
  }
  out.isAvif = true;
  out.sequence = out.brand === "avis" || top.some((x) => x.type === "moov");

  walk(b, top, out.boxes, 0);
  for (const box of out.boxes) {
    if (box.type === "mdat") out.mdatBytes += box.size;
    if (box.type === "meta") out.metaBytes += box.size;
  }

  // ispe：图像空间尺寸（多个时取第一个，通常是主图）
  const findBox = (type) => {
    const stack = top.slice();
    while (stack.length) {
      const box = stack.shift();
      if (box.broken) continue;
      if (box.type === type) return box;
      if (box.type === "meta") stack.push(...boxes(b, box.start + 4, box.end));
      else if (CONTAINERS.has(box.type)) stack.push(...boxes(b, box.start, box.end));
    }
    return null;
  };

  const ispe = findBox("ispe");
  if (ispe && ispe.start + 12 <= ispe.end) {
    out.width = be32(b, ispe.start + 4);
    out.height = be32(b, ispe.start + 8);
  }
  const av1c = findBox("av1C");
  const cfg = av1c ? readAv1C(b, av1c.start, av1c.end) : null;
  if (cfg) {
    out.depth = cfg.depth;
    out.chroma = cfg.chroma;
    out.profile = cfg.profile;
  }
  if (findBox("auxC")) out.hasAlpha = true;
  readItemTypes(b, top, out);
  out.hasExif = out.itemTypes.includes("Exif");
  out.hasXmp = out.itemTypes.includes("mime");

  if (!top.some((x) => x.type === "mdat")) out.truncated = true;
  if (out.truncated) out.verdict.push("没有 mdat：文件里没有图像数据，可能被截断。");
  if (out.brand === "heic" || out.brand === "heix") out.verdict.push("主品牌是 HEIC：这是 iPhone 的容器，不是 AVIF，浏览器支持面窄得多。");
  else if (out.sequence) out.verdict.push("这是 AVIF 序列（avis）：容器里装着多帧。");
  else out.verdict.push(`静态 AVIF（主品牌 ${out.brand}），兼容品牌 ${out.brands.slice(0, 4).join(" / ")}。`);
  if (cfg) {
    out.verdict.push(`${out.depth} 位 · ${out.chroma} · AV1 profile ${out.profile}：位深越高，渐变越不容易断层，体积也越大。`);
  }
  if (out.hasAlpha) out.verdict.push("带 alpha 辅助轨（auxC）。");
  if (out.hasExif) out.verdict.push("容器里有 Exif 条目。");
  if (out.hasXmp) out.verdict.push("容器里有 XMP 条目（mime 类型）。");
  if (out.mdatBytes >= 4096 && out.metaBytes > out.mdatBytes) {
    out.verdict.push(`元数据盒（${out.metaBytes} B）比图像数据（${out.mdatBytes} B）还大。`);
  }
  return out;
}

/* ============================== 分派 ============================== */

/**
 * 认格式并体检。
 * @param {Uint8Array|ArrayBuffer} input
 */
export function inspectContainer(input) {
  const b = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (b.length >= 12 && fourcc(b, 0) === "RIFF" && fourcc(b, 8) === "WEBP") {
    return { kind: "webp", ...inspectWebp(b) };
  }
  if (b.length >= 12 && fourcc(b, 4) === "ftyp") {
    return { kind: "avif", ...inspectAvif(b) };
  }
  return {
    kind: "other",
    isWebp: false,
    isAvif: false,
    bytes: b.length,
    error: "既不是 WebP（RIFF/WEBP）也不是 AVIF（ISOBMFF/ftyp）",
    verdict: ["这不是 WebP 或 AVIF：JPEG 看「JPEG 体检」，PNG 看「PNG 体检」。"],
  };
}

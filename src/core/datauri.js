// 内嵌数据：把图片字节编成 data URI，或者反过来把 data URI 拆回字节。
// 纯字符串运算，不碰 canvas，Node 里能直接测。

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_INDEX = (() => {
  const map = new Int16Array(128).fill(-1);
  for (let i = 0; i < B64.length; i += 1) map[B64.charCodeAt(i)] = i;
  return map;
})();

/** 一次吃 24KB 输入，避免 String.fromCharCode 拼接大数组时爆栈 */
const CHUNK = 3 * 8192;

export const MIMES = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
};

export const KINDS = [
  ["img", "<img> 标签"],
  ["css", "CSS 背景"],
  ["js", "JS 字符串"],
  ["md", "Markdown"],
];

/** 占位图（LQIP）的推荐参数：够小才敢塞进 HTML，糊到看不出细节但能看出构图 */
export const LQIP = { width: 24, format: "jpeg", quality: 0.42 };

export const DEFAULT = {
  kind: "img",
  format: "webp",
  quality: 0.85,
  width: 0,
  alt: "",
};

export function base64From(bytes) {
  const len = bytes.length;
  if (!len) return "";
  const full = len - (len % 3);
  const parts = [];
  let i = 0;
  while (i < full) {
    const end = Math.min(full, i + CHUNK);
    let out = "";
    for (; i + 3 <= end; i += 3) {
      const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
      out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63];
    }
    parts.push(out);
  }
  const rest = len - full;
  if (rest === 1) {
    const n = bytes[full] << 16;
    parts.push(`${B64[(n >> 18) & 63]}${B64[(n >> 12) & 63]}==`);
  } else if (rest === 2) {
    const n = (bytes[full] << 16) | (bytes[full + 1] << 8);
    parts.push(`${B64[(n >> 18) & 63]}${B64[(n >> 12) & 63]}${B64[(n >> 6) & 63]}=`);
  }
  return parts.join("");
}

/** 反向：忽略所有空白与填充号，遇到非法字符直接返回 null */
export function bytesFromBase64(text) {
  if (typeof text !== "string") return null;
  const clean = text.replace(/\s+/g, "").replace(/=+$/, "");
  // 空串是合法的空数据（0 字节），跟「这段不是 base64」是两回事
  if (!clean) return new Uint8Array(0);
  if (/[^A-Za-z0-9+/]/.test(clean)) return null;
  if (clean.length % 4 === 1) return null;
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i += 1) {
    const v = B64_INDEX[clean.charCodeAt(i)];
    if (v < 0) return null;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o] = (acc >> bits) & 255;
      o += 1;
    }
  }
  return o === out.length ? out : out.subarray(0, o);
}

export function dataUriOf(bytes, format) {
  const mime = MIMES[format] ?? MIMES.png;
  return `data:${mime};base64,${base64From(bytes)}`;
}

/** `data:image/png;base64,AAA` → { mime, base64, bytes }；不是 data URI 就给 null */
export function parseDataUri(uri) {
  if (typeof uri !== "string") return null;
  const m = /^data:([\w.+-]+\/[\w.+-]+)?(?:;[^,;]*)*;base64,([\s\S]*)$/.exec(uri.trim());
  if (!m) return null;
  const base64 = m[2];
  const bytes = bytesFromBase64(base64);
  if (!bytes || !bytes.length) return null;
  return { mime: m[1] ?? "text/plain", base64, bytes };
}

/** data URI 是 ASCII，字符数就是字节数 */
export function uriBytes(uri) {
  return typeof uri === "string" ? uri.length : 0;
}

/** 内嵌比原图大多少：base64 本身吃 4/3，再加 `data:...;base64,` 那截前缀 */
export function overheadOf(rawBytes, uri) {
  if (!rawBytes || rawBytes < 1) return 0;
  return uriBytes(uri) / rawBytes;
}

function escapeAttr(text) {
  return String(text).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** 四种贴法：同样的 URI，套不同的壳 */
export function snippetOf(uri, kind = "img", { alt = "", name = "img" } = {}) {
  if (typeof uri !== "string" || !uri) return "";
  const label = escapeAttr(alt || name || "img");
  if (kind === "css") return `background-image: url("${uri}");`;
  if (kind === "js") return `const ${/^[A-Za-z_$][\w$]*$/.test(name) ? name : "img"} = "${uri}";`;
  if (kind === "md") return `![${alt || name || "img"}](${uri})`;
  return `<img src="${uri}" alt="${label}">`;
}

/** 给了原图尺寸就能算出「这张图内嵌进页面要多吃多少流量」 */
export function reportOf({ rawBytes = 0, uri = "", width = 0, height = 0 } = {}) {
  const uriLen = uriBytes(uri);
  return {
    rawBytes,
    uriBytes: uriLen,
    chars: uriLen,
    ratio: overheadOf(rawBytes, uri),
    pixels: width > 0 && height > 0 ? width * height : 0,
  };
}

// 二维码：字节模式编码 + Reed–Solomon 纠错 + 掩码选优，全部自己算，不引依赖。
// 零 DOM：只吐一个 size×size 的 0/1 矩阵，画图交给调用方。
// 版本只做到 10（10 版 M 级能装 213 字节，放一条链接绰绰有余，再大换短链更实际）。

export const ECCS = [
  ["L", "低（可修 7%）"],
  ["M", "中（可修 15%）"],
  ["Q", "较高（可修 25%）"],
  ["H", "高（可修 30%）"],
];

export const DEFAULT = { ecc: "M", maxVersion: 10 };

const MAX_VERSION = 10;

// [组1块数, 组1每块数据码字, 组2块数, 组2每块数据码字, 每块纠错码字]
const RS_BLOCKS = {
  1: { L: [1, 19, 0, 0, 7], M: [1, 16, 0, 0, 10], Q: [1, 13, 0, 0, 13], H: [1, 9, 0, 0, 17] },
  2: { L: [1, 34, 0, 0, 10], M: [1, 28, 0, 0, 16], Q: [1, 22, 0, 0, 22], H: [1, 16, 0, 0, 28] },
  3: { L: [1, 55, 0, 0, 15], M: [1, 44, 0, 0, 26], Q: [2, 17, 0, 0, 18], H: [2, 13, 0, 0, 22] },
  4: { L: [1, 80, 0, 0, 20], M: [2, 32, 0, 0, 18], Q: [2, 24, 0, 0, 26], H: [4, 9, 0, 0, 16] },
  5: { L: [1, 108, 0, 0, 26], M: [2, 43, 0, 0, 24], Q: [2, 15, 2, 16, 18], H: [2, 11, 2, 12, 22] },
  6: { L: [2, 68, 0, 0, 18], M: [4, 27, 0, 0, 16], Q: [4, 19, 0, 0, 24], H: [4, 15, 0, 0, 28] },
  7: { L: [2, 78, 0, 0, 20], M: [4, 31, 0, 0, 18], Q: [2, 14, 4, 15, 18], H: [4, 13, 1, 14, 26] },
  8: { L: [2, 97, 0, 0, 24], M: [2, 38, 2, 39, 22], Q: [4, 18, 2, 19, 22], H: [4, 14, 2, 15, 26] },
  9: { L: [2, 116, 0, 0, 30], M: [3, 36, 2, 37, 22], Q: [4, 16, 4, 17, 20], H: [4, 12, 4, 13, 24] },
  10: { L: [2, 68, 2, 69, 18], M: [4, 43, 1, 44, 26], Q: [6, 19, 2, 20, 24], H: [6, 15, 2, 16, 28] },
};

// 校正图形中心点，只列到 10 版
const ALIGN = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50],
};

const ECC_BITS = { L: 1, M: 0, Q: 3, H: 2 };

// ---- GF(256)，本原多项式 0x11D ----
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(function buildTables() {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) EXP[i] = EXP[i - 255];
})();

function mul(a, b) {
  if (a === 0 || b === 0) return 0;
  return EXP[LOG[a] + LOG[b]];
}

/** 生成多项式（去掉首项 1），长度 = 纠错码字数 */
function generator(ec) {
  let poly = [1];
  for (let i = 0; i < ec; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= mul(poly[j], EXP[i]);
    }
    poly = next;
  }
  return poly.slice(1);
}

/** 一个块算纠错码字 */
function rsRemainder(data, coef) {
  const ec = coef.length;
  const rem = new Uint8Array(ec);
  for (let k = 0; k < data.length; k += 1) {
    const factor = data[k] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ec - 1] = 0;
    if (factor !== 0) {
      for (let i = 0; i < ec; i += 1) rem[i] ^= mul(coef[i], factor);
    }
  }
  return rem;
}

function blockInfo(version, ecc) {
  const row = RS_BLOCKS[version]?.[ecc];
  if (!row) return null;
  const [g1, d1, g2, d2, ec] = row;
  return {
    g1, d1, g2, d2, ec,
    blocks: g1 + g2,
    dataWords: g1 * d1 + g2 * d2,
    totalWords: g1 * d1 + g2 * d2 + (g1 + g2) * ec,
  };
}

/** 这个版本 + 容错级别能装多少字节（字节模式） */
export function capacityOf(version, ecc = "M") {
  const info = blockInfo(version, ecc);
  if (!info) return 0;
  const cc = version <= 9 ? 8 : 16;
  return Math.floor((info.dataWords * 8 - 4 - cc) / 8);
}

/** UTF-8 字节，不依赖 TextEncoder，Node 里也能跑 */
function toBytes(text) {
  const out = [];
  const s = String(text ?? "");
  for (let i = 0; i < s.length; i += 1) {
    let c = s.codePointAt(i);
    if (c > 0xffff) i += 1;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return Uint8Array.from(out);
}

/** 装不下就报错，说清楚差多少，别让人对着一个空白矩阵猜 */
export function pickVersion(byteLength, ecc = "M", maxVersion = MAX_VERSION) {
  const top = Math.min(MAX_VERSION, Math.max(1, Math.round(maxVersion)));
  for (let v = 1; v <= top; v += 1) {
    if (capacityOf(v, ecc) >= byteLength) return v;
  }
  const most = capacityOf(top, ecc);
  throw new Error(`内容太长：${ecc} 级最多放 ${most} 字节，现在是 ${byteLength} 字节`);
}

function buildBitStream(bytes, version, ecc) {
  const info = blockInfo(version, ecc);
  const bits = [];
  const push = (value, len) => {
    for (let i = len - 1; i >= 0; i -= 1) bits.push((value >> i) & 1);
  };
  push(0b0100, 4); // 字节模式
  push(bytes.length, version <= 9 ? 8 : 16);
  for (const b of bytes) push(b, 8);

  const cap = info.dataWords * 8;
  const term = Math.min(4, cap - bits.length);
  for (let i = 0; i < term; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const words = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let k = 0; k < 8; k += 1) v = (v << 1) | bits[i + k];
    words.push(v);
  }
  // 交替填充 0xEC / 0x11
  let pad = 0;
  while (words.length < info.dataWords) {
    words.push(pad % 2 === 0 ? 0xec : 0x11);
    pad += 1;
  }
  return Uint8Array.from(words);
}

function interleave(words, version, ecc) {
  const info = blockInfo(version, ecc);
  const coef = generator(info.ec);
  const blocks = [];
  let at = 0;
  for (let i = 0; i < info.g1; i += 1) {
    blocks.push(words.slice(at, at + info.d1));
    at += info.d1;
  }
  for (let i = 0; i < info.g2; i += 1) {
    blocks.push(words.slice(at, at + info.d2));
    at += info.d2;
  }
  const eccs = blocks.map((b) => rsRemainder(b, coef));
  const out = [];
  const longest = Math.max(...blocks.map((b) => b.length));
  for (let i = 0; i < longest; i += 1) {
    for (const b of blocks) if (i < b.length) out.push(b[i]);
  }
  for (let i = 0; i < info.ec; i += 1) {
    for (const e of eccs) out.push(e[i]);
  }
  return Uint8Array.from(out);
}

function newMatrix(size) {
  return {
    size,
    dark: new Uint8Array(size * size),
    fixed: new Uint8Array(size * size), // 1 表示功能图形，数据不进这里
  };
}

function setDark(m, row, col, dark = 1) {
  m.dark[row * m.size + col] = dark ? 1 : 0;
  m.fixed[row * m.size + col] = 1;
}

function drawFinder(m, row, col) {
  for (let r = -1; r <= 7; r += 1) {
    for (let c = -1; c <= 7; c += 1) {
      const rr = row + r;
      const cc = col + c;
      if (rr < 0 || cc < 0 || rr >= m.size || cc >= m.size) continue;
      const inside = r >= 0 && r <= 6 && c >= 0 && c <= 6;
      const onEdge = r === 0 || r === 6 || c === 0 || c === 6;
      const inCore = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      setDark(m, rr, cc, inside && (onEdge || inCore));
    }
  }
}

function drawAlignment(m, row, col) {
  for (let r = -2; r <= 2; r += 1) {
    for (let c = -2; c <= 2; c += 1) {
      const ring = Math.max(Math.abs(r), Math.abs(c)) !== 1;
      setDark(m, row + r, col + c, ring);
    }
  }
}

function drawFunctionPatterns(m, version, eccMask) {
  const size = m.size;
  drawFinder(m, 0, 0);
  drawFinder(m, 0, size - 7);
  drawFinder(m, size - 7, 0);

  for (let i = 8; i < size - 8; i += 1) {
    setDark(m, 6, i, i % 2 === 0);
    setDark(m, i, 6, i % 2 === 0);
  }

  const centers = ALIGN[version] || [];
  for (let i = 0; i < centers.length; i += 1) {
    for (let j = 0; j < centers.length; j += 1) {
      const r = centers[i];
      const c = centers[j];
      // 与三个定位图形重叠的位置不画
      const nearFinder =
        (r <= 8 && c <= 8) ||
        (r <= 8 && c >= size - 9) ||
        (r >= size - 9 && c <= 8);
      if (nearFinder) continue;
      drawAlignment(m, r, c);
    }
  }

  // 预留格式信息区（15 + 15 格）与固定黑点，真值等掩码定下来再写
  // 按标准的位置落，行列别写反 —— 写反就是整张图沿对角线镜像，任何解码器都读不出来
  for (let i = 0; i <= 5; i += 1) setDark(m, i, 8, 0);
  setDark(m, 7, 8, 0);
  setDark(m, 8, 8, 0);
  setDark(m, 8, 7, 0);
  for (let i = 9; i < 15; i += 1) setDark(m, 8, 14 - i, 0);
  for (let i = 0; i < 8; i += 1) setDark(m, 8, size - 1 - i, 0);
  for (let i = 8; i < 15; i += 1) setDark(m, size - 15 + i, 8, 0);
  setDark(m, size - 8, 8, 1); // 固定黑点

  if (version >= 7) {
    for (let i = 0; i < 18; i += 1) {
      const bit = (eccMask >> i) & 1; // 调用方传入已经算好的版本号位串
      setDark(m, Math.floor(i / 3), size - 11 + (i % 3), bit);
      setDark(m, size - 11 + (i % 3), Math.floor(i / 3), bit);
    }
  }
}

function bchFormat(data) {
  let v = data << 10;
  for (let i = 4; i >= 0; i -= 1) {
    if (v & (1 << (i + 10))) v ^= 0x537 << i;
  }
  return ((data << 10) | v) ^ 0x5412;
}

function bchVersion(version) {
  let v = version << 12;
  for (let i = 5; i >= 0; i -= 1) {
    if (v & (1 << (i + 12))) v ^= 0x1f25 << i;
  }
  return (version << 12) | v;
}

function writeFormat(m, ecc, mask) {
  const bits = bchFormat((ECC_BITS[ecc] << 3) | mask);
  const size = m.size;
  // set(row, col)：i 从 0 是格式串的最低位，第一份沿左上角拐一圈，第二份在右边与下边
  const set = (row, col, bit) => { m.dark[row * size + col] = bit; };
  for (let i = 0; i <= 5; i += 1) set(i, 8, (bits >> i) & 1);
  set(7, 8, (bits >> 6) & 1);
  set(8, 8, (bits >> 7) & 1);
  set(8, 7, (bits >> 8) & 1);
  for (let i = 9; i < 15; i += 1) set(8, 14 - i, (bits >> i) & 1);
  for (let i = 0; i < 8; i += 1) set(8, size - 1 - i, (bits >> i) & 1);
  for (let i = 8; i < 15; i += 1) set(size - 15 + i, 8, (bits >> i) & 1);
  set(size - 8, 8, 1);
}

function placeData(m, words) {
  const size = m.size;
  let bitIdx = 0;
  const total = words.length * 8;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert += 1) {
      const row = upward ? size - 1 - vert : vert;
      for (let k = 0; k < 2; k += 1) {
        const col = right - k;
        const at = row * size + col;
        if (m.fixed[at]) continue;
        let bit = 0;
        if (bitIdx < total) {
          bit = (words[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
        }
        bitIdx += 1;
        m.dark[at] = bit;
      }
    }
    upward = !upward;
  }
  return bitIdx;
}

const MASK_FN = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

function applyMask(m, mask) {
  const fn = MASK_FN[mask];
  const size = m.size;
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      const at = r * size + c;
      if (m.fixed[at]) continue;
      if (fn(r, c)) m.dark[at] ^= 1;
    }
  }
}

/** 四个罚分项，选分最低的掩码 */
function penalty(m) {
  const size = m.size;
  const get = (r, c) => m.dark[r * size + c];
  let score = 0;

  // 1) 同色连跑 5 个以上
  const runs = (line) => {
    let run = 1;
    for (let i = 1; i < line.length; i += 1) {
      if (line[i] === line[i - 1]) run += 1;
      else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) score += 3 + (run - 5);
  };
  for (let r = 0; r < size; r += 1) {
    const row = new Uint8Array(size);
    const col = new Uint8Array(size);
    for (let c = 0; c < size; c += 1) {
      row[c] = get(r, c);
      col[c] = get(c, r);
    }
    runs(row);
    runs(col);
  }

  // 2) 2×2 同色
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const v = get(r, c);
      if (v === get(r, c + 1) && v === get(r + 1, c) && v === get(r + 1, c + 1)) score += 3;
    }
  }

  // 3) 像定位图形的 1011101 0000 / 0000 1011101
  const A = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
  const B = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
  const hit = (line) => {
    let n = 0;
    for (let i = 0; i + 11 <= line.length; i += 1) {
      let a = true;
      let b = true;
      for (let k = 0; k < 11; k += 1) {
        if (line[i + k] !== A[k]) a = false;
        if (line[i + k] !== B[k]) b = false;
      }
      if (a) n += 1;
      if (b) n += 1;
    }
    return n;
  };
  for (let r = 0; r < size; r += 1) {
    const row = new Uint8Array(size);
    const col = new Uint8Array(size);
    for (let c = 0; c < size; c += 1) {
      row[c] = get(r, c);
      col[c] = get(c, r);
    }
    score += 40 * (hit(row) + hit(col));
  }

  // 4) 黑色占比离一半多远
  let dark = 0;
  for (let i = 0; i < m.dark.length; i += 1) dark += m.dark[i];
  const pct = (dark * 100) / m.dark.length;
  score += 10 * Math.floor(Math.abs(pct - 50) / 5);

  return score;
}

function cloneMatrix(m) {
  return { size: m.size, dark: Uint8Array.from(m.dark), fixed: Uint8Array.from(m.fixed) };
}

/**
 * 编码。返回 { size, modules, version, ecc, mask, bytes }。
 * modules 是 size*size 的 Uint8Array，1 为深色。
 */
export function encodeQr(text, opts = {}) {
  const o = { ...DEFAULT, ...(opts ?? {}) };
  const ecc = RS_BLOCKS[1][o.ecc] ? o.ecc : DEFAULT.ecc;
  const bytes = toBytes(text);
  if (!bytes.length) throw new Error("内容还是空的");
  const version = pickVersion(bytes.length, ecc, o.maxVersion);
  const info = blockInfo(version, ecc);
  const words = buildBitStream(bytes, version, ecc);
  const final = interleave(words, version, ecc);
  if (final.length !== info.totalWords) {
    throw new Error(`码字数不对：算出 ${final.length}，应为 ${info.totalWords}`);
  }

  const size = 17 + 4 * version;
  const base = newMatrix(size);
  const versionBits = version >= 7 ? bchVersion(version) : 0;
  drawFunctionPatterns(base, version, versionBits);
  placeData(base, final);

  let best = null;
  for (let mask = 0; mask < 8; mask += 1) {
    const m = cloneMatrix(base);
    applyMask(m, mask);
    writeFormat(m, ecc, mask);
    const score = penalty(m);
    if (!best || score < best.score) best = { m, mask, score };
  }

  return { size, modules: best.m.dark, version, ecc, mask: best.mask, bytes: bytes.length };
}

/** 画到 ctx：模块对齐整数像素，边缘才不糊 */
export function paintQr(ctx, qr, { x = 0, y = 0, module = 4, quiet = 4, dark = "#000000", light = "#ffffff", round = 0 } = {}) {
  const side = (qr.size + quiet * 2) * module;
  if (light) {
    ctx.fillStyle = light;
    if (round > 0 && typeof ctx.beginPath === "function") {
      const r = Math.min(round, side / 2);
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + side, y, x + side, y + side, r);
      ctx.arcTo(x + side, y + side, x, y + side, r);
      ctx.arcTo(x, y + side, x, y, r);
      ctx.arcTo(x, y, x + side, y, r);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.fillRect(x, y, side, side);
    }
  }
  ctx.fillStyle = dark;
  for (let r = 0; r < qr.size; r += 1) {
    for (let c = 0; c < qr.size; c += 1) {
      if (!qr.modules[r * qr.size + c]) continue;
      ctx.fillRect(x + (quiet + c) * module, y + (quiet + r) * module, module, module);
    }
  }
  return side;
}

/** 含静区的边长（像素） */
export function qrPixels(qr, module, quiet = 4) {
  return (qr.size + quiet * 2) * module;
}

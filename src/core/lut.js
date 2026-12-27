// 3D LUT（.cube）：把调色师给的一张 32×32×32 查色表套到图上。
// 表和图片一样是纯本地数据，不上传；这里只负责解析、采样、套用三件事，不碰 DOM。

export const DEFAULT = { id: "", name: "", strength: 1, size: 0, data: null };

/** 内置几套程序化生成的表：不用下载文件也能先看到效果 */
export const BUILTINS = [
  { id: "teal-orange", label: "青橙" },
  { id: "warm-film", label: "暖胶片" },
  { id: "cold-night", label: "冷夜" },
  { id: "vivid", label: "鲜艳" },
  { id: "fade", label: "褪色" },
];

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const clampByte = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

/** RGB（0-1）→ 色相（0-1）、饱和度、亮度，只给内置表配色用 */
function toHsl(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d < 1e-9) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  return [h, s, l];
}

function fromHsl(h, s, l) {
  const hh = ((h % 1) + 1) % 1;
  if (s < 1e-9) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue = (t) => {
    const tt = ((t % 1) + 1) % 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [hue(hh + 1 / 3), hue(hh), hue(hh - 1 / 3)];
}

/** 按像素函数生成一张 size³ 的表（红变化最快，跟 .cube 的行序一致） */
function buildLut(size, fn) {
  const data = new Float32Array(size * size * size * 3);
  const denom = size - 1;
  let i = 0;
  for (let bi = 0; bi < size; bi++) {
    for (let gi = 0; gi < size; gi++) {
      for (let ri = 0; ri < size; ri++) {
        const out = fn(ri / denom, gi / denom, bi / denom);
        data[i++] = clamp01(out[0]);
        data[i++] = clamp01(out[1]);
        data[i++] = clamp01(out[2]);
      }
    }
  }
  return { size, data };
}

/** 取一个内置表（每次新建，面板改坏了不会污染常量） */
export function builtinLut(id) {
  switch (id) {
    case "teal-orange":
      return buildLut(17, (r, g, b) => {
        // 暗部染青、亮部染橙。这里不能把两个色相角求平均：190° 与 30° 的平均是 110°（绿），
        // 得到的是"红变绿"的错色。正确做法是按亮度权重混两个"染色后的灰度"结果，再跟原色混回。
        const lum = r * 0.299 + g * 0.587 + b * 0.114;
        const wDark = Math.pow(1 - lum, 1.6);
        const wLight = Math.pow(lum, 1.6);
        const sum = wDark + wLight || 1;
        const wd = wDark / sum;
        const wl = wLight / sum;
        const teal = [lum * 0.35, lum * 1.05, lum * 1.2];
        const orange = [lum * 1.2, lum * 1.0, lum * 0.72];
        const keep = 0.62; // 留六成原来的颜色：留太少，红块会被摊成灰粉，看着不像调色像掉色
        const mix = 1 - keep;
        return [
          r * keep + (teal[0] * wd + orange[0] * wl) * mix,
          g * keep + (teal[1] * wd + orange[1] * wl) * mix,
          b * keep + (teal[2] * wd + orange[2] * wl) * mix,
        ];
      });
    case "warm-film":
      return buildLut(17, (r, g, b) => {
        const lum = r * 0.299 + g * 0.587 + b * 0.114;
        // 提暖、压绿一点点、暗部抬起（胶片没有纯黑）
        const lift = 0.035;
        return [r * 0.92 + lift + lum * 0.06, g * 0.9 + lift + lum * 0.02, b * 0.82 + lift];
      });
    case "cold-night":
      return buildLut(17, (r, g, b) => {
        const lum = r * 0.299 + g * 0.587 + b * 0.114;
        return [r * 0.86, g * 0.94, b * 1.06 + (1 - lum) * 0.04];
      });
    case "vivid":
      return buildLut(17, (r, g, b) => {
        const [h, s, l] = toHsl(r, g, b);
        const [nr, ng, nb] = fromHsl(h, Math.min(1, s * 1.32), l);
        // 顺手加一点 S 形对比
        const c = (v) => clamp01(v + (v - 0.5) * 0.12);
        return [c(nr), c(ng), c(nb)];
      });
    case "fade":
      return buildLut(17, (r, g, b) => {
        const lift = 0.07;
        const c = (v) => clamp01((v * (1 - lift) + lift) * 0.94 + 0.03);
        return [c(r), c(g), c(b)];
      });
    default:
      return identityLut(17);
  }
}

/** 恒等表（全为 0 的参数就是它，用来做"什么都不做"的基准） */
export function identityLut(size = 17) {
  return buildLut(size, (r, g, b) => [r, g, b]);
}

/**
 * 解析 .cube 文本。
 * 只认 3D 表：`LUT_3D_SIZE n` + n³ 行 `r g b`（红变化最快）。
 * 1D 表、行数不够、数字不是数字都直接抛中文错误 —— 悄悄降级成"没生效"更难受。
 */
export function parseCube(text) {
  if (typeof text !== "string" || !text.trim()) throw new Error(".cube 文件是空的");
  const lines = text.split(/\r?\n/);
  let size = 0;
  let title = "";
  const domainMin = [0, 0, 0];
  const domainMax = [1, 1, 1];
  const rows = [];
  let saw1D = 0;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const upper = line.toUpperCase();
    if (upper.startsWith("TITLE")) {
      const m = line.match(/"([^"]*)"/);
      title = m ? m[1] : line.slice(5).trim();
      continue;
    }
    if (upper.startsWith("LUT_3D_SIZE")) {
      size = Number(line.split(/\s+/)[1]);
      continue;
    }
    if (upper.startsWith("LUT_1D_SIZE")) {
      saw1D = Number(line.split(/\s+/)[1]) || 1;
      continue;
    }
    if (upper.startsWith("DOMAIN_MIN")) {
      const p = line.split(/\s+/).slice(1).map(Number);
      if (p.length === 3 && p.every(Number.isFinite)) domainMin.splice(0, 3, ...p);
      continue;
    }
    if (upper.startsWith("DOMAIN_MAX")) {
      const p = line.split(/\s+/).slice(1).map(Number);
      if (p.length === 3 && p.every(Number.isFinite)) domainMax.splice(0, 3, ...p);
      continue;
    }
    const nums = line.split(/\s+/).map(Number);
    if (nums.length >= 3 && nums.slice(0, 3).every(Number.isFinite)) {
      rows.push(nums[0], nums[1], nums[2]);
    }
  }

  if (!size) {
    if (saw1D) throw new Error("这是一维表（LUT_1D_SIZE），这里只认三维表（LUT_3D_SIZE）");
    throw new Error("没找到 LUT_3D_SIZE，可能不是 .cube 文件");
  }
  if (size < 2 || size > 128) throw new Error(`表的大小是 ${size}，只支持 2–128`);
  const want = size * size * size * 3;
  if (rows.length < want) {
    throw new Error(`表数据不足：需要 ${size ** 3} 行，只读到 ${Math.floor(rows.length / 3)} 行`);
  }
  if (rows.length > want) rows.length = want;

  // 有 DOMAIN_MIN/MAX 的先归一到 0-1，后面采样就只按 0-1 算
  const data = new Float32Array(want);
  for (let i = 0; i < want; i += 3) {
    for (let c = 0; c < 3; c++) {
      const lo = domainMin[c];
      const hi = domainMax[c];
      const span = hi - lo;
      data[i + c] = span > 1e-9 ? clamp01((rows[i + c] - lo) / span) : clamp01(rows[i + c]);
    }
  }
  return { size, title: title || "未命名", data };
}

/** 三线性插值：input 三个分量都是 0-1，返回 0-1 的 RGB 数组 */
export function sampleLut(lut, r, g, b) {
  const { size, data } = lut;
  const n = size - 1;
  const x = clamp01(r) * n;
  const y = clamp01(g) * n;
  const z = clamp01(b) * n;
  const x0 = Math.min(n - 1, Math.floor(x));
  const y0 = Math.min(n - 1, Math.floor(y));
  const z0 = Math.min(n - 1, Math.floor(z));
  const fx = x - x0;
  const fy = y - y0;
  const fz = z - z0;
  const at = (ix, iy, iz, c) => data[((iz * size + iy) * size + ix) * 3 + c];
  const out = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const c00 = at(x0, y0, z0, c) * (1 - fx) + at(x0 + 1, y0, z0, c) * fx;
    const c10 = at(x0, y0 + 1, z0, c) * (1 - fx) + at(x0 + 1, y0 + 1, z0, c) * fx;
    const c01 = at(x0, y0, z0 + 1, c) * (1 - fx) + at(x0 + 1, y0, z0 + 1, c) * fx;
    const c11 = at(x0, y0 + 1, z0 + 1, c) * (1 - fx) + at(x0 + 1, y0 + 1, z0 + 1, c) * fx;
    const c0 = c00 * (1 - fy) + c10 * fy;
    const c1 = c01 * (1 - fy) + c11 * fy;
    out[c] = c0 * (1 - fz) + c1 * fz;
  }
  return out;
}

/** 没选表、或者强度为 0 就是不动 —— 面板与管线都用它判断要不要白跑一趟 */
export function isIdentity(lut) {
  if (!lut || !lut.data || !lut.size) return true;
  return !(lut.strength > 0.005);
}

/** 改名时统一走这里：强度夹 0-1，其余字段原样保留 */
export function normalize(lut = {}) {
  const o = lut ?? {};
  const s = Number(o.strength);
  return {
    id: typeof o.id === "string" ? o.id : "",
    name: typeof o.name === "string" ? o.name : "",
    size: Number.isFinite(o.size) ? o.size : 0,
    data: o.data ?? null,
    strength: Number.isFinite(s) ? (s < 0 ? 0 : s > 1 ? 1 : s) : 1,
  };
}

/**
 * 套表。strength 是"跟原图混合多少"，1 = 完全用表的结果、0 = 原样。
 * 用混合而不是直接替换，是因为大多数现成 LUT 都是按满强度调的，直接套经常过头。
 */
export function applyLut(data, width, height, lut) {
  if (isIdentity(lut)) return false;
  const { size, data: table } = lut;
  const k = lut.strength;
  const inv = 1 / 255;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const r = data[i] * inv;
    const g = data[i + 1] * inv;
    const b = data[i + 2] * inv;
    // 内联采样，省掉每像素一次数组分配（600 万像素差好几百毫秒）
    const n = size - 1;
    const x = r * n;
    const y = g * n;
    const z = b * n;
    const x0 = x >= n ? n - 1 : x | 0;
    const y0 = y >= n ? n - 1 : y | 0;
    const z0 = z >= n ? n - 1 : z | 0;
    const fx = x - x0;
    const fy = y - y0;
    const fz = z - z0;
    const rowZ0 = z0 * size;
    const rowZ1 = rowZ0 + size;
    for (let c = 0; c < 3; c++) {
      const i000 = ((rowZ0 + y0) * size + x0) * 3 + c;
      const i100 = i000 + 3;
      const i010 = i000 + size * 3;
      const i110 = i010 + 3;
      const i001 = ((rowZ1 + y0) * size + x0) * 3 + c;
      const i101 = i001 + 3;
      const i011 = i001 + size * 3;
      const i111 = i011 + 3;
      const c00 = table[i000] * (1 - fx) + table[i100] * fx;
      const c10 = table[i010] * (1 - fx) + table[i110] * fx;
      const c01 = table[i001] * (1 - fx) + table[i101] * fx;
      const c11 = table[i011] * (1 - fx) + table[i111] * fx;
      const c0 = c00 * (1 - fy) + c10 * fy;
      const c1 = c01 * (1 - fy) + c11 * fy;
      const v = (c0 * (1 - fz) + c1 * fz) * 255;
      data[i + c] = clampByte(data[i + c] * (1 - k) + v * k);
    }
  }
  return true;
}

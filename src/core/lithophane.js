// 透光浮雕 STL：把一张图变成一个能直接丢进切片软件的立体。
//
// 和「浮雕压印」不是一类东西 —— 那个是在图片上画一层凸凹的明暗效果，出的还是图；
// 这里造的是真实的立体，出的是一份二进制 STL，坐标单位是毫米，
// 打出来对着光看：暗的地方厚、亮的地方薄，画面就浮出来了。
//
// 四件事必须自己算清：
//   1. 厚度跟着亮度反着走 —— 亮的地方薄（透光多），暗的地方厚（挡光多）。
//   2. 顶面、底面、四条侧壁都要封上。少一面切片软件就当模型是破的，不肯切片。
//   3. 顶点绕序决定法线朝向：顶面朝 +z、底面朝 −z、侧壁朝外。写反了模型里外颠倒，打出来是空壳。
//   4. 长边给多少毫米，短边按图的比例自己算 —— 否则宽图会被拉成方的。

export const DEFAULT = {
  mm: 120, // 长边的成品尺寸（毫米）
  minMm: 0.8, // 最薄处：再薄打印机会打不实
  depthMm: 2.4, // 最厚与最薄差多少
  baseMm: 0.8, // 底板厚度：保证模型连成一片，不会碎成一堆岛
  samples: 120, // 长边采样点数，直接决定三角形数量
  invert: 0, // 1 = 反过来（亮厚暗薄），做普通浮雕而不是透光浮雕
};

/** 再少就看不出画面，再多就是几十万片三角形、文件上百兆 */
export const MIN_SAMPLES = 24;
export const MAX_SAMPLES = 200;

/** 每片三角形固定 50 字节：法线 3×4 + 三个顶点 3×3×4 + 属性 2 */
export const TRI_BYTES = 50;
/** 80 字节文件头 + 4 字节三角形数量 */
export const HEADER_BYTES = 84;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function num(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts) {
  const o = opts ?? {};
  return {
    mm: clamp(num(o.mm, DEFAULT.mm), 10, 400),
    minMm: clamp(num(o.minMm, DEFAULT.minMm), 0.2, 10),
    depthMm: clamp(num(o.depthMm, DEFAULT.depthMm), 0.1, 20),
    baseMm: clamp(num(o.baseMm, DEFAULT.baseMm), 0.2, 10),
    samples: clamp(Math.round(num(o.samples, DEFAULT.samples)), MIN_SAMPLES, MAX_SAMPLES),
    invert: num(o.invert, DEFAULT.invert) >= 0.5 ? 1 : 0,
  };
}

/**
 * 这个工具没有「关掉」这一档：它的输出是另一种文件，不是往画面上叠效果。
 * 所以 isIdentity 永远为假，跟其它 core 模块的约定保持一致（调用方照常写守卫）。
 */
export function isIdentity() {
  return false;
}

/**
 * 顶点网格。长边取 samples 个顶点，短边按图的比例折 —— 格子的物理尺寸必须一样大，
 * 否则打出来的图会被横向或纵向拉长。
 */
export function gridSizeOf(width, height, samples) {
  const n = clamp(Math.round(num(samples, DEFAULT.samples)), MIN_SAMPLES, MAX_SAMPLES);
  const vertical = height > width;
  const longVerts = n;
  const shortVerts = Math.max(2, Math.round(((n - 1) * Math.min(width, height)) / Math.max(width, height)) + 1);
  return {
    cols: vertical ? shortVerts : longVerts,
    rows: vertical ? longVerts : shortVerts,
  };
}

/** 物理尺寸：长边等于 opts.mm，短边由格子尺寸乘出来 */
export function sizeOf(cols, rows, opts) {
  const o = normalize(opts);
  const cells = Math.max(1, Math.max(cols, rows) - 1);
  const cell = o.mm / cells;
  return {
    cell,
    mmW: cell * Math.max(1, cols - 1),
    mmH: cell * Math.max(1, rows - 1),
  };
}

/**
 * 把图按块平均降采样成厚度网格。
 * 必须块平均而不是抽点：抽点会把细线整条漏掉，打出来是一片糊。
 * 透明像素按最薄算 —— 当最厚算的话，抠过图的边上会立起一堵墙。
 */
export function gridOf(data, width, height, opts) {
  const o = normalize(opts);
  if (!(width >= 1) || !(height >= 1)) return null;
  if (!data || data.length < width * height * 4) return null;

  const { cols, rows } = gridSizeOf(width, height, o.samples);
  const z = new Float32Array(cols * rows);
  const span = o.depthMm;

  for (let row = 0; row < rows; row++) {
    const y0 = Math.floor((row * height) / rows);
    const y1 = Math.max(y0 + 1, Math.floor(((row + 1) * height) / rows));
    for (let col = 0; col < cols; col++) {
      const x0 = Math.floor((col * width) / cols);
      const x1 = Math.max(x0 + 1, Math.floor(((col + 1) * width) / cols));
      let sum = 0;
      let cnt = 0;
      for (let y = y0; y < y1 && y < height; y++) {
        for (let x = x0; x < x1 && x < width; x++) {
          const i = (y * width + x) * 4;
          // 透明按「最亮」参与平均，也就是最薄
          if (data[i + 3] === 0) sum += 255;
          else sum += data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
          cnt++;
        }
      }
      const t = cnt > 0 ? sum / cnt / 255 : 1;
      // 透光浮雕：亮 → 薄；invert 时反过来
      z[row * cols + col] = o.minMm + (o.invert ? t : 1 - t) * span;
    }
  }

  return { z, cols, rows };
}

function pushTri(view, off, ax, ay, az, bx, by, bz, cx, cy, cz) {
  // 法线 = (b − a) × (c − a)，单位化后写进每片的前三格
  const ux = bx - ax;
  const uy = by - ay;
  const uz = bz - az;
  const vx = cx - ax;
  const vy = cy - ay;
  const vz = cz - az;
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len;
  ny /= len;
  nz /= len;

  view.setFloat32(off, nx, true);
  view.setFloat32(off + 4, ny, true);
  view.setFloat32(off + 8, nz, true);
  view.setFloat32(off + 12, ax, true);
  view.setFloat32(off + 16, ay, true);
  view.setFloat32(off + 20, az, true);
  view.setFloat32(off + 24, bx, true);
  view.setFloat32(off + 28, by, true);
  view.setFloat32(off + 32, bz, true);
  view.setFloat32(off + 36, cx, true);
  view.setFloat32(off + 40, cy, true);
  view.setFloat32(off + 44, cz, true);
  view.setUint16(off + 48, 0, true);
}

/** 顶面每格 2 片、底面每格 2 片、四条边每条每格 2 片 */
export function triangleCountOf(cols, rows) {
  if (!(cols >= 2) || !(rows >= 2)) return 0;
  const faces = 2 * (cols - 1) * (rows - 1);
  const walls = 2 * ((cols - 1) + (rows - 1)) * 2;
  return faces * 2 + walls;
}

/**
 * 造二进制 STL。
 * @returns {{bytes:Uint8Array, tris:number, cols:number, rows:number, mmW:number, mmH:number}}
 */
export function buildStl(data, width, height, opts) {
  const o = normalize(opts);
  const grid = gridOf(data, width, height, o);
  if (!grid) return { bytes: new Uint8Array(0), tris: 0, cols: 0, rows: 0, mmW: 0, mmH: 0 };

  const { z, cols, rows } = grid;
  const { cell, mmW, mmH } = sizeOf(cols, rows, o);
  const tris = triangleCountOf(cols, rows);
  const bytes = new Uint8Array(HEADER_BYTES + tris * TRI_BYTES);
  const view = new DataView(bytes.buffer);
  const header = "image-tool-web lithophane";
  for (let i = 0; i < header.length && i < 79; i++) bytes[i] = header.charCodeAt(i);
  view.setUint32(80, tris, true);

  let off = HEADER_BYTES;
  const top = (col, row) => o.baseMm + z[row * cols + col];
  const px = (col) => col * cell;
  const py = (row) => row * cell;

  // 顶面：从左下往右上绕，法线朝 +z
  for (let row = 0; row < rows - 1; row++) {
    for (let col = 0; col < cols - 1; col++) {
      const x0 = px(col);
      const x1 = px(col + 1);
      const y0 = py(row);
      const y1 = py(row + 1);
      const z00 = top(col, row);
      const z10 = top(col + 1, row);
      const z01 = top(col, row + 1);
      const z11 = top(col + 1, row + 1);
      pushTri(view, off, x0, y0, z00, x1, y0, z10, x1, y1, z11);
      off += TRI_BYTES;
      pushTri(view, off, x0, y0, z00, x1, y1, z11, x0, y1, z01);
      off += TRI_BYTES;
    }
  }

  // 底面：同一张网格，反着绕，法线朝 −z
  for (let row = 0; row < rows - 1; row++) {
    for (let col = 0; col < cols - 1; col++) {
      const x0 = px(col);
      const x1 = px(col + 1);
      const y0 = py(row);
      const y1 = py(row + 1);
      pushTri(view, off, x0, y0, 0, x1, y1, 0, x1, y0, 0);
      off += TRI_BYTES;
      pushTri(view, off, x0, y0, 0, x0, y1, 0, x1, y1, 0);
      off += TRI_BYTES;
    }
  }

  // 侧壁：沿着四条边，把顶面与底面的缝一片一片封上
  for (let col = 0; col < cols - 1; col++) {
    const x0 = px(col);
    const x1 = px(col + 1);
    const z0 = top(col, 0);
    const z1 = top(col + 1, 0);
    // 前边（y = 0），法线朝 −y
    pushTri(view, off, x0, 0, 0, x1, 0, 0, x1, 0, z1);
    off += TRI_BYTES;
    pushTri(view, off, x0, 0, 0, x1, 0, z1, x0, 0, z0);
    off += TRI_BYTES;

    const b0 = top(col, rows - 1);
    const b1 = top(col + 1, rows - 1);
    // 后边（y = mmH），法线朝 +y
    pushTri(view, off, x0, mmH, 0, x1, mmH, b1, x1, mmH, 0);
    off += TRI_BYTES;
    pushTri(view, off, x0, mmH, 0, x0, mmH, b0, x1, mmH, b1);
    off += TRI_BYTES;
  }

  for (let row = 0; row < rows - 1; row++) {
    const y0 = py(row);
    const y1 = py(row + 1);
    const l0 = top(0, row);
    const l1 = top(0, row + 1);
    // 左边（x = 0），法线朝 −x
    pushTri(view, off, 0, y0, 0, 0, y1, l1, 0, y1, 0);
    off += TRI_BYTES;
    pushTri(view, off, 0, y0, 0, 0, y0, l0, 0, y1, l1);
    off += TRI_BYTES;

    const r0 = top(cols - 1, row);
    const r1 = top(cols - 1, row + 1);
    // 右边（x = mmW），法线朝 +x
    pushTri(view, off, mmW, y0, 0, mmW, y1, 0, mmW, y1, r1);
    off += TRI_BYTES;
    pushTri(view, off, mmW, y0, 0, mmW, y1, r1, mmW, y0, r0);
    off += TRI_BYTES;
  }

  return { bytes, tris, cols, rows, mmW, mmH };
}

/** 只算规模不造文件：面板要显示「多少片三角形、多大文件、打出来多大」 */
export function planOf(width, height, opts) {
  const o = normalize(opts);
  if (!(width >= 1) || !(height >= 1)) {
    return { cols: 0, rows: 0, tris: 0, bytes: 0, mmW: 0, mmH: 0 };
  }
  const { cols, rows } = gridSizeOf(width, height, o.samples);
  const tris = triangleCountOf(cols, rows);
  const { mmW, mmH } = sizeOf(cols, rows, o);
  return { cols, rows, tris, bytes: HEADER_BYTES + tris * TRI_BYTES, mmW, mmH };
}

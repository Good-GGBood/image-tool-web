import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MIN_SAMPLES,
  MAX_SAMPLES,
  TRI_BYTES,
  HEADER_BYTES,
  normalize,
  isIdentity,
  gridSizeOf,
  sizeOf,
  gridOf,
  triangleCountOf,
  buildStl,
  planOf,
} from "../src/core/lithophane.js";

/** 造一张图：paint(x, y) 返回数字（灰度）或 [r,g,b] 或 [r,g,b,a] */
function image(width, height, paint) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = paint(x, y);
      const i = (y * width + x) * 4;
      if (typeof v === "number") {
        data[i] = data[i + 1] = data[i + 2] = v;
        data[i + 3] = 255;
      } else {
        data[i] = v[0];
        data[i + 1] = v[1];
        data[i + 2] = v[2];
        data[i + 3] = v.length > 3 ? v[3] : 255;
      }
    }
  }
  return data;
}

function viewOf(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function triCount(bytes) {
  return viewOf(bytes).getUint32(80, true);
}

function zsOf(bytes, index) {
  const base = HEADER_BYTES + index * TRI_BYTES;
  const v = viewOf(bytes);
  const out = [];
  for (let k = 0; k < 3; k++) out.push(v.getFloat32(base + 12 + k * 12 + 8, true));
  return out;
}

function normalOf(bytes, index) {
  const base = HEADER_BYTES + index * TRI_BYTES;
  const v = viewOf(bytes);
  return [v.getFloat32(base, true), v.getFloat32(base + 4, true), v.getFloat32(base + 8, true)];
}

test("lithophane: normalize 夹住每个参数", () => {
  const o = normalize({ mm: 9999, minMm: -5, depthMm: 99, baseMm: 0, samples: 9999, invert: 7 });
  assert.equal(o.mm, 400);
  assert.equal(o.minMm, 0.2);
  assert.equal(o.depthMm, 20);
  assert.equal(o.baseMm, 0.2);
  assert.equal(o.samples, MAX_SAMPLES);
  assert.equal(o.invert, 1);
});

test("lithophane: 空串与坏值回落到默认", () => {
  const o = normalize({ mm: "", minMm: null, depthMm: "abc", samples: undefined, invert: "" });
  assert.equal(o.mm, DEFAULT.mm);
  assert.equal(o.minMm, DEFAULT.minMm);
  assert.equal(o.depthMm, DEFAULT.depthMm);
  assert.equal(o.samples, DEFAULT.samples);
  assert.equal(o.invert, 0);
});

test("lithophane: 不传参等于默认", () => {
  assert.deepEqual(normalize(), { ...DEFAULT });
  assert.deepEqual(normalize(null), { ...DEFAULT });
});

test("lithophane: 它没有「关掉」这一档，有图就总要出一份模型", () => {
  // 别的效果强度 0 等于不动；这个工具的输出是另一种文件，不存在「不生效」
  assert.equal(isIdentity(), false);
  assert.equal(isIdentity(null), false);
  assert.equal(isIdentity({ samples: MIN_SAMPLES }), false);
});

test("lithophane: 三角形数按网格算，含四条侧壁", () => {
  // 2×2 网格：顶面 2 + 底面 2 + 侧壁 4 边 × 2 = 12
  assert.equal(triangleCountOf(2, 2), 12);
  // 3×3：顶面 8 + 底面 8 + 侧壁 2×(2+2)×2 = 32
  assert.equal(triangleCountOf(3, 3), 32);
  assert.equal(triangleCountOf(1, 5), 0);
  assert.equal(triangleCountOf(0, 0), 0);
});

test("lithophane: 顶点网格长边等于采样数，短边按比例折", () => {
  assert.deepEqual(gridSizeOf(120, 60, 60), { cols: 60, rows: 31 });
  assert.deepEqual(gridSizeOf(60, 120, 60), { cols: 31, rows: 60 });
  assert.deepEqual(gridSizeOf(100, 100, 50), { cols: 50, rows: 50 });
  // 极端扁的图也要至少 2 个顶点，否则连一片三角形都没有
  const thin = gridSizeOf(400, 10, 40);
  assert.equal(thin.rows >= 2, true);
});

test("lithophane: 长边就是 opts.mm，短边按格子尺寸乘出来", () => {
  const a = sizeOf(60, 31, { mm: 80 });
  assert.ok(Math.abs(a.mmW - 80) < 1e-6, `长边该正好 80 ${a.mmW}`);
  assert.ok(Math.abs(a.mmH - (30 * 80) / 59) < 1e-6, `短边该按格子算 ${a.mmH}`);
  const square = sizeOf(10, 10, { mm: 50 });
  assert.ok(Math.abs(square.mmW - 50) < 1e-6 && Math.abs(square.mmH - 50) < 1e-6);
});

test("lithophane: 纯白打出来最薄，纯黑最厚（含底板）", () => {
  const opts = { mm: 60, minMm: 1, depthMm: 3, baseMm: 1, samples: 32 };
  const white = buildStl(image(32, 32, () => 255), 32, 32, opts);
  const black = buildStl(image(32, 32, () => 0), 32, 32, opts);
  const zw = zsOf(white.bytes, 0);
  const zb = zsOf(black.bytes, 0);
  assert.ok(Math.max(...zw) <= 1 + 1 + 1e-4, `白图厚度该是底板+最薄 ${zw}`);
  assert.ok(Math.min(...zb) >= 1 + 1 + 3 - 1e-4, `黑图厚度该是底板+最厚 ${zb}`);
});

test("lithophane: invert 把厚薄反过来", () => {
  const white = image(16, 16, () => 255);
  const opts = { mm: 40, minMm: 1, depthMm: 2, baseMm: 1, samples: 16, invert: 1 };
  const res = buildStl(white, 16, 16, opts);
  assert.ok(Math.min(...zsOf(res.bytes, 0)) >= 1 + 1 + 2 - 1e-4, "invert 后纯白该变最厚");
});

test("lithophane: 顶面朝 +z，底面朝 −z，侧壁朝外", () => {
  const res = buildStl(image(16, 16, () => 128), 16, 16, { mm: 40, samples: 16 });
  const n0 = normalOf(res.bytes, 0);
  assert.ok(n0[2] > 0.5, `顶面法线 z 应为正 ${n0}`);
  const faceStart = 2 * (res.cols - 1) * (res.rows - 1);
  const n1 = normalOf(res.bytes, faceStart);
  assert.ok(n1[2] < -0.5, `底面法线 z 应为负 ${n1}`);
  const wallStart = 4 * (res.cols - 1) * (res.rows - 1);
  const n2 = normalOf(res.bytes, wallStart);
  assert.ok(Math.abs(n2[2]) < 0.5, `侧壁法线不该朝上或朝下 ${n2}`);
});

test("lithophane: 文件头 84 字节 + 每片 50 字节，数量字段对得上", () => {
  const res = buildStl(image(24, 18, () => 100), 24, 18, { mm: 50, samples: 24 });
  assert.equal(res.bytes.length, HEADER_BYTES + res.tris * TRI_BYTES);
  assert.equal(triCount(res.bytes), res.tris);
  assert.equal(res.tris, triangleCountOf(res.cols, res.rows));
});

test("lithophane: 成品宽高比跟着图走，宽图不会被打成方的", () => {
  const wide = buildStl(image(200, 50, () => 128), 200, 50, { mm: 100, samples: 50 });
  const tall = buildStl(image(50, 200, () => 128), 50, 200, { mm: 100, samples: 50 });
  assert.ok(Math.abs(wide.mmW - 100) < 1e-4 && Math.abs(wide.mmH - 25) < 0.8, `宽图 ${wide.mmW}×${wide.mmH}`);
  assert.ok(Math.abs(tall.mmH - 100) < 1e-4 && Math.abs(tall.mmW - 25) < 0.8, `高图 ${tall.mmW}×${tall.mmH}`);
});

test("lithophane: 透明像素按最薄算，不立墙", () => {
  const data = image(16, 16, () => 0); // 全黑 = 最厚
  for (let y = 0; y < 16; y++) {
    for (let x = 8; x < 16; x++) data[(y * 16 + x) * 4 + 3] = 0;
  }
  const g = gridOf(data, 16, 16, { mm: 40, minMm: 1, depthMm: 2, baseMm: 0.5, samples: 16 });
  const left = g.z[8 * g.cols + 2];
  const right = g.z[8 * g.cols + g.cols - 3];
  assert.ok(left > right + 1, `不透明处该比透明处厚 ${left} vs ${right}`);
});

test("lithophane: 块平均降采样，细线不会被抽没", () => {
  // 每 4 像素一根 1 像素宽的黑线：抽点会整根漏掉，块平均至少留下一点厚度
  const data = image(64, 8, (x) => (x % 4 === 0 ? 0 : 255));
  const g = gridOf(data, 64, 8, { mm: 40, minMm: 0.5, depthMm: 2, baseMm: 0.5, samples: 16 });
  const zs = Array.from(g.z);
  const lo = Math.min(...zs);
  const hi = Math.max(...zs);
  assert.ok(hi - lo > 0.2, `该看到暗线留下的厚度差 ${lo} / ${hi}`);
});

test("lithophane: 空数据和空图不崩", () => {
  assert.equal(gridOf(null, 10, 10, {}), null);
  assert.equal(gridOf(new Uint8ClampedArray(4), 10, 10, {}), null);
  const res = buildStl(null, 0, 0, {});
  assert.equal(res.tris, 0);
  assert.equal(res.bytes.length, 0);
});

test("lithophane: planOf 不造文件就能报规模", () => {
  const p = planOf(400, 300, { mm: 120, samples: 100 });
  assert.equal(p.cols, 100);
  assert.equal(p.rows, 75);
  assert.equal(p.tris, triangleCountOf(100, 75));
  assert.equal(p.bytes, HEADER_BYTES + p.tris * TRI_BYTES);
  const empty = planOf(0, 0, {});
  assert.equal(empty.tris, 0);
});

test("lithophane: planOf 与 buildStl 对同一张图口径一致", () => {
  const opts = { mm: 70, samples: 45 };
  const p = planOf(90, 45, opts);
  const res = buildStl(image(90, 45, () => 128), 90, 45, opts);
  assert.equal(p.cols, res.cols);
  assert.equal(p.rows, res.rows);
  assert.equal(p.tris, res.tris);
  assert.equal(p.bytes, res.bytes.length);
  assert.equal(p.mmW, res.mmW);
  assert.equal(p.mmH, res.mmH);
});

test("lithophane: 同一张图两次打出来的字节完全一样", () => {
  const data = image(40, 30, (x, y) => (x * 7 + y * 13) % 256);
  const a = buildStl(data, 40, 30, { mm: 60, samples: 30 });
  const b = buildStl(data, 40, 30, { mm: 60, samples: 30 });
  assert.deepEqual(Array.from(a.bytes), Array.from(b.bytes));
});

test("lithophane: 所有顶点都落在底板与最厚之间", () => {
  const opts = { mm: 60, minMm: 1, depthMm: 3, baseMm: 0.6, samples: 48 };
  const res = buildStl(image(48, 48, (x, y) => (x * y) % 256), 48, 48, opts);
  const v = viewOf(res.bytes);
  let lo = Infinity;
  let hi = -Infinity;
  for (let t = 0; t < res.tris; t++) {
    const base = HEADER_BYTES + t * TRI_BYTES;
    for (let k = 0; k < 3; k++) {
      const z = v.getFloat32(base + 12 + k * 12 + 8, true);
      if (z < lo) lo = z;
      if (z > hi) hi = z;
    }
  }
  assert.ok(lo >= -1e-5, `z 不该为负 ${lo}`);
  assert.ok(hi <= 0.6 + 1 + 3 + 1e-4, `z 不该超过底板+最薄+厚度 ${hi}`);
});

test("lithophane: 每个三角形都算得出单位法线（没有退化面）", () => {
  const res = buildStl(image(20, 20, (x, y) => ((x + y) * 9) % 256), 20, 20, { mm: 40, samples: 12 });
  for (let t = 0; t < res.tris; t++) {
    const [nx, ny, nz] = normalOf(res.bytes, t);
    const len = Math.hypot(nx, ny, nz);
    assert.ok(Math.abs(len - 1) < 1e-3, `第 ${t} 片法线长度 ${len}`);
  }
});

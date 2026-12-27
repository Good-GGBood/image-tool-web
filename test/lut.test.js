import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BUILTINS,
  DEFAULT,
  applyLut,
  builtinLut,
  identityLut,
  isIdentity,
  normalize,
  parseCube,
  sampleLut,
} from "../src/core/lut.js";

function solid(r, g, b, n = 4) {
  const data = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  }
  return data;
}

/** 造一个最小的 2×2×2 表：8 行，红变化最快 */
function cube2(rows, extra = "") {
  return `LUT_3D_SIZE 2\n${extra}${rows.map((r) => r.join(" ")).join("\n")}\n`;
}

test("恒等表不动任何像素", () => {
  const lut = { ...normalize({ strength: 1 }), size: 17, data: identityLut(17).data };
  assert.equal(isIdentity(lut), false);
  const data = solid(12, 200, 77);
  applyLut(data, 2, 2, lut);
  assert.deepEqual([...data.slice(0, 4)], [12, 200, 77, 255]);
});

test("没选表就是恒等", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity({ strength: 1, size: 0, data: null }), true);
  assert.equal(isIdentity(null), true);
});

test("强度 0 也算恒等", () => {
  const lut = { ...normalize({ strength: 0 }), size: 2, data: identityLut(2).data };
  assert.equal(isIdentity(lut), true);
});

test("恒等表在任意大小上都是恒等", () => {
  for (const size of [2, 17, 33]) {
    const t = identityLut(size);
    const s = sampleLut(t, 0.3, 0.6, 0.9);
    assert.ok(Math.abs(s[0] - 0.3) < 1e-6, `size ${size} r`);
    assert.ok(Math.abs(s[1] - 0.6) < 1e-6, `size ${size} g`);
    assert.ok(Math.abs(s[2] - 0.9) < 1e-6, `size ${size} b`);
  }
});

test("解析标准 .cube：红变化最快", () => {
  const text = cube2([
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [1, 1, 0],
    [0, 0, 1],
    [1, 0, 1],
    [0, 1, 1],
    [1, 1, 1],
  ]);
  const lut = parseCube(text);
  assert.equal(lut.size, 2);
  // 索引 1 应该是纯红
  assert.deepEqual([...lut.data.slice(3, 6)], [1, 0, 0]);
  // 索引 2 应该是纯绿
  assert.deepEqual([...lut.data.slice(6, 9)], [0, 1, 0]);
  // 索引 4 应该是纯蓝
  assert.deepEqual([...lut.data.slice(12, 15)], [0, 0, 1]);
});

test("解析时跳过注释、标题、大小写混写", () => {
  const text = [
    '# 这是注释',
    'TITLE "我的表"',
    'lut_3d_size 2',
    '',
    '0 0 0',
    '1 0 0',
    '0 1 0',
    '1 1 0',
    '0 0 1',
    '1 0 1',
    '0 1 1',
    '1 1 1',
  ].join("\n");
  const lut = parseCube(text);
  assert.equal(lut.size, 2);
  assert.equal(lut.title, "我的表");
});

test("DOMAIN_MIN/MAX 会归一到 0-1", () => {
  const text = cube2(
    [
      [0, 0, 0],
      [1, 0, 0],
      [0, 1, 0],
      [1, 1, 0],
      [0, 0, 1],
      [1, 0, 1],
      [0, 1, 1],
      [1, 1, 1],
    ],
    "DOMAIN_MIN 0 0 0\nDOMAIN_MAX 2 2 2\n",
  );
  const lut = parseCube(text.replace(/^1 /gm, "2 ").replace(/ 1 /g, " 2 ").replace(/ 1$/gm, " 2"));
  assert.ok(Math.abs(lut.data[3] - 1) < 1e-6, "上界 2 归一后应等于 1");
});

test("一维表要明确报错", () => {
  assert.throws(() => parseCube("LUT_1D_SIZE 16\n0 0 0\n"), /一维表/);
});

test("不是 cube 文件要报错", () => {
  assert.throws(() => parseCube("随便一段文本"), /没找到 LUT_3D_SIZE/);
  assert.throws(() => parseCube(""), /是空的/);
  assert.throws(() => parseCube(null), /是空的/);
});

test("表数据不够要报错，且说清楚缺多少", () => {
  assert.throws(() => parseCube("LUT_3D_SIZE 2\n0 0 0\n1 1 1\n"), /需要 8 行，只读到 2 行/);
});

test("表大小超出范围要报错", () => {
  assert.throws(() => parseCube("LUT_3D_SIZE 1\n0 0 0\n"), /只支持 2–128/);
  assert.throws(() => parseCube("LUT_3D_SIZE 999\n0 0 0\n"), /只支持 2–128/);
});

test("多出来的行被截断而不是报错", () => {
  const rows = new Array(12).fill([0.5, 0.5, 0.5]);
  const lut = parseCube(cube2(rows));
  assert.equal(lut.data.length, 8 * 3);
});

test("采样在色块中间插值", () => {
  // 2 格表：黑 → 白，中间点应是半灰
  const t = identityLut(2);
  const mid = sampleLut(t, 0.5, 0.5, 0.5);
  assert.ok(Math.abs(mid[0] - 0.5) < 1e-6);
});

test("采样越界被夹住，不会读到表外", () => {
  const t = identityLut(4);
  assert.deepEqual(sampleLut(t, -1, -1, -1).map((v) => Math.round(v * 100) / 100), [0, 0, 0]);
  assert.deepEqual(sampleLut(t, 2, 2, 2).map((v) => Math.round(v * 100) / 100), [1, 1, 1]);
});

test("强度按比例混合原图与表", () => {
  // 造一张"全红"的表
  const red = { size: 2, data: new Float32Array(8 * 3) };
  for (let i = 0; i < 8; i++) {
    red.data[i * 3] = 1;
    red.data[i * 3 + 1] = 0;
    red.data[i * 3 + 2] = 0;
  }
  const half = { ...normalize({ strength: 0.5 }), size: 2, data: red.data };
  const data = solid(0, 0, 0);
  applyLut(data, 2, 2, half);
  assert.deepEqual([...data.slice(0, 4)], [128, 0, 0, 255]);
});

test("全透明像素不参与计算", () => {
  const t = { ...normalize({ strength: 1 }), size: 2, data: identityLut(2).data };
  const data = new Uint8ClampedArray([9, 9, 9, 0, 9, 9, 9, 0, 9, 9, 9, 0, 9, 9, 9, 0]);
  const before = [...data];
  applyLut(data, 2, 2, t);
  // 直播的恒等表会把 9 变成更精确的 9，全透明跳过则完全不动
  assert.deepEqual([...data], before);
});

test("内置表都是合法表且真的改变了颜色", () => {
  // 故意用有色样本：青橙这类表本来就该让中灰原地不动（中性色不该被染色）
  const samples = [
    [0.6, 0.45, 0.32],
    [0.28, 0.35, 0.52],
    [0.85, 0.8, 0.72],
  ];
  for (const b of BUILTINS) {
    const t = builtinLut(b.id);
    assert.ok(t.size >= 2, `${b.id} 大小`);
    assert.equal(t.data.length, t.size ** 3 * 3, `${b.id} 数据长度`);
    let moved = 0;
    for (const [r, g, bb] of samples) {
      const s = sampleLut(t, r, g, bb);
      moved += Math.abs(s[0] - r) + Math.abs(s[1] - g) + Math.abs(s[2] - bb);
    }
    assert.ok(moved > 0.05, `${b.id} 应该改变有色样本，实际总位移 ${moved.toFixed(3)}`);
  }
});

test("内置表每次新建，改一份不影响下一次", () => {
  const a = builtinLut("vivid");
  a.data[0] = 0.123;
  const b = builtinLut("vivid");
  assert.notEqual(b.data[0], 0.123);
});

test("未知内置 id 退回恒等表", () => {
  const t = builtinLut("不存在的");
  const s = sampleLut(t, 0.25, 0.5, 0.75);
  assert.ok(Math.abs(s[0] - 0.25) < 1e-6);
});

test("normalize 夹强度并兜住坏数据", () => {
  assert.equal(normalize({ strength: 9 }).strength, 1);
  assert.equal(normalize({ strength: -3 }).strength, 0);
  assert.equal(normalize({ strength: "x" }).strength, 1);
  assert.equal(normalize({}).strength, 1);
  assert.equal(normalize(null).strength, 1);
  assert.equal(normalize({ name: 5 }).name, "");
});

test("解析后的表套上去确实是这个表的结果", () => {
  // 交换红蓝的表
  const rows = [];
  for (let bi = 0; bi < 2; bi++) for (let gi = 0; gi < 2; gi++) for (let ri = 0; ri < 2; ri++) {
    rows.push([bi, gi, ri]);
  }
  const lut = { ...parseCube(cube2(rows)), strength: 1 };
  const data = solid(255, 0, 0);
  applyLut(data, 2, 2, lut);
  assert.deepEqual([...data.slice(0, 4)], [0, 0, 255, 255], "红应变成蓝");
});

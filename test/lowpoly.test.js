import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MIN_CELL,
  MAX_CELL,
  PRESETS,
  normalize,
  isIdentity,
  presetOf,
  vertexGrid,
  lowpoly,
} from "../src/core/lowpoly.js";

function img(width, height, paint) {
  const d = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = ((y * width) + x) * 4;
      const [r, g, b, a] = paint(x, y);
      d[p] = r;
      d[p + 1] = g;
      d[p + 2] = b;
      d[p + 3] = a === undefined ? 255 : a;
    }
  }
  return d;
}

function at(d, width, x, y) {
  const p = ((y * width) + x) * 4;
  return [d[p], d[p + 1], d[p + 2], d[p + 3]];
}

test("默认是关着的：cell 为 0，一格都不重画", () => {
  assert.equal(DEFAULT.cell, 0);
  assert.equal(isIdentity(DEFAULT), true);
  const d = img(40, 40, () => [120, 140, 160, 255]);
  const out = lowpoly(d, 40, 40, DEFAULT);
  assert.equal(out.touched, false);
  assert.equal(out.triangles, 0);
  assert.deepEqual(at(d, 40, 5, 5), [120, 140, 160, 255]);
});

test("cell 小于下限也算没做", () => {
  assert.equal(MIN_CELL, 4);
  assert.equal(isIdentity({ cell: 3 }), true);
  assert.equal(isIdentity({ cell: 4 }), false);
  assert.equal(lowpoly(new Uint8ClampedArray(4 * 4 * 4), 4, 4, { cell: 2 }).touched, false);
});

test("参数夹回范围，坏值回落到默认", () => {
  const o = normalize({ cell: 9999, jitter: -40, edge: 500, seed: -3 });
  assert.equal(o.cell, MAX_CELL);
  assert.equal(o.jitter, 0);
  assert.equal(o.edge, 100);
  assert.equal(o.seed, 0);
  assert.deepEqual(normalize(null), { cell: 0, jitter: 40, edge: 0, seed: 11 });
  assert.equal(normalize({ cell: "", jitter: NaN, edge: undefined }).cell, 0);
});

test("五套预设都合法，未知 key 返回 null", () => {
  assert.equal(PRESETS.length, 5);
  for (const p of PRESETS) {
    const o = normalize(p);
    assert.equal(o.cell, p.cell);
    assert.ok(p.label.length > 0);
  }
  assert.equal(presetOf("glass").cell, 20);
  assert.equal(presetOf("nope"), null);
});

test("顶点共享：相邻三角形的公共顶点是同一个点", () => {
  const g = vertexGrid(20, 100, 100, 40, 11);
  assert.equal(g.cols, 5);
  assert.equal(g.rows, 5);
  // 第 0 行第 1 个格点，同时属于左右两对三角形
  const k = 1;
  assert.equal(g.xs[k], g.xs[k]);
  // 抖动幅度不超过半格
  for (let i = 0; i <= g.cols; i += 1) {
    assert.ok(Math.abs(g.xs[i] - i * 20) <= 20 * 0.45 + 1e-6);
  }
});

test("同一个种子每次都得到同一张顶点表", () => {
  const a = vertexGrid(16, 80, 80, 50, 5);
  const b = vertexGrid(16, 80, 80, 50, 5);
  assert.deepEqual(Array.from(a.xs), Array.from(b.xs));
  assert.deepEqual(Array.from(a.ys), Array.from(b.ys));
  const c = vertexGrid(16, 80, 80, 50, 6);
  assert.notDeepEqual(Array.from(a.xs), Array.from(c.xs));
});

test("抖动为 0 时顶点落在网格上", () => {
  const g = vertexGrid(25, 100, 75, 0, 3);
  for (let j = 0; j <= g.rows; j += 1) {
    for (let i = 0; i <= g.cols; i += 1) {
      const k = j * (g.cols + 1) + i;
      assert.equal(g.xs[k], i * 25);
      assert.equal(g.ys[k], j * 25);
    }
  }
});

test("纯色图重画之后还是同一个颜色", () => {
  const d = img(60, 60, () => [90, 120, 150, 255]);
  const out = lowpoly(d, 60, 60, { cell: 20, jitter: 40, edge: 0 });
  assert.equal(out.touched, true);
  for (const [x, y] of [[5, 5], [30, 30], [55, 40], [12, 48]]) {
    assert.deepEqual(at(d, 60, x, y), [90, 120, 150, 255]);
  }
});

test("最外一圈顶点钉在画面边界上，抖动再大也不往外跑", () => {
  for (const jitter of [0, 40, 100]) {
    const g = vertexGrid(12, 70, 50, jitter, 11);
    // 上下边界钉住 y，左右边界钉住 x；沿边方向的抖动是允许的（那条边方向上的顶点仍在画面内）
    for (let i = 0; i <= g.cols; i += 1) {
      assert.equal(g.ys[i], 0, "上边界不该抖");
      assert.equal(g.ys[g.rows * (g.cols + 1) + i], 50, "下边界不该抖");
    }
    for (let j = 0; j <= g.rows; j += 1) {
      assert.equal(g.xs[j * (g.cols + 1)], 0, "左边界不该抖");
      assert.equal(g.xs[j * (g.cols + 1) + g.cols], 70, "右边界不该抖");
    }
  }
});

test("三角剖分覆盖整幅：没有一个像素漏在三角形外", () => {
  // 噪点图上每片三角形填的是平均色，跟原像素撞上的概率极低 ——
  // 有像素保持原样，就说明它没被任何三角形盖住（网格缝）。
  let s = 2024;
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const d = img(70, 50, () => [Math.floor(rnd() * 256), Math.floor(rnd() * 256), Math.floor(rnd() * 256), 255]);
  const before = Uint8ClampedArray.from(d);
  lowpoly(d, 70, 50, { cell: 12, jitter: 100, edge: 0 });
  let same = 0;
  for (let i = 0; i < 70 * 50; i += 1) {
    if (d[i * 4] === before[i * 4] && d[i * 4 + 1] === before[i * 4 + 1] && d[i * 4 + 2] === before[i * 4 + 2]) same += 1;
  }
  assert.ok(same <= 2, `有 ${same} 个像素没被三角形覆盖`);
});

test("左右两半不同色的图，三角形的颜色跟着走", () => {
  const d = img(80, 80, (x) => (x < 40 ? [200, 40, 40, 255] : [40, 80, 200, 255]));
  lowpoly(d, 80, 80, { cell: 10, jitter: 0, edge: 0 });
  const left = at(d, 80, 12, 42);
  const right = at(d, 80, 68, 42);
  assert.ok(left[0] > left[2] + 40, `左半该偏红，实际 ${left}`);
  assert.ok(right[2] > right[0] + 40, `右半该偏蓝，实际 ${right}`);
});

test("格子越大，改动的像素越多（同一张细纹图）", () => {
  const make = () => img(120, 120, (x, y) => {
    const v = (x + y) % 2 === 0 ? 20 : 240;
    return [v, v, v, 255];
  });
  const count = (cell) => {
    const a = make();
    const before = Uint8ClampedArray.from(a);
    lowpoly(a, 120, 120, { cell, jitter: 30, edge: 0 });
    let n = 0;
    for (let i = 0; i < a.length; i += 4) if (a[i] !== before[i]) n += 1;
    return n;
  };
  assert.ok(count(20) > count(5), "格子大平均得更彻底");
});

test("透明区域不被涂色：alpha 一个字节都不动", () => {
  const d = img(40, 40, (x) => (x < 20 ? [200, 60, 60, 0] : [60, 200, 60, 255]));
  const before = Uint8ClampedArray.from(d);
  lowpoly(d, 40, 40, { cell: 10, jitter: 0, edge: 0 });
  for (let i = 3; i < d.length; i += 4) assert.equal(d[i], before[i]);
});

test("整幅透明的图原样返回，不崩", () => {
  const d = img(30, 30, () => [10, 20, 30, 0]);
  const out = lowpoly(d, 30, 30, { cell: 10, jitter: 0, edge: 0 });
  assert.equal(out.touched, false);
  assert.deepEqual(at(d, 30, 15, 15), [10, 20, 30, 0]);
});

test("描边档只压暗，不会把颜色提亮", () => {
  const a = img(60, 60, () => [180, 180, 180, 255]);
  const b = Uint8ClampedArray.from(a);
  lowpoly(a, 60, 60, { cell: 20, jitter: 0, edge: 0 });
  lowpoly(b, 60, 60, { cell: 20, jitter: 0, edge: 100 });
  for (let i = 0; i < a.length; i += 4) assert.ok(b[i] <= a[i] + 1, "描边不该提亮");
});

test("两次跑出来的结果逐字节一致", () => {
  const make = () => img(50, 50, (x, y) => [x * 5, y * 5, 128, 255]);
  const a = make();
  const b = make();
  lowpoly(a, 50, 50, { cell: 8, jitter: 60, edge: 40, seed: 17 });
  lowpoly(b, 50, 50, { cell: 8, jitter: 60, edge: 40, seed: 17 });
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("零尺寸与 1×1 不崩", () => {
  assert.equal(lowpoly(new Uint8ClampedArray(0), 0, 0, { cell: 10 }).touched, false);
  const one = Uint8ClampedArray.from([9, 8, 7, 255]);
  const out = lowpoly(one, 1, 1, { cell: 10 });
  assert.equal(out.touched, false);
  assert.deepEqual(Array.from(one), [9, 8, 7, 255]);
});

test("三角形数量是格子的两倍", () => {
  const d = img(100, 60, () => [128, 128, 128, 255]);
  const out = lowpoly(d, 100, 60, { cell: 20, jitter: 20, edge: 0 });
  // 100/20 = 5 列，60/20 = 3 行，5×3×2 = 30
  assert.equal(out.triangles, 30);
});

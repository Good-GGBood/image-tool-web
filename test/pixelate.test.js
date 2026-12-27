import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MAX_SIZE,
  SHAPES,
  normalize,
  isIdentity,
  blockOf,
  pixelate,
} from "../src/core/pixelate.js";

function make(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const [r, g, b, a] = fn(x, y);
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  }
  return data;
}

const px = (data, w, x, y) => {
  const i = (y * w + x) * 4;
  return [data[i], data[i + 1], data[i + 2], data[i + 3]];
};

test("默认不动像素", () => {
  const data = make(20, 20, (x, y) => [x * 10, y * 10, 40, 255]);
  const copy = Array.from(data);
  const r = pixelate(data, 20, 20, DEFAULT);
  assert.equal(r.touched, false);
  assert.deepEqual(Array.from(data), copy);
});

test("不传参数也不动", () => {
  const data = make(12, 8, () => [90, 90, 90, 255]);
  assert.equal(pixelate(data, 12, 8, undefined).touched, false);
});

test("块大小按短边算百分比", () => {
  // 400×100 的短边是 100，size=40 → 40 像素一块
  assert.equal(blockOf(40, 400, 100), 40);
  assert.equal(blockOf(40, 100, 400), 40);
  assert.equal(blockOf(40, 100, 100), 40);
});

test("块最小 1 像素", () => {
  assert.equal(blockOf(0, 100, 100), 1);
  assert.equal(blockOf(1, 8, 8), 1);
  assert.equal(blockOf(100, 10, 10), 10);
});

test("size 与 strength 夹回范围", () => {
  assert.equal(normalize({ size: 500 }).size, MAX_SIZE);
  assert.equal(normalize({ size: -20 }).size, 0);
  assert.equal(normalize({ strength: 300 }).strength, 100);
  assert.equal(normalize({ strength: -5 }).strength, 0);
  assert.equal(normalize({ size: 12.6 }).size, 13);
});

test("坏字段回落默认", () => {
  const n = normalize(null);
  assert.deepEqual(n, { size: 0, shape: "square", strength: 100 });
  assert.equal(normalize({ size: "abc" }).size, 0);
  assert.equal(normalize({ size: "" }).size, 0);
  assert.equal(normalize({ shape: "circle" }).shape, "square");
  assert.equal(normalize({ strength: null }).strength, 100);
});

test("shape 表可用", () => {
  assert.equal(SHAPES.length, 3);
  assert.deepEqual(SHAPES.map(([k]) => k), ["square", "dot", "diamond"]);
});

test("isIdentity 三档", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity({ size: 20, strength: 0 }), true);
  assert.equal(isIdentity({ size: 20, strength: 100 }), false);
});

test("每块被填成块内平均色", () => {
  // 8×8，左半 40 右半 200，size=50 → 8*0.5=4 像素一块
  const data = make(8, 8, (x) => (x < 4 ? [40, 40, 40, 255] : [200, 200, 200, 255]));
  pixelate(data, 8, 8, { size: 50, shape: "square", strength: 100 });
  assert.deepEqual(px(data, 8, 0, 0), [40, 40, 40, 255]);
  assert.deepEqual(px(data, 8, 3, 3), [40, 40, 40, 255]);
  assert.deepEqual(px(data, 8, 4, 0), [200, 200, 200, 255]);
  assert.deepEqual(px(data, 8, 7, 7), [200, 200, 200, 255]);
});

test("跨色边界的块被抹成中间色", () => {
  // 4×4，两半各 2 列，size=100 → 4 像素一块覆盖整图，平均 = (40+200)/2
  const data = make(4, 4, (x) => (x < 2 ? [40, 40, 40, 255] : [200, 200, 200, 255]));
  pixelate(data, 4, 4, { size: 100, shape: "square", strength: 100 });
  for (const x of [0, 1, 2, 3]) {
    const v = px(data, 4, x, 2);
    assert.ok(Math.abs(v[0] - 120) <= 1, `x=${x} 得到 ${v[0]}`);
  }
});

test("强度一半只走一半", () => {
  const src = make(4, 4, (x) => (x < 2 ? [40, 40, 40, 255] : [200, 200, 200, 255]));
  const full = new Uint8ClampedArray(src);
  const half = new Uint8ClampedArray(src);
  pixelate(full, 4, 4, { size: 100, strength: 100 });
  pixelate(half, 4, 4, { size: 100, strength: 50 });
  const f = px(full, 4, 0, 0)[0];
  const h = px(half, 4, 0, 0)[0];
  assert.ok(Math.abs(f - 120) <= 1);
  assert.ok(h > 50 && h < 100, `半强度应是 40→120 的一半，得到 ${h}`);
});

// 20×20 一整块（size=100 × 短边 20 → 块边长 20），左半 0、右半 255，平均约 128。
// 平均色和两个原色都分得开，所以"被填成平均"和"原地没动"一眼能区分。
const twoTone = () => make(20, 20, (x) => (x < 10 ? [0, 0, 0, 255] : [255, 255, 255, 255]));

test("圆点只填内切圆", () => {
  const data = twoTone();
  const r = pixelate(data, 20, 20, { size: 100, shape: "dot", strength: 100 });
  assert.equal(r.block, 20);
  assert.ok(Math.abs(px(data, 20, 10, 10)[0] - 128) <= 2, "圆心被填成平均色");
  assert.equal(px(data, 20, 0, 0)[0], 0, "角上在内切圆外面，原地不动");
});

test("菱形填的是菱形不是圆", () => {
  const data = twoTone();
  const dot = twoTone();
  pixelate(data, 20, 20, { size: 100, shape: "diamond", strength: 100 });
  pixelate(dot, 20, 20, { size: 100, shape: "dot", strength: 100 });
  // (3,3)：dx = dy = (3.5-10)/10 = -0.65 → 圆 0.845 在内、菱形 1.3 在外
  assert.ok(Math.abs(px(data, 20, 10, 10)[0] - 128) <= 2, "中心被填");
  assert.ok(Math.abs(px(data, 20, 10, 1)[0] - 128) <= 2, "正上方 0.9 仍在菱形内");
  assert.equal(px(data, 20, 3, 3)[0], 0, "斜角 45° 处菱形在外面，原地不动");
  assert.ok(Math.abs(px(dot, 20, 3, 3)[0] - 128) <= 2, "同一个点在圆点里是内侧");
});

test("整块全透明不动", () => {
  const data = make(8, 8, (x) => (x < 4 ? [10, 10, 10, 0] : [200, 200, 200, 255]));
  pixelate(data, 8, 8, { size: 50, shape: "square", strength: 100 });
  assert.deepEqual(px(data, 8, 0, 0), [10, 10, 10, 0], "透明块的 RGB 不该被改写");
  assert.equal(px(data, 8, 7, 7)[0], 200);
});

test("透明像素不参与平均也不算被改", () => {
  // 一块里只有一个不透明像素，平均就该是它自己的颜色
  const data = make(4, 4, (x, y) => (x === 0 && y === 0 ? [90, 120, 30, 255] : [0, 0, 0, 0]));
  const r = pixelate(data, 4, 4, { size: 100, shape: "square", strength: 100 });
  assert.equal(r.touched, true);
  assert.deepEqual(px(data, 4, 0, 0), [90, 120, 30, 255]);
  assert.equal(px(data, 4, 2, 2)[3], 0, "alpha 不动");
});

test("alpha 一律不改", () => {
  const data = make(10, 10, (x) => (x < 5 ? [30, 30, 30, 128] : [220, 220, 220, 200]));
  pixelate(data, 10, 10, { size: 100, shape: "square", strength: 100 });
  assert.equal(px(data, 10, 0, 0)[3], 128);
  assert.equal(px(data, 10, 9, 9)[3], 200);
});

test("非整数尺寸也不越界", () => {
  const data = make(7, 5, () => [1, 2, 3, 255]);
  const r = pixelate(data, 7.9, 5.4, { size: 30, shape: "square", strength: 100 });
  assert.equal(r.touched, true);
  assert.equal(data.length, 7 * 5 * 4);
});

test("同参数两次结果一致", () => {
  const a = make(24, 18, (x, y) => [(x * 9) % 256, (y * 13) % 256, (x + y) % 256, 255]);
  const b = new Uint8ClampedArray(a);
  pixelate(a, 24, 18, { size: 25, shape: "dot", strength: 70 });
  pixelate(b, 24, 18, { size: 25, shape: "dot", strength: 70 });
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("块越大相邻像素越一致", () => {
  const mk = () => make(40, 40, (x, y) => [(x * 31 + y * 17) % 256, (x * 7) % 256, (y * 11) % 256, 255]);
  const flat = (d) => {
    let same = 0;
    let total = 0;
    for (let y = 0; y < 40; y += 1) {
      for (let x = 0; x < 39; x += 1) {
        const a = (y * 40 + x) * 4;
        total += 1;
        if (d[a] === d[a + 4] && d[a + 1] === d[a + 5] && d[a + 2] === d[a + 6]) same += 1;
      }
    }
    return same / total;
  };
  const small = mk();
  const big = mk();
  pixelate(small, 40, 40, { size: 5, shape: "square", strength: 100 });
  pixelate(big, 40, 40, { size: 50, shape: "square", strength: 100 });
  assert.ok(flat(big) > flat(small) + 0.3, `大块邻近同色率 ${flat(big)} 应远高于小块 ${flat(small)}`);
});

test("1×1 与零尺寸不崩", () => {
  const one = make(1, 1, () => [77, 88, 99, 255]);
  assert.equal(pixelate(one, 1, 1, { size: 50, shape: "dot", strength: 100 }).touched, true);
  assert.deepEqual(px(one, 1, 0, 0), [77, 88, 99, 255]);

  const empty = new Uint8ClampedArray(0);
  assert.equal(pixelate(empty, 0, 0, { size: 50 }).touched, false);
});

test("返回实际块大小", () => {
  const data = make(100, 60, () => [10, 10, 10, 255]);
  assert.equal(pixelate(data, 100, 60, { size: 20 }).block, 12);
});

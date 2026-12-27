import test from "node:test";
import assert from "node:assert/strict";

import {
  applyPerspective,
  clampQuad,
  isIdentityQuad,
  orderQuad,
  quadSize,
  squareToQuad,
} from "../src/core/perspective.js";

const near = (a, b, tol = 0.01) => Math.abs(a - b) <= tol;

/** 建一张 w×h 的 RGBA 缓冲，每个像素颜色由 (x,y) 唯一决定，方便验证采样落点。 */
function sample(w, h) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      data[i] = x * 3;
      data[i + 1] = y * 5;
      data[i + 2] = (x + y) * 2;
      data[i + 3] = 255;
    }
  }
  return data;
}

const pixel = (data, w, x, y) => {
  const i = (y * w + x) * 4;
  return [data[i], data[i + 1], data[i + 2], data[i + 3]];
};

test("orderQuad 把四个角排成 左上 右上 右下 左下", () => {
  const messy = [
    { x: 80, y: 70 },
    { x: 5, y: 6 },
    { x: 78, y: 4 },
    { x: 4, y: 72 },
  ];
  assert.deepEqual(orderQuad(messy), [
    { x: 5, y: 6 },
    { x: 78, y: 4 },
    { x: 80, y: 70 },
    { x: 4, y: 72 },
  ]);
});

test("orderQuad 点数不对返回 null", () => {
  assert.equal(orderQuad(null), null);
  assert.equal(orderQuad([]), null);
  assert.equal(orderQuad([{ x: 1, y: 1 }]), null);
});

test("clampQuad 把角夹进图内并取整", () => {
  const q = clampQuad(
    [
      { x: -20, y: -8 },
      { x: 999, y: 3 },
      { x: 998, y: 998 },
      { x: -3, y: 400 },
    ],
    100,
    80,
  );
  assert.deepEqual(q, [
    { x: 0, y: 0 },
    { x: 99, y: 3 },
    { x: 99, y: 79 },
    { x: 0, y: 79 },
  ]);
});

test("四个角没动就是没校正", () => {
  const flat = [
    { x: 0, y: 0 },
    { x: 640, y: 0 },
    { x: 640, y: 480 },
    { x: 0, y: 480 },
  ];
  // 右下角用 width-1 / height-1
  const exact = [
    { x: 0, y: 0 },
    { x: 639, y: 0 },
    { x: 639, y: 479 },
    { x: 0, y: 479 },
  ];
  assert.equal(isIdentityQuad(exact, 640, 480), true);
  // 差 1px 在默认容差内（拖到边上的手感容差），差 2px 才算挪过
  assert.equal(isIdentityQuad(flat, 640, 480), true);
  assert.equal(isIdentityQuad(flat, 640, 480, 0), false);
  exact[2].x = 600;
  assert.equal(isIdentityQuad(exact, 640, 480), false);
});

test("输出尺寸取对边里最长的那条", () => {
  assert.deepEqual(quadSize([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }, { x: 0, y: 50 }]), {
    width: 100,
    height: 50,
  });
  // 梯形：下边比上边长，左侧边是斜的（长度 hypot(30,60) ≈ 67）
  assert.deepEqual(quadSize([{ x: 10, y: 0 }, { x: 90, y: 0 }, { x: 120, y: 60 }, { x: -20, y: 60 }]), {
    width: 140,
    height: 67,
  });
});

test("平行四边形退化成仿射：g 和 h 都是 0", () => {
  const m = squareToQuad([{ x: 10, y: 10 }, { x: 60, y: 10 }, { x: 80, y: 70 }, { x: 30, y: 70 }]);
  assert.equal(m.g, 0);
  assert.equal(m.h, 0);
  assert.equal(m.c, 10);
  assert.equal(m.f, 10);
});

test("矩阵把单位正方形的四个角精确送到四边形的四个角", () => {
  const quad = [
    { x: 12, y: 30 },
    { x: 140, y: 8 },
    { x: 120, y: 96 },
    { x: 24, y: 88 },
  ];
  const m = squareToQuad(quad);
  const at = (u, v) => {
    const w = m.g * u + m.h * v + 1;
    return { x: (m.a * u + m.b * v + m.c) / w, y: (m.d * u + m.e * v + m.f) / w };
  };
  const corners = [
    [0, 0, quad[0]],
    [1, 0, quad[1]],
    [1, 1, quad[2]],
    [0, 1, quad[3]],
  ];
  for (const [u, v, want] of corners) {
    const got = at(u, v);
    assert.ok(near(got.x, want.x, 0.001), `u=${u} v=${v} x ${got.x} != ${want.x}`);
    assert.ok(near(got.y, want.y, 0.001), `u=${u} v=${v} y ${got.y} != ${want.y}`);
  }
});

test("四边形塌成一点时采样仍返回合法缓冲，不抛异常", () => {
  const src = sample(8, 8);
  const dot = [
    { x: 3, y: 3 },
    { x: 3, y: 3 },
    { x: 3, y: 3 },
    { x: 3, y: 3 },
  ];
  const out = applyPerspective(src, 8, 8, dot, 4, 4);
  assert.equal(out.length, 4 * 4 * 4);
  // 所有采样点都落在同一个源像素上
  const want = pixel(src, 8, 3, 3);
  for (let i = 0; i < out.length; i += 4) {
    assert.deepEqual([out[i], out[i + 1], out[i + 2], out[i + 3]], want);
  }
});

test("四个角就是整张图时，输出与原图逐像素相同", () => {
  const w = 16;
  const h = 12;
  const src = sample(w, h);
  const quad = [
    { x: 0, y: 0 },
    { x: w - 1, y: 0 },
    { x: w - 1, y: h - 1 },
    { x: 0, y: h - 1 },
  ];
  const out = applyPerspective(src, w, h, quad, w, h);
  assert.equal(out.length, src.length);
  for (let i = 0; i < src.length; i++) {
    if (src[i] !== out[i]) assert.fail(`第 ${i} 个字节不同：${src[i]} != ${out[i]}`);
  }
});

test("框住内部一块矩形，输出就是那块内容", () => {
  const w = 10;
  const h = 10;
  const src = sample(w, h);
  const quad = [
    { x: 2, y: 3 },
    { x: 5, y: 3 },
    { x: 5, y: 7 },
    { x: 2, y: 7 },
  ];
  const out = applyPerspective(src, w, h, quad, 4, 5);
  // 四角对齐：输出左上 = 源 (2,3)，右下 = 源 (5,7)
  assert.deepEqual(pixel(out, 4, 0, 0), pixel(src, w, 2, 3));
  assert.deepEqual(pixel(out, 4, 3, 4), pixel(src, w, 5, 7));
  assert.deepEqual(pixel(out, 4, 0, 4), pixel(src, w, 2, 7));
  assert.deepEqual(pixel(out, 4, 3, 0), pixel(src, w, 5, 3));
});

test("梯形校正后中间的行是插值出来的，不会留空洞", () => {
  const w = 40;
  const h = 20;
  const src = sample(w, h);
  const quad = [
    { x: 0, y: 0 },
    { x: 39, y: 0 },
    { x: 30, y: 19 },
    { x: 9, y: 19 },
  ];
  const out = applyPerspective(src, w, h, quad, 40, 20);
  for (let y = 0; y < 20; y++) {
    for (let x = 0; x < 40; x++) {
      assert.equal(pixel(out, 40, x, y)[3], 255, `(${x},${y}) 应该是实的`);
    }
  }
});

test("源图越界按边缘补齐，不会读到垃圾值", () => {
  const w = 4;
  const h = 4;
  const src = sample(w, h);
  // 四边形超出图片范围
  const quad = [
    { x: -10, y: -10 },
    { x: 20, y: -10 },
    { x: 20, y: 20 },
    { x: -10, y: 20 },
  ];
  const out = applyPerspective(src, w, h, quad, 8, 8);
  assert.equal(out.length, 8 * 8 * 4);
  for (let i = 3; i < out.length; i += 4) assert.equal(out[i], 255);
});

test("1×1 输出不除零", () => {
  const src = sample(4, 4);
  const quad = [
    { x: 0, y: 0 },
    { x: 3, y: 0 },
    { x: 3, y: 3 },
    { x: 0, y: 3 },
  ];
  const out = applyPerspective(src, 4, 4, quad, 1, 1);
  assert.equal(out.length, 4);
  assert.equal(out[3], 255);
});

test("src 为空时给全透明的空缓冲，不抛异常", () => {
  const out = applyPerspective(null, 4, 4, null, 2, 2);
  assert.equal(out.length, 16);
  assert.equal(out[3], 0);
});

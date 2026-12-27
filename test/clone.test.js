import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MAX_STROKES,
  MAX_RADIUS,
  MIN_RADIUS,
  cloneStamp,
  clampStroke,
  isIdentity,
  normalize,
  strokeCoverage,
} from "../src/core/clone.js";

/** 造一张图：paint(x, y) 返回灰度值，或 [r,g,b,a] */
function image(width, height, paint) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) << 2;
      const v = paint(x, y);
      const px = Array.isArray(v) ? v : [v, v, v, 255];
      data[i] = px[0];
      data[i + 1] = px[1];
      data[i + 2] = px[2];
      data[i + 3] = px.length > 3 ? px[3] : 255;
    }
  }
  return data;
}

function at(data, width, x, y) {
  const i = (y * width + x) << 2;
  return [data[i], data[i + 1], data[i + 2], data[i + 3]];
}

/** 左半红、右半蓝，边界在 x = width/2 */
function halfImage(width, height) {
  return image(width, height, (x) => (x < width / 2 ? [210, 40, 40, 255] : [40, 50, 210, 255]));
}

const RED = [210, 40, 40, 255];
const BLUE = [40, 50, 210, 255];

/** 一笔：把圆心 (0.62, 0.5) 处的蓝刷成取样点 (0.12, 0.5) 处的红 */
function oneStroke(extra = {}) {
  return {
    x0: 0.62,
    y0: 0.5,
    x1: 0.62,
    y1: 0.5,
    sx: 0.12,
    sy: 0.5,
    r: 0.12,
    feather: 0,
    opacity: 1,
    ...extra,
  };
}

test("normalize 把越界值夹回范围", () => {
  const o = normalize({ strokes: [oneStroke({ r: 9, feather: 3, opacity: -2 })], opacity: 400 });
  assert.equal(o.opacity, 100);
  assert.equal(o.strokes.length, 1);
  assert.equal(o.strokes[0].r, MAX_RADIUS);
  assert.equal(o.strokes[0].feather, 1);
  assert.equal(o.strokes[0].opacity, 0);
});

test("normalize 里空串与 null 都回落默认，不传参等于默认", () => {
  const s = clampStroke({ x0: "", y0: null, r: undefined, sx: "" });
  assert.equal(s.x0, 0.5);
  assert.equal(s.y0, 0.5);
  assert.equal(s.r, 0.06);
  // 没给取样点就落在落笔处（等于原位不动）
  assert.equal(s.sx, 0.5);
  const d = normalize();
  assert.deepEqual(d.strokes, []);
  assert.equal(d.opacity, DEFAULT.opacity);
});

test("clampStroke 缺省取样点等于落笔点，半径不会小于下限", () => {
  const s = clampStroke({ x0: 0.3, y0: 0.4, r: 0.0001 });
  assert.equal(s.sx, 0.3);
  assert.equal(s.sy, 0.4);
  assert.equal(s.r, MIN_RADIUS);
});

test("isIdentity 只在没笔画或强度归零时为真", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({ strokes: [oneStroke()] }), false);
  assert.equal(isIdentity({ strokes: [oneStroke()], opacity: 0 }), true);
  assert.equal(isIdentity({ strokes: [oneStroke()], opacity: 40 }), false);
});

test("强度为 0 时一个字节都不动", () => {
  const d = halfImage(80, 40);
  const before = d.slice();
  const r = cloneStamp(d, 80, 40, { strokes: [oneStroke()], opacity: 0 });
  assert.deepEqual(Array.from(d), Array.from(before));
  assert.equal(r.touched, 0);
  assert.equal(r.strokes, 0);
});

test("目标处变成源色，源处自己一个字节都不变", () => {
  const d = halfImage(80, 40);
  const before = d.slice();
  const r = cloneStamp(d, 80, 40, { strokes: [oneStroke()] });
  assert.ok(r.touched > 0);
  assert.deepEqual(at(d, 80, 50, 20), RED);
  assert.deepEqual(at(d, 80, 5, 20), at(before, 80, 5, 20));
  assert.deepEqual(at(d, 80, 5, 20), RED);
});

test("偏移量整笔固定：一笔划过去，源区域是平行搬过来的", () => {
  // 左边 62% 是红，右边是蓝；一笔从 (0.65,0.3) 划到 (0.8,0.7)，
  // 取样点偏左 0.3，整笔的源都落在红区里 —— 所以划到哪抄到的都是同一块红。
  const d = image(120, 60, (x) => (x < 74 ? [210, 40, 40, 255] : [40, 50, 210, 255]));
  const stroke = { x0: 0.65, y0: 0.3, x1: 0.8, y1: 0.7, sx: 0.35, sy: 0.3, r: 0.06, feather: 0, opacity: 1 };
  cloneStamp(d, 120, 60, { strokes: [stroke] });
  // 落笔处、中点、收笔处都该抄到红
  assert.deepEqual(at(d, 120, 77, 18), RED);
  assert.deepEqual(at(d, 120, 86, 30), RED);
  assert.deepEqual(at(d, 120, 96, 42), RED);
});

test("软边让边缘成为过渡色，不是硬切的圈", () => {
  const hard = halfImage(80, 40);
  const soft = halfImage(80, 40);
  cloneStamp(hard, 80, 40, { strokes: [oneStroke({ feather: 0 })] });
  cloneStamp(soft, 80, 40, { strokes: [oneStroke({ feather: 1 })] });
  // 圆心在 x≈49.5，半径 4.8；取圆外 1.2 像素处：硬边仍是蓝，软边已被掺红
  const edgeHard = at(hard, 80, 55, 20);
  const edgeSoft = at(soft, 80, 55, 20);
  assert.deepEqual(edgeHard, BLUE);
  assert.ok(edgeSoft[0] > BLUE[0] + 20, `软边应该有红渗出来，实际 ${edgeSoft[0]}`);
});

test("不透明度是比例：半强度落在中间", () => {
  const full = halfImage(80, 40);
  const half = halfImage(80, 40);
  const none = halfImage(80, 40);
  cloneStamp(full, 80, 40, { strokes: [oneStroke({ opacity: 1 })] });
  cloneStamp(half, 80, 40, { strokes: [oneStroke({ opacity: 0.5 })] });
  cloneStamp(none, 80, 40, { strokes: [oneStroke({ opacity: 0 })] });
  const f = at(full, 80, 50, 20)[0];
  const h = at(half, 80, 50, 20)[0];
  const n = at(none, 80, 50, 20)[0];
  assert.equal(f, RED[0]);
  assert.equal(n, BLUE[0]);
  assert.ok(h > n && h < f, `半强度应落在 ${n} 与 ${f} 之间，实际 ${h}`);
});

test("源是透明的就不刷，不会把目标凿出洞", () => {
  // 左半透明、右半不透明蓝
  const d = image(80, 40, (x) => (x < 40 ? [0, 0, 0, 0] : [40, 50, 210, 255]));
  const r = cloneStamp(d, 80, 40, { strokes: [oneStroke()] });
  assert.equal(r.touched, 0);
  assert.deepEqual(at(d, 80, 50, 20), BLUE);
});

test("目标 alpha 不被改写", () => {
  const d = halfImage(80, 40);
  // 把目标处 alpha 改成 128
  for (let y = 0; y < 40; y++) {
    for (let x = 40; x < 80; x++) d[((y * 80 + x) << 2) + 3] = 128;
  }
  cloneStamp(d, 80, 40, { strokes: [oneStroke()] });
  assert.equal(at(d, 80, 50, 20)[3], 128);
  assert.deepEqual(at(d, 80, 50, 20).slice(0, 3), RED.slice(0, 3));
});

test("目标处本来就是透明的，不往上刷", () => {
  const d = image(80, 40, (x, y) => (x >= 40 && Math.abs(y - 20) < 3 ? [0, 0, 0, 0] : x < 40 ? [210, 40, 40, 255] : [40, 50, 210, 255]));
  const r = cloneStamp(d, 80, 40, { strokes: [oneStroke()] });
  const hole = at(d, 80, 50, 20);
  assert.equal(hole[3], 0);
  // 洞以外的地方照样刷上了
  assert.ok(r.touched > 0);
});

test("取样点跑到画面外时夹取，不补黑边", () => {
  const d = halfImage(80, 40);
  cloneStamp(d, 80, 40, { strokes: [{ x0: 0.5, y0: 0.5, x1: 0.5, y1: 0.5, sx: -1.2, sy: 0.5, r: 0.2, feather: 0, opacity: 1 }] });
  const px = at(d, 80, 39, 20);
  // 夹到最左一列，是红而不是黑
  assert.deepEqual(px, RED);
});

test("同一个参数刷两次结果一致", () => {
  const a = halfImage(90, 50);
  const b = halfImage(90, 50);
  const opts = { strokes: [oneStroke({ r: 0.2, feather: 0.5 })], opacity: 70 };
  cloneStamp(a, 90, 50, opts);
  cloneStamp(b, 90, 50, opts);
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("笔画数超过上限时只留最后 MAX_STROKES 笔", () => {
  const strokes = [];
  for (let i = 0; i < MAX_STROKES + 25; i++) strokes.push(oneStroke({ r: 0.02 }));
  const o = normalize({ strokes });
  assert.equal(o.strokes.length, MAX_STROKES);
});

test("空笔画、1×1 图、坏输入都不崩", () => {
  assert.deepEqual(cloneStamp(new Uint8ClampedArray(4 * 100), 10, 10, { strokes: [] }), { touched: 0, strokes: 0 });
  const tiny = new Uint8ClampedArray([10, 20, 30, 255]);
  assert.doesNotThrow(() => cloneStamp(tiny, 1, 1, { strokes: [oneStroke({ r: 0.5 })] }));
  assert.doesNotThrow(() => cloneStamp(new Uint8ClampedArray(0), 0, 0, { strokes: [oneStroke()] }));
  assert.doesNotThrow(() => cloneStamp(new Uint8ClampedArray(4 * 16), 4, 4, null));
});

test("返回值带 touched 与 strokes", () => {
  const d = halfImage(80, 40);
  const r = cloneStamp(d, 80, 40, { strokes: [oneStroke(), oneStroke({ x0: 0.7, y0: 0.4, x1: 0.7, y1: 0.4 })] });
  assert.equal(r.strokes, 2);
  assert.ok(r.touched > 0);
});

test("strokeCoverage 随笔画变大，且不超过 1", () => {
  const small = strokeCoverage({ strokes: [oneStroke({ r: 0.05 })] }, 120, 120);
  const big = strokeCoverage({ strokes: [oneStroke({ r: 0.3 })] }, 120, 120);
  assert.equal(strokeCoverage({ strokes: [] }, 120, 120), 0);
  assert.ok(small > 0 && small < big);
  assert.ok(big <= 1);
});

test("strokeCoverage 数的是铺开的面积，不是笔画条数", () => {
  // 两笔叠在同一处，与两笔隔开放，覆盖应该差很多
  const p = { x0: 0.3, y0: 0.5, x1: 0.3, y1: 0.5, sx: 0.1, sy: 0.5, r: 0.1, feather: 0, opacity: 1 };
  const stacked = strokeCoverage({ strokes: [p, { ...p, x0: 0.31, y0: 0.5, x1: 0.31, y1: 0.5 }] }, 160, 160);
  const spread = strokeCoverage({ strokes: [p, { ...p, x0: 0.72, y0: 0.5, x1: 0.72, y1: 0.5 }] }, 160, 160);
  assert.ok(spread > stacked * 1.5, `散开应比叠着覆盖大得多：${spread} vs ${stacked}`);
});

test("半径按短边折算：横图与竖图同一个 r 刷出来的圆一样大", () => {
  // 两边短边都是 100，r = 0.2 就该都是 20 像素半径
  const wide = halfImage(200, 100);
  const tall = halfImage(100, 200);
  const stroke = { x0: 0.5, y0: 0.5, x1: 0.5, y1: 0.5, sx: 0.2, sy: 0.2, r: 0.2, feather: 0, opacity: 1 };
  const a = cloneStamp(wide, 200, 100, { strokes: [stroke] });
  const b = cloneStamp(tall, 100, 200, { strokes: [stroke] });
  assert.ok(a.touched > 0);
  // 圆被画面边界切掉的部分不同，但圆心附近的半径一致：取圆内 5 像素外的点检查
  assert.ok(Math.abs(a.touched - b.touched) / a.touched < 0.15, `${a.touched} vs ${b.touched}`);
});

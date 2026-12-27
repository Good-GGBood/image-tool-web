import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MAX_RADIUS,
  MAX_ZOOM,
  MIN_RADIUS,
  MIN_ZOOM,
  isIdentity,
  loupe,
  normalize,
  radiusOf,
  zoomOf,
} from "../src/core/loupe.js";

/** 造一张图：paint(x, y) 返回灰度值，或 [r,g,b,a] */
function image(width, height, paint) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = paint(x, y);
      const i = (y * width + x) * 4;
      if (Array.isArray(v)) {
        data[i] = v[0];
        data[i + 1] = v[1];
        data[i + 2] = v[2];
        data[i + 3] = v[3] ?? 255;
      } else {
        data[i] = v;
        data[i + 1] = v;
        data[i + 2] = v;
        data[i + 3] = 255;
      }
    }
  }
  return data;
}

const at = (data, width, x, y) => {
  const i = (y * width + x) * 4;
  return [data[i], data[i + 1], data[i + 2], data[i + 3]];
};

/** 棋盘：格子 2 像素，放大后必然变粗 */
const checker = (width, height, cell = 2) =>
  image(width, height, (x, y) => ((Math.floor(x / cell) + Math.floor(y / cell)) % 2 ? 30 : 225));

/** 取一个窗口里「相邻像素差的绝对值和」，越花越大 */
function detail(data, width, cx, cy, half = 6) {
  let sum = 0;
  for (let y = cy - half; y < cy + half; y++) {
    for (let x = cx - half; x < cx + half; x++) {
      const a = data[(y * width + x) * 4];
      const b = data[(y * width + x + 1) * 4];
      sum += Math.abs(a - b);
    }
  }
  return sum / (2 * half) / (2 * half);
}

const mid = (extra) => ({ cx: 0.5, cy: 0.5, radius: 0.3, ring: 0, shadow: 0, ...extra });

test("normalize 把越界值夹回范围", () => {
  const o = normalize({ amount: 500, cx: -3, cy: 9, radius: 99, zoom: 99, edge: -1, ring: 999, shadow: -8 });
  assert.equal(o.amount, 100);
  assert.equal(o.cx, 0);
  assert.equal(o.cy, 1);
  assert.equal(o.radius, MAX_RADIUS);
  assert.equal(o.zoom, MAX_ZOOM);
  assert.equal(o.edge, 0);
  assert.equal(o.ring, 100);
  assert.equal(o.shadow, 0);
});

test("normalize 空串与 null 回落默认", () => {
  const o = normalize({ amount: "", cx: null, radius: undefined, zoom: "abc" });
  assert.equal(o.amount, DEFAULT.amount);
  assert.equal(o.cx, DEFAULT.cx);
  assert.equal(o.radius, DEFAULT.radius);
  assert.equal(o.zoom, DEFAULT.zoom);
});

test("normalize 不传参等于默认", () => {
  assert.deepEqual(normalize(), normalize(DEFAULT));
});

test("isIdentity 只在强度为 0 时为真", () => {
  assert.equal(isIdentity(), true);
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({ amount: 0.4 }), true);
  assert.equal(isIdentity({ amount: 1 }), false);
});

test("zoomOf 夹在 1 到 8 之间", () => {
  assert.equal(zoomOf(0.2), MIN_ZOOM);
  assert.equal(zoomOf(50), MAX_ZOOM);
  assert.equal(zoomOf("3"), 3);
  assert.equal(zoomOf(null), DEFAULT.zoom);
});

test("radiusOf 按短边折算", () => {
  // 400×200 的短边是 200，0.25 应当得到 50 像素
  assert.equal(radiusOf(0.25, 400, 200), 50);
  // 反过来一样：同一组参数在竖图上是同一个半径
  assert.equal(radiusOf(0.25, 200, 400), 50);
  assert.equal(radiusOf(0.01, 400, 200), 200 * MIN_RADIUS);
  assert.equal(radiusOf(5, 400, 200), 200 * MAX_RADIUS);
});

test("强度为 0 时一个字节都不改", () => {
  const before = checker(64, 64);
  const after = before.slice();
  const res = loupe(after, 64, 64, mid({ amount: 0, zoom: 4 }));
  assert.equal(res.touched, 0);
  assert.deepEqual(Array.from(after), Array.from(before));
});

test("圈外的像素原样不动（没开投影和描边）", () => {
  const before = checker(80, 80);
  const after = before.slice();
  loupe(after, 80, 80, mid({ amount: 100, zoom: 3 }));
  // 圆心 (39.5, 39.5)、半径 0.3×80 = 24，所以角上是圈外
  assert.deepEqual(at(after, 80, 2, 2), at(before, 80, 2, 2));
  assert.deepEqual(at(after, 80, 77, 77), at(before, 80, 77, 77));
});

test("圈里被放大：细节变粗", () => {
  const before = checker(80, 80);
  const after = before.slice();
  loupe(after, 80, 80, mid({ amount: 100, zoom: 3 }));
  const d0 = detail(before, 80, 40, 40);
  const d1 = detail(after, 80, 40, 40);
  assert.ok(d1 < d0 * 0.75, `放大后应当变粗：${d0.toFixed(1)} → ${d1.toFixed(1)}`);
});

test("倍数越大越粗", () => {
  const a = checker(80, 80);
  const b = checker(80, 80);
  loupe(a, 80, 80, mid({ amount: 100, zoom: 2 }));
  loupe(b, 80, 80, mid({ amount: 100, zoom: 5 }));
  assert.ok(detail(b, 80, 40, 40) < detail(a, 80, 40, 40));
});

test("半强度落在原图与满强度之间", () => {
  const base = checker(80, 80);
  const half = base.slice();
  const full = base.slice();
  loupe(half, 80, 80, mid({ amount: 50, zoom: 4 }));
  loupe(full, 80, 80, mid({ amount: 100, zoom: 4 }));
  const dBase = detail(base, 80, 40, 40);
  const dHalf = detail(half, 80, 40, 40);
  const dFull = detail(full, 80, 40, 40);
  assert.ok(dFull < dHalf && dHalf < dBase, `${dFull} < ${dHalf} < ${dBase}`);
});

test("半径按短边走：横图与竖图同一个圈", () => {
  const wide = checker(120, 60);
  const tall = checker(60, 120);
  const rw = loupe(wide, 120, 60, mid({ amount: 100 })).radius;
  const rt = loupe(tall, 60, 120, mid({ amount: 100 })).radius;
  assert.equal(rw, rt);
  assert.equal(rw, 60 * 0.3);
});

test("描边把圆周上的像素染成环色", () => {
  const flat = image(80, 80, () => 100);
  const plain = flat.slice();
  const ringed = flat.slice();
  loupe(plain, 80, 80, mid({ amount: 100, ring: 0 }));
  loupe(ringed, 80, 80, mid({ amount: 100, ring: 100, ringColor: "#ff0000" }));
  // 半径 24，圆心 (39.5, 39.5) → (63, 39) 正好落在圆周上
  const p = at(plain, 80, 63, 39);
  const q = at(ringed, 80, 63, 39);
  assert.ok(q[0] > p[0] + 40, `环色没染上：${p} → ${q}`);
  assert.ok(q[1] < p[1] - 20 && q[2] < p[2] - 20);
});

test("描边为 0 时圆周不变色", () => {
  const flat = image(80, 80, () => 100);
  const a = flat.slice();
  const b = flat.slice();
  loupe(a, 80, 80, mid({ amount: 100, ring: 0 }));
  loupe(b, 80, 80, mid({ amount: 0, ring: 0 }));
  assert.deepEqual(at(a, 80, 63, 39), at(b, 80, 63, 39));
});

test("投影只在圈外压暗，圈心里一点不变", () => {
  const flat = image(80, 80, () => 180);
  const withShadow = flat.slice();
  const without = flat.slice();
  loupe(withShadow, 80, 80, mid({ amount: 100, shadow: 100 }));
  loupe(without, 80, 80, mid({ amount: 100, shadow: 0 }));
  // 圆心在纯色图上放大后还是纯色，投影也不该动它
  assert.equal(at(withShadow, 80, 40, 40)[0], 180);
  // 紧贴圆周外侧的像素被压暗
  const outer = at(withShadow, 80, 66, 39)[0];
  assert.ok(outer < 180, `圈外没有投影：${outer}`);
});

test("透明像素不动，alpha 也不改", () => {
  const data = image(80, 80, (x, y) => (x < 40 ? [0, 0, 0, 0] : [200, 60, 60, 255]));
  const res = loupe(data, 80, 80, mid({ amount: 100, zoom: 4 }));
  assert.equal(data[0 * 80 * 4 + 3], 0);
  assert.equal(at(data, 80, 30, 40)[3], 0);
  assert.equal(at(data, 80, 60, 40)[3], 255);
  assert.ok(res.touched > 0);
});

test("同样参数跑两次结果一致", () => {
  const a = checker(80, 80);
  const b = checker(80, 80);
  const o = mid({ amount: 80, zoom: 2.5, ring: 60, shadow: 40 });
  loupe(a, 80, 80, o);
  loupe(b, 80, 80, o);
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("返回值带圆的几何信息", () => {
  const res = loupe(checker(80, 60), 80, 60, mid({ amount: 100, zoom: 4, radius: 0.25 }));
  assert.equal(res.radius, 60 * 0.25);
  assert.equal(res.zoom, 4);
  assert.equal(res.cx, 0.5 * 79);
  assert.equal(res.cy, 0.5 * 59);
});

test("坏输入不抛", () => {
  assert.doesNotThrow(() => loupe(new Uint8ClampedArray(4), 1, 1, { amount: 100 }));
  assert.doesNotThrow(() => loupe(new Uint8ClampedArray(0), 0, 0, null));
  assert.doesNotThrow(() => loupe(checker(8, 8), 8, 8, { zoom: NaN, radius: NaN }));
});

test("NaN 的环色回落白色", () => {
  assert.equal(normalize({ ringColor: NaN }).ringColor, DEFAULT.ringColor);
  assert.equal(normalize({ ringColor: "" }).ringColor, DEFAULT.ringColor);
});

test("圆心挪到角上也不会越界", () => {
  const data = checker(60, 60);
  assert.doesNotThrow(() => loupe(data, 60, 60, { amount: 100, cx: 0, cy: 0, radius: 0.9, zoom: 3 }));
  assert.doesNotThrow(() => loupe(data, 60, 60, { amount: 100, cx: 1, cy: 1, radius: 0.9, zoom: 3 }));
});

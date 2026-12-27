import test from "node:test";
import assert from "node:assert/strict";

const {
  SIZE,
  NODES,
  POINTS,
  MAX_OFFSET,
  DEFAULT,
  PRESETS,
  normalize,
  isIdentity,
  presetOf,
  nodeAt,
  moveNode,
  resetNodes,
  offsetAt,
  meshWarp,
} = await import("../src/core/meshwarp.js");

function image(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const p = fn(x, y);
      d[i] = p[0];
      d[i + 1] = p[1];
      d[i + 2] = p[2];
      d[i + 3] = p.length > 3 ? p[3] : 255;
    }
  }
  return d;
}

function at(d, w, x, y) {
  const i = (y * w + x) * 4;
  return [d[i], d[i + 1], d[i + 2], d[i + 3]];
}

function same(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** 竖条纹：每一列一个颜色，位移一看就知道 */
const stripes = (w, h) => image(w, h, (x) => [x % 2 ? 240 : 20, 120, 60]);

test("常量自洽", () => {
  assert.equal(NODES, SIZE + 1);
  assert.equal(POINTS, NODES * NODES * 2);
  assert.equal(POINTS, 50);
  assert.ok(MAX_OFFSET > 0 && MAX_OFFSET <= 1);
});

test("DEFAULT 是恒等", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity(), true);
  assert.equal(isIdentity({}), true);
});

test("normalize 夹值、补零、坏输入回落", () => {
  const o = normalize({ amount: 500, points: [9, -9, 0.2] });
  assert.equal(o.amount, 100);
  assert.equal(o.points.length, POINTS);
  assert.equal(o.points[0], MAX_OFFSET);
  assert.equal(o.points[1], -MAX_OFFSET);
  assert.ok(Math.abs(o.points[2] - 0.2) < 1e-9);
  assert.equal(o.points[POINTS - 1], 0);
  assert.equal(normalize(null).amount, DEFAULT.amount);
  assert.equal(normalize({ amount: "abc" }).amount, DEFAULT.amount);
  assert.equal(normalize({ points: "nope" }).points.length, POINTS);
});

test("强度 0 一律算没改动", () => {
  const p = presetOf("bend");
  assert.equal(isIdentity({ ...p, amount: 0 }), true);
});

test("位移全部贴着 0 也算没改动", () => {
  const points = new Array(POINTS).fill(0.001);
  assert.equal(isIdentity({ amount: 100, points }), true);
  const bigger = points.slice();
  bigger[7] = 0.05;
  assert.equal(isIdentity({ amount: 100, points: bigger }), false);
});

test("每个预设都能用，且除不弯之外都真的动了", () => {
  assert.ok(PRESETS.length >= 5);
  for (const p of PRESETS) {
    const o = presetOf(p.key);
    const flat = o.points.every((v) => Math.abs(v) < 1e-9);
    if (p.key === "none") assert.equal(flat, true);
    else assert.equal(flat, false, p.key);
  }
});

test("未知预设回落成不弯", () => {
  const o = presetOf("nope");
  assert.equal(isIdentity(o), true);
  assert.equal(o.points.length, POINTS);
});

test("掰弯：中间往右、两头不动", () => {
  const o = presetOf("bend");
  assert.ok(offsetAt(o, 0.5, 0).dx > 0.15, "上边中段要往右");
  assert.ok(Math.abs(offsetAt(o, 0.5, 1).dx) < 1e-9, "下边不动");
  assert.ok(Math.abs(offsetAt(o, 0, 0).dx) < 1e-9, "左角不动");
  assert.ok(Math.abs(offsetAt(o, 1, 0).dx) < 1e-9, "右角不动");
});

test("上拱：中间往上、四角不动", () => {
  const o = presetOf("arch");
  assert.ok(offsetAt(o, 0.5, 0).dy < -0.1);
  assert.ok(Math.abs(offsetAt(o, 0, 0).dy) < 1e-9);
  assert.ok(Math.abs(offsetAt(o, 1, 1).dy) < 1e-9);
});

test("鼓起：左右各往两边推，正中和边框都不动", () => {
  const o = presetOf("bulge");
  assert.ok(offsetAt(o, 0.25, 0.5).dx < -0.1);
  assert.ok(offsetAt(o, 0.75, 0.5).dx > 0.1);
  assert.ok(Math.abs(offsetAt(o, 0.5, 0.5).dx) < 1e-9);
  assert.ok(Math.abs(offsetAt(o, 0, 0.5).dx) < 1e-9);
  assert.ok(Math.abs(offsetAt(o, 1, 0.5).dx) < 1e-9);
});

test("波浪：上边与下边反相", () => {
  const o = presetOf("wave");
  const top = offsetAt(o, 0.25, 0).dy;
  const bottom = offsetAt(o, 0.25, 1).dy;
  assert.ok(top * bottom < 0, "上下要往相反方向走");
  assert.ok(Math.abs(Math.abs(top) - 0.1) < 0.02);
});

test("上窄下宽：上面往中间收、下面往外放", () => {
  const o = presetOf("taper");
  assert.ok(offsetAt(o, 0, 0).dx < -0.1, "左上往里收");
  assert.ok(offsetAt(o, 1, 0).dx > 0.1, "右上往里收");
  assert.ok(Math.abs(offsetAt(o, 0, 1).dx) < 1e-9, "左下不动");
});

test("nodeAt 越界按最近节点取", () => {
  const o = presetOf("bend");
  const far = nodeAt(o.points, 99, 99);
  const edge = nodeAt(o.points, SIZE, SIZE);
  assert.deepEqual(far, edge);
  const neg = nodeAt(o.points, -5, -5);
  assert.deepEqual(neg, nodeAt(o.points, 0, 0));
});

test("moveNode 写回新数组，不改原对象", () => {
  const before = presetOf("none");
  const after = moveNode(before, 2, 2, 0.1, -0.05);
  assert.notEqual(after, before);
  assert.equal(before.points[(2 * NODES + 2) * 2], 0, "原对象不能被动");
  const n = nodeAt(after.points, 2, 2);
  assert.ok(Math.abs(n.dx - 0.1) < 1e-9);
  assert.ok(Math.abs(n.dy + 0.05) < 1e-9);
});

test("moveNode 把位移夹在 MAX_OFFSET 内", () => {
  const after = moveNode(DEFAULT, 0, 0, 9, -9);
  const n = nodeAt(after.points, 0, 0);
  assert.equal(n.dx, MAX_OFFSET);
  assert.equal(n.dy, -MAX_OFFSET);
});

test("resetNodes 把所有点归零，但保留强度", () => {
  const o = resetNodes({ ...presetOf("bend"), amount: 60 });
  assert.equal(o.amount, 60);
  assert.equal(isIdentity(o), true);
});

test("偏移在格线上是连续的", () => {
  const o = presetOf("bend");
  const step = 1 / 400;
  let worst = 0;
  for (let x = 0; x < 400; x++) {
    const a = offsetAt(o, x * step, 0.5).dx;
    const b = offsetAt(o, (x + 1) * step, 0.5).dx;
    worst = Math.max(worst, Math.abs(a - b));
  }
  assert.ok(worst < 0.01, `格线上不该有折痕，实测最大跳变 ${worst.toFixed(4)}`);
});

test("强度 0 时一个字节都不动", () => {
  const w = 40;
  const h = 30;
  const src = stripes(w, h);
  const d = src.slice();
  const res = meshWarp(d, w, h, { ...presetOf("bend"), amount: 0 });
  assert.equal(res.touched, 0);
  assert.equal(res.identity, true);
  assert.equal(same(d, src), true);
});

test("不弯预设也是一个字节都不动", () => {
  const w = 40;
  const h = 30;
  const src = stripes(w, h);
  const d = src.slice();
  meshWarp(d, w, h, presetOf("none"));
  assert.equal(same(d, src), true);
});

test("掰弯之后四角像素不变、中间动过", () => {
  const w = 60;
  const h = 40;
  const src = image(w, h, (x, y) => [((x * 7 + y * 3) % 200) + 20, 90, 140]);
  const d = src.slice();
  const res = meshWarp(d, w, h, presetOf("bend"));
  assert.ok(res.touched > 0);
  assert.ok(!res.identity);
  assert.deepEqual(at(d, w, 0, 0), at(src, w, 0, 0), "左上角不动");
  assert.deepEqual(at(d, w, w - 1, h - 1), at(src, w, w - 1, h - 1), "右下角不动");
  assert.notDeepEqual(at(d, w, w >> 1, 0), at(src, w, w >> 1, 0), "上边中段应该被动过");
});

test("越界按边缘夹取，不补透明", () => {
  const w = 32;
  const h = 24;
  const src = image(w, h, () => [200, 100, 50]);
  const d = src.slice();
  const points = new Array(POINTS).fill(0);
  for (let k = 0; k < POINTS; k += 2) points[k] = -MAX_OFFSET; // 整幅往左推半幅
  meshWarp(d, w, h, { amount: 100, points });
  for (let x = 0; x < w; x++) {
    const p = at(d, w, x, 2);
    assert.equal(p[3], 255, "不该出现透明");
  }
});

test("maxShift 报的是位移最大的那个像素", () => {
  const w = 80;
  const h = 60;
  const d = stripes(w, h);
  const res = meshWarp(d, w, h, presetOf("bend"));
  assert.ok(res.maxShift > 1, `实测算出来 ${res.maxShift}`);
  assert.ok(res.maxShift <= w * MAX_OFFSET + 1);
});

test("坏输入不崩", () => {
  assert.deepEqual(meshWarp(new Uint8ClampedArray(0), 0, 0, presetOf("bend")), {
    touched: 0,
    maxShift: 0,
    identity: true,
  });
  const r = meshWarp(new Uint8ClampedArray(12), 10, 10, presetOf("bend"));
  assert.equal(r.touched, 0);
});

test("同一次变形跑两遍结果一样", () => {
  const w = 50;
  const h = 40;
  const src = image(w, h, (x, y) => [(x * 5) % 256, (y * 9) % 256, 128]);
  const a = src.slice();
  const b = src.slice();
  const o = presetOf("wave");
  meshWarp(a, w, h, o);
  meshWarp(b, w, h, o);
  assert.equal(same(a, b), true);
});

test("alpha 也跟着一起被采样", () => {
  const w = 20;
  const h = 20;
  const src = image(w, h, (x) => [100, 100, 100, x < 10 ? 0 : 255]);
  const d = src.slice();
  meshWarp(d, w, h, presetOf("bend"));
  let translucent = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const a = at(d, w, x, y)[3];
      if (a > 0 && a < 255) translucent += 1;
    }
  }
  assert.ok(translucent > 0, "半透明边界说明 alpha 参与了插值");
});

import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MAX_AMOUNT,
  MIN_AMOUNT,
  MODES,
  anaglyph,
  focusOf,
  isIdentity,
  normalize,
  radiusOf,
} from "../src/core/anaglyph.js";

function image(w, h, paint) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = paint(x, y);
      const p = (y * w + x) * 4;
      d[p] = v[0];
      d[p + 1] = v[1];
      d[p + 2] = v[2];
      d[p + 3] = v.length > 3 ? v[3] : 255;
    }
  }
  return d;
}

const at = (d, w, x, y) => {
  const p = (y * w + x) * 4;
  return [d[p], d[p + 1], d[p + 2], d[p + 3]];
};

// 左黑右白，中间一条竖直分界：位移会把这条边界左右各推一份
function edge(w = 60, h = 20) {
  return image(w, h, (x) => (x < w / 2 ? [0, 0, 0] : [255, 255, 255]));
}

test("normalize 把参数收进范围", () => {
  const o = normalize({ amount: 999, mode: "nope", depth: 300, focus: -20, blur: 500, flip: "x" });
  assert.equal(o.amount, MAX_AMOUNT);
  assert.equal(o.mode, "redcyan");
  assert.equal(o.depth, 100);
  assert.equal(o.focus, 0);
  assert.equal(o.blur, 100);
  assert.equal(o.flip, 0);
});

test("normalize 空值回落默认", () => {
  const o = normalize({ amount: null, depth: undefined, focus: "", blur: "" });
  assert.equal(o.amount, DEFAULT.amount);
  assert.equal(o.depth, DEFAULT.depth);
  assert.equal(o.focus, DEFAULT.focus);
  assert.equal(o.blur, DEFAULT.blur);
});

test("normalize 不传参也不崩", () => {
  const o = normalize();
  assert.equal(o.amount, 0);
  assert.equal(o.mode, DEFAULT.mode);
});

test("amount 下限是 0", () => {
  assert.equal(normalize({ amount: -50 }).amount, MIN_AMOUNT);
});

test("isIdentity 只看 amount", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity({ amount: 0, depth: 100 }), true);
  assert.equal(isIdentity({ amount: 3 }), false);
  assert.equal(isIdentity({ amount: 1 }), false);
});

test("radiusOf 随短边与模糊比例走", () => {
  assert.equal(radiusOf(0, 400, 300), 0);
  assert.equal(radiusOf(100, 2000, 1000), 20);
  assert.ok(radiusOf(50, 400, 300) < radiusOf(50, 1600, 1200));
  assert.ok(radiusOf(100, 100, 100) <= 24);
});

test("focusOf 把百分比换成亮度", () => {
  assert.equal(focusOf(0), 0);
  assert.equal(focusOf(100), 255);
  assert.ok(Math.abs(focusOf(50) - 127.5) < 1e-9);
});

test("强度 0 时一个字节都不改", () => {
  const d = edge();
  const before = d.slice();
  const r = anaglyph(d, 60, 20, { amount: 0, depth: 100 });
  assert.equal(r.touched, 0);
  assert.equal(r.shift, 0);
  assert.deepEqual(Array.from(d), Array.from(before));
});

test("强度拉满会左右各推一份", () => {
  const w = 60;
  const h = 20;
  const d = edge(w, h);
  const r = anaglyph(d, w, h, { amount: 20, depth: 100, focus: 50, blur: 0 });
  assert.ok(r.shift >= 1);
  // 分界左侧出现红色（左份的亮部被推了过来 / 右份的亮部被推过来）
  const row = 10;
  let colored = 0;
  for (let x = 0; x < w; x++) {
    const px = at(d, w, x, row);
    if (Math.abs(px[0] - px[1]) > 20 || Math.abs(px[2] - px[1]) > 20) colored++;
  }
  assert.ok(colored > 0, "分界附近应当出现红青分离的彩边");
});

test("纯色图位移后仍然是纯色（夹边不补黑）", () => {
  const w = 40;
  const h = 10;
  const d = image(w, h, () => [120, 90, 60]);
  anaglyph(d, w, h, { amount: 20, depth: 100, blur: 0, focus: 50 });
  for (let x = 0; x < w; x++) {
    const px = at(d, w, x, 5);
    assert.equal(px[0], 120);
    assert.equal(px[1], 90);
    assert.equal(px[2], 60);
  }
});

test("焦点落在整个画面的亮度上时位移接近零", () => {
  const w = 60;
  const h = 60;
  const d = image(w, h, () => [128, 128, 128]);
  const before = d.slice();
  const r = anaglyph(d, w, h, { amount: 20, depth: 100, blur: 0, focus: 50 });
  assert.ok(r.shift >= 1);
  assert.deepEqual(Array.from(d), Array.from(before));
});

test("flip 把远近对调", () => {
  const w = 60;
  const h = 60;
  const a = image(w, h, (x) => (x < 20 ? [40, 40, 40] : x < 40 ? [128, 128, 128] : [230, 230, 230]));
  const b = a.slice();
  anaglyph(a, w, h, { amount: 20, depth: 100, blur: 0, flip: 0 });
  anaglyph(b, w, h, { amount: 20, depth: 100, blur: 0, flip: 1 });
  let diff = 0;
  for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i + 2] !== b[i + 2]) diff++;
  assert.ok(diff > 0, "翻转远近应当改变重影方向");
});

test("绿品红模式让蓝跟着右份走而不是红", () => {
  const w = 60;
  const h = 60;
  const d = image(w, h, (x) => (x < 30 ? [0, 0, 200] : [255, 255, 255]));
  const before = d.slice();
  anaglyph(d, w, h, { amount: 20, depth: 100, blur: 0, mode: "greenmagenta" });
  let blueMoved = 0;
  let redMoved = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 2] !== before[i + 2]) blueMoved++;
    if (d[i] !== before[i]) redMoved++;
  }
  assert.ok(blueMoved > 0, "蓝通道应跟右份一起移");
  assert.ok(redMoved > 0, "红通道同样跟右份移");
});

test("红蓝模式让蓝跟着右份走", () => {
  const w = 60;
  const h = 60;
  const d = edge(w, h);
  anaglyph(d, w, h, { amount: 20, depth: 100, blur: 0, mode: "redblue" });
  let sep = 0;
  for (let x = 0; x < w; x++) {
    const px = at(d, w, x, 30);
    if (Math.abs(px[2] - px[1]) > 20) sep++;
  }
  assert.ok(sep > 0, "红蓝模式下蓝通道应移到与绿不同的位置");
});

test("透明像素保持透明且不改色", () => {
  const w = 20;
  const h = 6;
  const d = image(w, h, (x) => (x < 10 ? [200, 100, 50, 0] : [30, 60, 90]));
  anaglyph(d, w, h, { amount: 20, depth: 100, blur: 0 });
  assert.equal(at(d, w, 2, 3)[3], 0);
  assert.equal(at(d, w, 2, 3)[0], 200);
});

test("alpha 一个字节都不改", () => {
  const w = 24;
  const h = 6;
  const d = image(w, h, (x) => [x * 10, 100, 150, x < 12 ? 80 : 255]);
  anaglyph(d, w, h, { amount: 20, depth: 100, blur: 0 });
  for (let x = 0; x < w; x++) {
    assert.equal(at(d, w, x, 3)[3], x < 12 ? 80 : 255);
  }
});

test("两次调用结果一致", () => {
  const w = 40;
  const h = 12;
  const src = image(w, h, (x, y) => [x * 5, y * 12, 120]);
  const a = src.slice();
  const b = src.slice();
  anaglyph(a, w, h, { amount: 15, depth: 80, blur: 20, focus: 45 });
  anaglyph(b, w, h, { amount: 15, depth: 80, blur: 20, focus: 45 });
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("空输入与 1×1 不崩", () => {
  assert.equal(anaglyph(new Uint8ClampedArray(0), 0, 0, { amount: 20 }).touched, 0);
  assert.equal(anaglyph(new Uint8ClampedArray(4), 1, 1, { amount: 20 }).shift, 0);
  assert.equal(anaglyph(null, 10, 10, { amount: 20 }).touched, 0);
});

test("位移不会超过上限且随强度单调", () => {
  const big = anaglyph(edge(400, 300), 400, 300, { amount: 40, depth: 100 });
  const small = anaglyph(edge(400, 300), 400, 300, { amount: 10, depth: 100 });
  assert.ok(small.shift < big.shift);
  assert.ok(big.shift <= Math.round((MAX_AMOUNT / 1000) * 300) + 1);
});

test("MODES 与实现对齐", () => {
  assert.equal(MODES.length, 3);
  for (const [key, label] of MODES) {
    assert.equal(typeof key, "string");
    assert.ok(label.length > 0);
    const r = anaglyph(edge(), 60, 20, { amount: 20, depth: 100, mode: key });
    assert.ok(r.shift >= 1, `${key} 应当有位移`);
  }
});

test("深度滑杆为 0 时没有重影", () => {
  const d = edge();
  const before = d.slice();
  anaglyph(d, 60, 20, { amount: 20, depth: 0, blur: 0 });
  assert.deepEqual(Array.from(d), Array.from(before));
});

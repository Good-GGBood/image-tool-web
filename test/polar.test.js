import test from "node:test";
import assert from "node:assert/strict";

import { MODES, DEFAULT, normalize, isIdentity, sourceAt, polarize } from "../src/core/polar.js";

const W = 100;
const H = 100;

function grid(w = W, h = H, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const [r, g, b, a] = fn(x, y);
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = a;
    }
  }
  return d;
}

const PLANET = { ...DEFAULT, mode: "planet" };
const FLAT = { ...DEFAULT, mode: "flat" };

test("三种模式齐全，默认不换", () => {
  assert.deepEqual(MODES.map(([k]) => k), ["none", "planet", "flat"]);
  assert.equal(DEFAULT.mode, "none");
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity(PLANET), false);
  assert.equal(isIdentity({ mode: "转圈圈" }), true, "不认识的值算不换");
});

test("参数夹回，坏值回落", () => {
  const o = normalize({ mode: "planet", spin: 999, zoom: 99, flip: 1, bg: "#12ab34" });
  assert.equal(o.spin, 360);
  assert.equal(o.zoom, 2.5);
  assert.equal(o.flip, true);
  assert.deepEqual(o.bg, [0x12, 0xab, 0x34]);
  const bad = normalize({ spin: null, zoom: "", bg: "red" });
  assert.equal(bad.spin, 0);
  assert.equal(bad.zoom, 1);
  assert.equal(bad.bg, null);
  assert.equal(normalize(null).mode, "none");
});

test("不换的时候源坐标就是自己", () => {
  const s = sourceAt(DEFAULT, W, H, 12, 34);
  assert.equal(s.x, 12);
  assert.equal(s.y, 34);
  assert.equal(s.inside, true);
});

test("小行星：圆心取的是源图的底部，外圈取的是顶部", () => {
  const mid = sourceAt(PLANET, W, H, 50, 50);
  assert.equal(mid.inside, true);
  assert.ok(mid.y > 95, `圆心应该落在源图底部，实际 y=${mid.y}`);
  const rim = sourceAt(PLANET, W, H, 50, 1);
  assert.equal(rim.inside, true);
  assert.ok(rim.y < 5, `外圈应该落在源图顶部，实际 y=${rim.y}`);
});

test("小行星：四个方向读完源图的左右两侧", () => {
  // 角度 0（正右）→ u=0.5；正上方 → u≈0.25；正左 → u≈0（或 1）；正下 → u≈0.75
  const right = sourceAt(PLANET, W, H, 99, 50);
  const up = sourceAt(PLANET, W, H, 50, 1);
  const left = sourceAt(PLANET, W, H, 1, 50);
  const down = sourceAt(PLANET, W, H, 50, 98);
  assert.ok(Math.abs(right.x - 49.5) < 3, `正右 x=${right.x}`);
  assert.ok(Math.abs(up.x - 24.5) < 3, `正上 x=${up.x}`);
  assert.ok(left.x < 3 || left.x > 97, `正左 x=${left.x}`);
  assert.ok(Math.abs(down.x - 74.5) < 3, `正下 x=${down.x}`);
});

test("小行星：圆外的像素不算在内", () => {
  assert.equal(sourceAt(PLANET, W, H, 0, 0).inside, false);
  assert.equal(sourceAt(PLANET, W, H, 99, 99).inside, false);
  assert.equal(sourceAt({ ...PLANET, zoom: 0.5 }, W, H, 50, 2).inside, false, "缩小之后外圈也出界");
});

test("旋转把接缝挪到别处，上下翻把内外反过来", () => {
  const a = sourceAt(PLANET, W, H, 99, 50);
  const b = sourceAt({ ...PLANET, spin: 180 }, W, H, 99, 50);
  let d = Math.abs(b.x - a.x);
  d = Math.min(d, W - d);
  assert.ok(Math.abs(d - 50) < 3, `转 180 度应该横向挪半圈，实际差 ${d}`);
  const flipped = sourceAt({ ...PLANET, flip: true }, W, H, 50, 50);
  assert.ok(flipped.y < 5, `翻转后圆心取源图顶部，实际 y=${flipped.y}`);
});

test("摊平：上边缘是外圈，下边缘是圆心", () => {
  const top = sourceAt(FLAT, W, H, 50, 0);
  const bottom = sourceAt(FLAT, W, H, 50, H - 1);
  const cx = W / 2;
  const cy = H / 2;
  const rTop = Math.hypot(top.x + 0.5 - cx, top.y + 0.5 - cy);
  const rBottom = Math.hypot(bottom.x + 0.5 - cx, bottom.y + 0.5 - cy);
  assert.ok(rTop > 45, `上边缘应该贴着外圈，半径 ${rTop}`);
  assert.ok(rBottom < 2, `下边缘应该贴近圆心，半径 ${rBottom}`);
});

test("摊平与卷起互为逆变换：源图上按行列上色的图能原样走一圈回来", () => {
  // 源图：红 = 横坐标比例，绿 = 纵坐标比例
  const src = grid(W, H, (x, y) => [(x / (W - 1)) * 255, (y / (H - 1)) * 255, 0, 255]);
  const planet = new Uint8ClampedArray(src);
  polarize(planet, W, H, PLANET);
  const back = new Uint8ClampedArray(planet);
  polarize(back, W, H, FLAT);
  let hit = 0;
  let worst = 0;
  for (let y = 40; y < 60; y += 1) {
    for (let x = 40; x < 60; x += 1) {
      const i = (y * W + x) * 4;
      // 中间这一块离圆心远、又不是接缝，往返之后应该基本回到原色
      const diff = Math.max(Math.abs(back[i] - src[i]), Math.abs(back[i + 1] - src[i + 1]));
      if (diff < 24) hit += 1;
      worst = Math.max(worst, diff);
    }
  }
  assert.ok(hit >= 340, `往返一致的比例太低：${hit}/400，最大差 ${worst}`);
});

test("卷起之后：圆心是底部颜色，外圈是顶部颜色", () => {
  const src = grid(W, H, (x, y) => [0, (y / (H - 1)) * 255, 0, 255]);
  polarize(src, W, H, PLANET);
  const at = (x, y) => src[(y * W + x) * 4 + 1];
  assert.ok(at(50, 50) > 240, `圆心该是底部的绿，实际 ${at(50, 50)}`);
  assert.ok(at(50, 2) < 20, `外圈该是顶部的黑，实际 ${at(50, 2)}`);
  assert.ok(at(50, 25) > 100 && at(50, 25) < 160, `中间该是中间调，实际 ${at(50, 25)}`);
});

test("圆外默认留透明，给了底色就填底色", () => {
  const a = grid(W, H, () => [200, 30, 30, 255]);
  const r1 = polarize(a, W, H, PLANET);
  assert.ok(r1.outside > 0);
  assert.equal(a[3], 0, "角落应该被清成透明");

  const b = grid(W, H, () => [200, 30, 30, 255]);
  polarize(b, W, H, { ...PLANET, bg: "#ffffff" });
  assert.deepEqual([...b.subarray(0, 4)], [255, 255, 255, 255]);
});

test("双线性：渐变插出中间值，不是只有两头的原值", () => {
  const src = grid(W, H, (x) => [x < W / 2 ? 0 : 255, 0, 0, 255]);
  polarize(src, W, H, PLANET);
  // 源图是硬跳变，最近邻采样只会得到 0 或 255；出现中间值就说明走了插值
  let mid = 0;
  for (let i = 0; i < src.length; i += 4) {
    if (src[i] > 40 && src[i] < 215) mid += 1;
  }
  assert.ok(mid > 30, `应该有过渡像素，实际 ${mid}`);
});

test("横向按周期回卷：接缝不会留下一条透明缝", () => {
  for (const spin of [0, 37, 180]) {
    const src = grid(W, H, () => [90, 140, 200, 255]);
    const r = polarize(src, W, H, { ...PLANET, spin });
    // 圆内不该出现 alpha=0（半径 40 以内肯定在图里）
    let holes = 0;
    for (let y = 10; y < 90; y += 1) {
      for (let x = 10; x < 90; x += 1) {
        if (Math.hypot(x + 0.5 - 50, y + 0.5 - 50) < 40 && src[(y * W + x) * 4 + 3] === 0) holes += 1;
      }
    }
    assert.equal(holes, 0, `spin=${spin} 时圆内出现了 ${holes} 个空洞`);
  }
});

test("不换模式不动像素，也不报改过", () => {
  const src = grid(W, H, (x, y) => [x, y, 0, 255]);
  const copy = new Uint8ClampedArray(src);
  const r = polarize(src, W, H, DEFAULT);
  assert.equal(r.touched, false);
  for (let i = 0; i < src.length; i += 1) {
    if (src[i] !== copy[i]) assert.fail("像素被改了");
  }
});

test("太小或空图不抛错", () => {
  const one = new Uint8ClampedArray([1, 2, 3, 255]);
  assert.equal(polarize(one, 1, 1, PLANET).touched, false);
  assert.equal(polarize(new Uint8ClampedArray(0), 0, 0, PLANET).touched, false);
  assert.doesNotThrow(() => sourceAt(PLANET, 0, 0, 0, 0));
});

test("同样的参数跑两遍结果一样", () => {
  const mk = () => grid(W, H, (x, y) => [x * 2, y * 2, 60, 255]);
  const a = mk();
  const b = mk();
  polarize(a, W, H, { ...PLANET, spin: 23, zoom: 1.2 });
  polarize(b, W, H, { ...PLANET, spin: 23, zoom: 1.2 });
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) assert.fail("两次结果不一致");
  }
});

import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  RADIUS_RATIO,
  TEXTURE_GAIN,
  MAX_RADIUS,
  normalize,
  isIdentity,
  radiusOf,
  freqsep,
} from "../src/core/freqsep.js";

const W = 240;
const H = 240;

/**
 * 慢波（大块明暗）+ 1 像素棋盘（细节，幅度 ±6）。
 * 慢波负责被抹平，棋盘负责证明细节没被动。
 */
function makeImage({ px = 40, py = 46, blotch = 35, fine = 6 } = {}) {
  const d = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4;
      const wave = blotch * Math.sin((x * Math.PI * 2) / px) * Math.sin((y * Math.PI * 2) / py);
      const v = 128 + wave + ((x + y) % 2 === 0 ? fine : -fine);
      d[p] = v;
      d[p + 1] = v;
      d[p + 2] = v;
      d[p + 3] = 255;
    }
  }
  return d;
}

/** 8×8 块均值的标准差：只看得见大块明暗，细节在块里被平均掉了。 */
function blockStd(data) {
  const means = [];
  for (let by = 0; by < H; by += 8) {
    for (let bx = 0; bx < W; bx += 8) {
      let sum = 0;
      for (let y = by; y < by + 8; y++) {
        for (let x = bx; x < bx + 8; x++) sum += data[(y * W + x) * 4];
      }
      means.push(sum / 64);
    }
  }
  const avg = means.reduce((a, b) => a + b, 0) / means.length;
  return Math.sqrt(means.reduce((a, b) => a + (b - avg) ** 2, 0) / means.length);
}

/** 相邻像素平均绝对差：只看得见细节，慢波几乎不贡献。 */
function adjacentDiff(data) {
  let sum = 0;
  let count = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W - 1; x++) {
      sum += Math.abs(data[(y * W + x) * 4] - data[(y * W + x + 1) * 4]);
      count++;
    }
  }
  return sum / count;
}

const run = (src, opts) => {
  const d = new Uint8ClampedArray(src);
  freqsep(d, W, H, opts);
  return d;
};

test("默认参数什么都不做", () => {
  assert.equal(DEFAULT.smooth, 0);
  assert.equal(DEFAULT.texture, 0);
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity({ smooth: 0, texture: 0, radius: 80 }), true);
});

test("强度不为零就不是恒等", () => {
  assert.equal(isIdentity({ smooth: 30 }), false);
  assert.equal(isIdentity({ texture: -40 }), false);
});

test("normalize 夹范围并兜住坏值", () => {
  const o = normalize({ smooth: 300, texture: -400, radius: 999 });
  assert.equal(o.smooth, 100);
  assert.equal(o.texture, -100);
  assert.equal(o.radius, 100);
  const bad = normalize({ smooth: "abc", texture: null, radius: "" });
  assert.equal(bad.smooth, DEFAULT.smooth);
  assert.equal(bad.texture, DEFAULT.texture);
  assert.equal(bad.radius, DEFAULT.radius);
});

test("半径按短边换算，横竖构图一致", () => {
  assert.equal(radiusOf(25, 1000, 1000), Math.round(1000 * RADIUS_RATIO * 0.25));
  assert.equal(radiusOf(25, 200, 2000), radiusOf(25, 2000, 200));
  assert.equal(radiusOf(0, 400, 400), 1);
  assert.equal(radiusOf(100, 100000, 100000), MAX_RADIUS);
});

test("恒等时字节一个都不变", () => {
  const src = makeImage();
  const copy = new Uint8ClampedArray(src);
  const res = freqsep(copy, W, H, { smooth: 0, texture: 0 });
  assert.equal(res.touched, false);
  assert.deepEqual([...copy], [...src]);
});

test("平滑把大块明暗压下去", () => {
  const src = makeImage();
  const before = blockStd(src);
  const after = blockStd(run(src, { smooth: 100, radius: 25 }));
  assert.ok(after < before * 0.7, `块间起伏 ${before.toFixed(1)} → ${after.toFixed(1)}，没压下去`);
});

test("平滑不动毛孔那一级的细节", () => {
  const src = makeImage();
  const before = adjacentDiff(src);
  const after = adjacentDiff(run(src, { smooth: 100, radius: 25 }));
  assert.ok(after > before * 0.95, `相邻差 ${before.toFixed(2)} → ${after.toFixed(2)}，细节被糊掉了`);
});

test("平滑不会把整幅亮度改掉", () => {
  const src = makeImage();
  const d = run(src, { smooth: 100, radius: 25 });
  let a = 0;
  let b = 0;
  for (let i = 0; i < W * H; i++) {
    a += src[i * 4];
    b += d[i * 4];
  }
  assert.ok(Math.abs(a - b) / (W * H) < 1, "均值漂了");
});

test("半径决定抹平哪个尺度：小半径动小波纹，大半径把它当细节留着", () => {
  const src = makeImage();
  const before = blockStd(src);
  const small = blockStd(run(src, { smooth: 100, radius: 25 }));
  const big = blockStd(run(src, { smooth: 100, radius: 100 }));
  assert.ok(small < before * 0.7, `小半径没压下去：${before.toFixed(1)} → ${small.toFixed(1)}`);
  assert.ok(big > small * 2, `大半径不该抹平这个尺度的波纹：${small.toFixed(1)} vs ${big.toFixed(1)}`);
});

test("加细节会把相邻差拉大", () => {
  const src = makeImage();
  const before = adjacentDiff(src);
  const after = adjacentDiff(run(src, { texture: 100 }));
  assert.ok(after > before * 1.5, `相邻差 ${before.toFixed(2)} → ${after.toFixed(2)}，没加强`);
});

test("减细节会把相邻差压小", () => {
  const src = makeImage();
  const before = adjacentDiff(src);
  const after = adjacentDiff(run(src, { texture: -71 })); // 增益 1 + (-0.71 × 1.4) ≈ 0
  assert.ok(after < before * 0.2, `相邻差 ${before.toFixed(2)} → ${after.toFixed(2)}，细节没抽掉`);
});

test("细节增益上限按 TEXTURE_GAIN 走", () => {
  assert.ok(TEXTURE_GAIN > 0);
  const src = makeImage({ fine: 3 });
  const ratio = adjacentDiff(run(src, { texture: 100 })) / adjacentDiff(src);
  assert.ok(ratio > 1.9 && ratio < 2.8, `增益比 ${ratio.toFixed(2)}`);
});

test("两层各管各的：平滑压大块，细节加纹理", () => {
  const src = makeImage();
  const both = run(src, { smooth: 80, texture: 60, radius: 25 });
  const onlySmooth = run(src, { smooth: 80, radius: 25 });
  const onlyTexture = run(src, { texture: 60 });
  assert.ok(blockStd(both) < blockStd(onlyTexture) * 0.7, "加了平滑却没压下去大块");
  assert.ok(adjacentDiff(both) > adjacentDiff(onlySmooth) * 1.2, "加了细节却没把纹理拉起来");
});

test("透明像素不参与，alpha 一个都不改", () => {
  const src = makeImage();
  for (let y = 50; y < 70; y++) {
    for (let x = 50; x < 70; x++) {
      const p = (y * W + x) * 4;
      src[p] = 10;
      src[p + 1] = 20;
      src[p + 2] = 30;
      src[p + 3] = 0;
    }
  }
  const d = run(src, { smooth: 100, texture: 100 });
  for (let y = 50; y < 70; y++) {
    for (let x = 50; x < 70; x++) {
      const p = (y * W + x) * 4;
      assert.deepEqual([d[p], d[p + 1], d[p + 2], d[p + 3]], [10, 20, 30, 0]);
    }
  }
  for (let i = 3; i < d.length; i += 4) assert.equal(d[i], src[i]);
});

test("同参数两次结果完全一致", () => {
  const a = makeImage();
  const b = makeImage();
  freqsep(a, W, H, { smooth: 60, texture: 40 });
  freqsep(b, W, H, { smooth: 60, texture: 40 });
  assert.deepEqual([...a], [...b]);
});

test("0×0、数据不足、1×1 都不崩", () => {
  assert.equal(freqsep(new Uint8ClampedArray(0), 0, 0, { smooth: 50 }).touched, false);
  assert.equal(freqsep(new Uint8ClampedArray(16), 4, 4, { smooth: 50 }).touched, false);
  const one = new Uint8ClampedArray([9, 9, 9, 255]);
  const res = freqsep(one, 1, 1, { smooth: 100, texture: 100 });
  assert.equal(res.touched, true);
  assert.equal(one[3], 255);
});

test("纯色图怎么调都不变", () => {
  const d = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < d.length; i += 4) {
    d[i] = 77;
    d[i + 1] = 88;
    d[i + 2] = 99;
    d[i + 3] = 255;
  }
  const src = new Uint8ClampedArray(d);
  freqsep(d, W, H, { smooth: 100, texture: 100, radius: 100 });
  assert.deepEqual([...d], [...src]);
});

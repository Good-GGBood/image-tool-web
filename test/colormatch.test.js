import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  MODES,
  isIdentity,
  matchColors,
  normalize,
  readRef,
} from "../src/core/colormatch.js";

function makeData(pixels) {
  const data = new Uint8ClampedArray(pixels.length * 4);
  pixels.forEach(([r, g, b, a = 255], i) => {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = a;
  });
  return data;
}

function ramp() {
  const out = [];
  for (let v = 0; v < 256; v += 1) out.push([v, v, v]);
  return out;
}

test("默认值：强度 0、按分布对齐、没有参考图", () => {
  assert.equal(DEFAULT.strength, 0);
  assert.equal(DEFAULT.mode, "hist");
  assert.equal(DEFAULT.ref, null);
  assert.deepEqual(MODES.map(([k]) => k), ["hist", "mean"]);
});

test("normalize 夹强度、认不出模式退回按分布", () => {
  assert.deepEqual(normalize(null), { strength: 0, mode: "hist", ref: null });
  assert.equal(normalize({ strength: 250 }).strength, 100);
  assert.equal(normalize({ strength: -5 }).strength, 0);
  assert.equal(normalize({ strength: "40" }).strength, 40);
  assert.equal(normalize({ strength: "x" }).strength, 0);
  assert.equal(normalize({ mode: "nope" }).mode, "hist");
  assert.equal(normalize({ mode: "mean" }).mode, "mean");
});

test("isIdentity：没强度、没参考、参考是空的都算不干活", () => {
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({ ...DEFAULT }), true);
  assert.equal(isIdentity({ strength: 60, mode: "hist", ref: null }), true);
  const ref = { hist: [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)], count: 0, mean: [0, 0, 0], std: [0, 0, 0] };
  assert.equal(isIdentity({ strength: 60, mode: "hist", ref }), true);
  ref.count = 4;
  assert.equal(isIdentity({ strength: 60, mode: "hist", ref }), false);
  assert.equal(isIdentity({ strength: 0.4, mode: "hist", ref }), true); // 0.4% 看不见，按不动算
});

test("readRef 数出像素数、均值、标准差", () => {
  const data = makeData([[0, 0, 0], [100, 100, 100], [200, 200, 200], [255, 255, 255]]);
  const ref = readRef(data, 2, 2);
  assert.equal(ref.count, 4);
  assert.equal(ref.mean[0], 138.75);
  assert.ok(Math.abs(ref.std[0] - 97.49) < 0.01);
  assert.equal(ref.hist[0][100], 1);
});

test("readRef 跳过全透明像素，全透明返回 null", () => {
  const data = makeData([[10, 20, 30, 0], [40, 50, 60]]);
  const ref = readRef(data, 2, 1);
  assert.equal(ref.count, 1);
  assert.equal(ref.mean[0], 40);
  assert.equal(readRef(makeData([[1, 2, 3, 0]]), 1, 1), null);
  assert.equal(readRef(null, 10, 10), null);
});

test("按分布对齐：参考图是纯灰 128，源图整幅被压到 128", () => {
  const src = makeData(ramp());
  const ref = readRef(makeData([[128, 128, 128]]), 1, 1);
  const r = matchColors(src, 16, 16, ref, { strength: 100, mode: "hist" });
  assert.equal(r.touched, true);
  for (let i = 0; i < src.length; i += 4) assert.equal(src[i], 128);
});

test("按分布对齐：参考图全暗，源图被压到 0", () => {
  const src = makeData(ramp());
  const ref = readRef(makeData([[0, 0, 0], [0, 0, 0]]), 2, 1);
  matchColors(src, 16, 16, ref, { strength: 100, mode: "hist" });
  for (let i = 0; i < src.length; i += 4) assert.equal(src[i], 0);
});

test("按分布对齐：参考图分布与源图一致时等于不动", () => {
  const src = makeData(ramp());
  const before = Uint8ClampedArray.from(src);
  const ref = readRef(makeData(ramp()), 16, 16);
  matchColors(src, 16, 16, ref, { strength: 100, mode: "hist" });
  for (let i = 0; i < src.length; i += 1) assert.equal(src[i], before[i]);
});

test("按均值方差：把平均值搬到参考图的平均值", () => {
  const pixels = [];
  for (let i = 0; i < 64; i += 1) pixels.push([200, 200, 200]);
  const src = makeData(pixels);
  const ref = readRef(makeData([[80, 80, 80], [120, 120, 120]]), 2, 1); // 均值 100、标准差 20
  matchColors(src, 8, 8, ref, { strength: 100, mode: "mean" });
  assert.equal(src[0], 100);
  assert.equal(src[4], 100);
});

test("按均值方差：统计一致时基本不动", () => {
  const pixels = [[100, 100, 100], [120, 120, 120], [80, 80, 80], [140, 140, 140]];
  const src = makeData(pixels);
  const before = Uint8ClampedArray.from(src);
  const ref = readRef(makeData(pixels.map((p) => [...p])), 2, 2);
  matchColors(src, 2, 2, ref, { strength: 100, mode: "mean" });
  for (let i = 0; i < src.length; i += 1) assert.ok(Math.abs(src[i] - before[i]) <= 1);
});

test("强度一半就是走一半路", () => {
  const src = makeData([[200, 200, 200], [200, 200, 200]]);
  const ref = readRef(makeData([[100, 100, 100]]), 1, 1);
  matchColors(src, 2, 1, ref, { strength: 50, mode: "mean" });
  assert.equal(src[0], 150);
});

test("通道各自独立：只有红通道的参考不同，绿蓝按自己的参考走", () => {
  const src = makeData(ramp().map(([v]) => [v, 128, 64]));
  // 参考图的红全压在 0，绿全在 128、蓝全在 64
  const refPixels = ramp().map(() => [0, 128, 64]);
  const ref = readRef(makeData(refPixels), 16, 16);
  matchColors(src, 16, 16, ref, { strength: 100, mode: "hist" });
  for (let i = 0; i < src.length; i += 4) {
    assert.equal(src[i], 0);
    assert.equal(src[i + 1], 128);
    assert.equal(src[i + 2], 64);
  }
});

test("透明像素既不参与统计也不被改", () => {
  const src = makeData([[200, 200, 200, 0], [200, 200, 200]]);
  const ref = readRef(makeData([[100, 100, 100]]), 1, 1);
  matchColors(src, 2, 1, ref, { strength: 100, mode: "mean" });
  assert.deepEqual([src[0], src[1], src[2], src[3]], [200, 200, 200, 0]);
  assert.equal(src[4], 100);
});

test("不干活的时候一个字节都不碰", () => {
  const src = makeData([[10, 20, 30], [40, 50, 60]]);
  const before = Uint8ClampedArray.from(src);
  const r = matchColors(src, 2, 1, null, { strength: 100, mode: "hist" });
  assert.equal(r.touched, false);
  assert.deepEqual(Array.from(src), Array.from(before));
});

test("空图、单像素不崩", () => {
  const ref = readRef(makeData([[9, 9, 9]]), 1, 1);
  assert.equal(matchColors(new Uint8ClampedArray(0), 0, 0, ref, { strength: 100 }).touched, false);
  const one = makeData([[200, 100, 50]]);
  assert.equal(matchColors(one, 1, 1, ref, { strength: 100, mode: "mean" }).touched, true);
});

test("matchColors 顺手把源图统计交回来", () => {
  const src = makeData([[100, 100, 100], [200, 200, 200]]);
  const ref = readRef(makeData([[50, 50, 50]]), 1, 1);
  const r = matchColors(src, 2, 1, ref, { strength: 100, mode: "mean" });
  assert.equal(r.mean[0], 150);
  assert.equal(r.std[0], 50);
});

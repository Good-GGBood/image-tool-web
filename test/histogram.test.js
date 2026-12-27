import test from "node:test";
import assert from "node:assert/strict";

const { computeHistogram, percentile, summarize, binHistogram } = await import("../src/core/histogram.js");

/** 造一张全是同一个亮度灰的图 */
function gray(value, width = 4, height = 4) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = value;
    data[i + 1] = value;
    data[i + 2] = value;
    data[i + 3] = 255;
  }
  return data;
}

test("纯黑图只有一个非零桶", () => {
  const h = computeHistogram(gray(0), 4, 4);
  assert.equal(h.count, 16);
  assert.equal(h.lum[0], 16);
  assert.equal(h.meanLum, 0);
});

test("中灰图落在中灰桶附近", () => {
  const h = computeHistogram(gray(128), 4, 4);
  assert.equal(h.lum[128], 16);
  assert.ok(Math.abs(h.meanLum - 128) < 1);
});

test("全透明像素不计入统计", () => {
  const data = gray(90, 4, 4);
  for (let i = 3; i < data.length; i += 4) data[i] = 0;
  const h = computeHistogram(data, 4, 4);
  assert.equal(h.count, 0);
  assert.equal(h.meanLum, 0);
});

test("分位数：四分位与中位数按累积像素数取", () => {
  const hist = new Uint32Array(256);
  hist[10] = 25;
  hist[100] = 50;
  hist[200] = 25;
  assert.equal(percentile(hist, 0.25), 10);
  assert.equal(percentile(hist, 0.5), 100);
  assert.equal(percentile(hist, 0.75), 100);
  assert.equal(percentile(hist, 1), 200);
  assert.equal(percentile(new Uint32Array(256), 0.5), 0);
});

test("全白图判为过曝，全黑图判为欠曝", () => {
  const white = summarize(computeHistogram(gray(255), 4, 4));
  assert.ok(white.white > 0.9);
  assert.equal(white.clipped, true);

  const black = summarize(computeHistogram(gray(0), 4, 4));
  assert.ok(black.black > 0.9);
  assert.equal(black.clipped, true);
});

test("中灰图既不过曝也不欠曝，且判定为低对比", () => {
  const s = summarize(computeHistogram(gray(128), 8, 8));
  assert.equal(s.clipped, false);
  assert.equal(s.range, 0);
  assert.equal(s.flat, true);
  assert.equal(s.median, 128);
});

test("偏色：整张偏红时 cast.r 为正", () => {
  const data = new Uint8ClampedArray(4 * 4 * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 200;
    data[i + 1] = 120;
    data[i + 2] = 100;
    data[i + 3] = 255;
  }
  const s = summarize(computeHistogram(data, 4, 4));
  assert.ok(s.cast.r > 0.2);
  assert.ok(s.cast.b < 0);
});

test("中性灰没有偏色", () => {
  const s = summarize(computeHistogram(gray(100), 4, 4));
  assert.ok(Math.abs(s.cast.r) < 1e-9);
  assert.ok(Math.abs(s.cast.g) < 1e-9);
  assert.ok(Math.abs(s.cast.b) < 1e-9);
});

test("分桶取峰值，不是平均值", () => {
  const hist = new Uint32Array(256);
  hist[0] = 1;
  hist[63] = 1000; // 第 0 个桶（0..63）里的尖峰
  const bins = binHistogram(hist, 4);
  assert.equal(bins.length, 4);
  assert.equal(bins[0], 1000);
  assert.equal(bins[2], 0);
});

test("分桶数量与边界：64 桶时每桶 4 档", () => {
  const hist = new Uint32Array(256);
  hist[255] = 7;
  const bins = binHistogram(hist, 64);
  assert.equal(bins[63], 7);
  assert.equal(bins.reduce((a, b) => a + (b ? 1 : 0), 0), 1);
});

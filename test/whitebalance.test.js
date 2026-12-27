import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  MAX_GAIN,
  MIN_GAIN,
  PRESETS,
  applyWhiteBalance,
  autoGains,
  gainsFromNeutral,
  isIdentity,
  normalize,
  presetOf,
  tintOf,
} from "../src/core/whitebalance.js";

function img(pixels, width, height) {
  const data = new Uint8ClampedArray(width * height * 4);
  pixels.forEach(([r, g, b, a], i) => {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = a ?? 255;
  });
  return data;
}

test("默认是恒等", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(applyWhiteBalance(img([[10, 20, 30]], 1, 1), 1, 1, DEFAULT), false);
});

test("参数夹在范围内，乱写回落默认", () => {
  assert.deepEqual(normalize({ r: 99, g: -5, b: 2 }), { r: MAX_GAIN, g: MIN_GAIN, b: 2 });
  assert.deepEqual(normalize({ r: "x", g: null, b: NaN }), { r: 1, g: 1, b: 1 });
  assert.deepEqual(normalize(null), DEFAULT);
});

test("中性色算出来的增益是恒等", () => {
  assert.deepEqual(gainsFromNeutral([128, 128, 128]), { r: 1, g: 1, b: 1 });
});

test("偏蓝的灰算出来的增益把蓝压下去、红抬上来", () => {
  const g = gainsFromNeutral([100, 150, 200]);
  assert.equal(g.g, 1);
  assert.ok(Math.abs(g.r - 1.5) < 1e-9, "红增益应是 150/100");
  assert.ok(Math.abs(g.b - 0.75) < 1e-9, "蓝增益应是 150/200");
});

test("死黑样本算不出比值，退回恒等", () => {
  assert.deepEqual(gainsFromNeutral([3, 4, 5]), DEFAULT);
  assert.deepEqual(gainsFromNeutral(null), DEFAULT);
});

test("套上增益后那颗偏色像素变成中性灰", () => {
  const data = img([[100, 150, 200, 255]], 1, 1);
  const g = gainsFromNeutral([100, 150, 200]);
  assert.equal(applyWhiteBalance(data, 1, 1, g), true);
  assert.deepEqual([...data], [150, 150, 150, 255]);
});

test("alpha 一个字节都不动，全透明的像素也跳过", () => {
  const data = img([[10, 20, 30, 200], [40, 50, 60, 0]], 2, 1);
  applyWhiteBalance(data, 2, 1, { r: 2, g: 2, b: 2 });
  assert.deepEqual([...data], [20, 40, 60, 200, 40, 50, 60, 0]);
});

test("自动白点取最亮的一撮", () => {
  // 十颗暗的 + 两颗亮的偏蓝灰；分位 2% 应落在亮的那两颗上
  const px = [];
  for (let i = 0; i < 10; i++) px.push([20, 20, 20, 255]);
  px.push([100, 150, 200, 255], [100, 150, 200, 255]);
  const { gains, sample } = autoGains(img(px, 12, 1), 12, 1, "high");
  assert.deepEqual(sample, [100, 150, 200]);
  assert.ok(Math.abs(gains.r - 1.5) < 1e-9);
});

test("自动白点取最暗的一撮", () => {
  const px = [];
  for (let i = 0; i < 10; i++) px.push([220, 220, 220, 255]);
  px.push([30, 45, 60, 255], [30, 45, 60, 255]);
  const { sample } = autoGains(img(px, 12, 1), 12, 1, "low");
  assert.deepEqual(sample, [30, 45, 60]);
});

test("灰度世界模式拿整幅平均当灰", () => {
  const data = img([[100, 150, 200, 255], [200, 150, 100, 255]], 2, 1);
  const { sample } = autoGains(data, 2, 1, "gray");
  assert.deepEqual(sample, [150, 150, 150]);
});

test("空图和全透明图都不抛异常，返回恒等", () => {
  assert.deepEqual(autoGains(null, 0, 0, "high").gains, DEFAULT);
  const clear = img([[0, 0, 0, 0]], 1, 1);
  assert.deepEqual(autoGains(clear, 1, 1, "gray").sample, null);
});

test("tintOf 归一化出当前偏向的颜色", () => {
  const t = tintOf({ r: 2, g: 1, b: 1 });
  assert.ok(Math.abs(t.r - 0.5) < 1e-9 && Math.abs(t.g - 0.25) < 1e-9 && Math.abs(t.b - 0.25) < 1e-9);
});

test("预设完整且原图是恒等，presetOf 是副本", () => {
  assert.equal(PRESETS.length, 6);
  const none = PRESETS.find((p) => p.key === "none");
  assert.equal(isIdentity(none), true);
  const copy = presetOf("shade");
  copy.r = 9;
  assert.ok(PRESETS.find((p) => p.key === "shade").r < 2, "改副本不能污染常量表");
  assert.deepEqual(presetOf("乱写"), DEFAULT);
});

test("两次同样增益等于一次平方，不是幂等", () => {
  const data = img([[100, 100, 100, 255]], 1, 1);
  applyWhiteBalance(data, 1, 1, { r: 2, g: 2, b: 2 });
  applyWhiteBalance(data, 1, 1, { r: 2, g: 2, b: 2 });
  assert.deepEqual([...data], [255, 255, 255, 255], "夹到上限，说明确实是乘了两次");
});

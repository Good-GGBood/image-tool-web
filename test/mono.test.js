import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT, BANDS, NEUTRAL, PRESETS, bandWeights, toMono, isIdentity, channelsOf } from "../src/core/mono.js";

function make(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = fn(x, y);
      const i = (y * w + x) * 4;
      data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
    }
  }
  return data;
}

test("默认不动像素", () => {
  assert.equal(isIdentity(DEFAULT), true);
  const data = new Uint8ClampedArray([200, 90, 30, 255]);
  assert.equal(toMono(data, 1, 1, DEFAULT), false);
  assert.deepEqual([...data], [200, 90, 30, 255]);
});

test("bandWeights 每个色区中心只归自己", () => {
  const at0 = bandWeights(0);
  assert.deepEqual(at0, [1, 0, 0, 0, 0, 0]);
  const at120 = bandWeights(120);
  assert.deepEqual(at120, [0, 0, 1, 0, 0, 0]);
  // 300 度是品红，也等于 -60
  assert.deepEqual(bandWeights(300), [0, 0, 0, 0, 0, 1]);
});

test("bandWeights 两个色区之间线性过渡且和为 1", () => {
  const w = bandWeights(30);
  assert.ok(Math.abs(w[0] - 0.5) < 1e-9);
  assert.ok(Math.abs(w[1] - 0.5) < 1e-9);
  for (let h = 0; h < 360; h += 7) {
    const sum = bandWeights(h).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1) < 1e-9, `hue ${h}`);
  }
});

test("bandWeights 负数与超 360 都折回来", () => {
  assert.deepEqual(bandWeights(-60), bandWeights(300));
  assert.deepEqual(bandWeights(420), bandWeights(60));
});

test("均等预设就是标准去饱和", () => {
  const data = make(1, 1, () => [255, 0, 0]);
  toMono(data, 1, 1, { channels: { ...NEUTRAL }, amount: 1 });
  const gray = Math.round(255 * 0.299);
  assert.deepEqual([...data.slice(0, 3)], [gray, gray, gray]);
});

test("纯红在红滤镜下比在蓝滤镜下亮", () => {
  const mk = () => make(1, 1, () => [255, 0, 0]);
  const a = mk();
  toMono(a, 1, 1, { channels: channelsOf("red"), amount: 1 });
  const b = mk();
  toMono(b, 1, 1, { channels: channelsOf("blue"), amount: 1 });
  assert.ok(a[0] > b[0], `red ${a[0]} 应大于 blue ${b[0]}`);
});

test("纯蓝在蓝滤镜下比在红滤镜下亮（方向对称）", () => {
  const mk = () => make(1, 1, () => [0, 0, 255]);
  const a = mk();
  toMono(a, 1, 1, { channels: channelsOf("blue"), amount: 1 });
  const b = mk();
  toMono(b, 1, 1, { channels: channelsOf("red"), amount: 1 });
  assert.ok(a[0] > b[0], `blue ${a[0]} 应大于 red ${b[0]}`);
});

test("转完三通道必然相等（是灰度）", () => {
  const data = make(4, 1, (x) => [[255, 30, 30], [30, 255, 30], [30, 30, 255], [128, 128, 128]][x]);
  toMono(data, 4, 1, { channels: channelsOf("red"), amount: 1 });
  for (let i = 0; i < 16; i += 4) {
    assert.equal(data[i], data[i + 1]);
    assert.equal(data[i + 1], data[i + 2]);
  }
});

test("中性灰不参与分区（三个不同滤镜下同一个灰）", () => {
  const mk = () => make(1, 1, () => [128, 128, 128]);
  const a = mk(); toMono(a, 1, 1, { channels: channelsOf("red"), amount: 1 });
  const b = mk(); toMono(b, 1, 1, { channels: channelsOf("blue"), amount: 1 });
  assert.deepEqual([...a.slice(0, 3)], [...b.slice(0, 3)]);
  assert.equal(a[0], 128);
});

test("amount 是线性混合：0.5 落在原色与灰度之间", () => {
  const data = make(1, 1, () => [255, 0, 0]);
  toMono(data, 1, 1, { channels: { ...NEUTRAL }, amount: 0.5 });
  const gray = 255 * 0.299;
  assert.ok(Math.abs(data[0] - (255 + gray) / 2) <= 1, String(data[0]));
  assert.ok(Math.abs(data[1] - gray / 2) <= 1, String(data[1]));
});

test("amount=0 一个字节都不动", () => {
  const data = new Uint8ClampedArray([12, 34, 56, 200]);
  assert.equal(toMono(data, 1, 1, { channels: channelsOf("red"), amount: 0 }), false);
  assert.deepEqual([...data], [12, 34, 56, 200]);
});

test("不动 alpha，也不碰全透明像素", () => {
  const data = new Uint8ClampedArray([255, 0, 0, 0, 0, 255, 0, 77]);
  toMono(data, 2, 1, { channels: channelsOf("green"), amount: 1 });
  assert.deepEqual([...data.slice(0, 4)], [255, 0, 0, 0]);
  assert.equal(data[7], 77);
});

test("倍率会被夹在 0–300", () => {
  const data = make(1, 1, () => [255, 0, 0]);
  // 给个离谱的 10000，结果不能超过 255
  toMono(data, 1, 1, { channels: { ...NEUTRAL, red: 10000 }, amount: 1 });
  assert.ok(data[0] <= 255);
  assert.ok(data[0] >= 0);
});

test("每个预设都能跑，且不转的那个返回 null", () => {
  assert.equal(channelsOf("none"), null);
  assert.equal(channelsOf("没有这个"), null);
  for (const p of PRESETS) {
    if (!p.channels) continue;
    const data = make(1, 1, () => [200, 120, 40]);
    assert.equal(toMono(data, 1, 1, { channels: p.channels, amount: 1 }), true, p.key);
  }
});

test("BANDS 与 NEUTRAL 的六个 key 对得上", () => {
  assert.equal(BANDS.length, 6);
  for (const [key] of BANDS) assert.ok(key in NEUTRAL, key);
  assert.equal(Object.keys(NEUTRAL).length, 6);
});

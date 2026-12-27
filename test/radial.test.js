import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT, MAX_AMOUNT, PRESETS, applyRadial, isIdentity, normalize, presetOf } from "../src/core/radial.js";

function solid(width, height, rgb) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgb[0];
    data[i + 1] = rgb[1];
    data[i + 2] = rgb[2];
    data[i + 3] = 255;
  }
  return data;
}

// 竖条纹：一行里明暗交替，模糊后条纹会被抹平
function stripes(width, height) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = x % 2 === 0 ? 0 : 255;
      const i = (y * width + x) * 4;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return data;
}

// 相邻像素的平均绝对差：比"整行最大最小差"可靠 —— 中心点自己不动，
// 一条 0/255 的条纹就算旁边全糊了，极值也还在。
function roughness(data, width, height) {
  let sum = 0;
  let n = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 1; x < width; x++) {
      const i = (y * width + x) * 4;
      sum += Math.abs(data[i] - data[i - 4]);
      n += 1;
    }
  }
  return sum / n;
}

function rowSpread(data, width, y) {
  let lo = 255;
  let hi = 0;
  for (let x = 0; x < width; x++) {
    const v = data[(y * width + x) * 4];
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return hi - lo;
}

test("默认参数不动一个像素", () => {
  const data = stripes(16, 8);
  const before = Array.from(data);
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(applyRadial(data, 16, 8, DEFAULT), false);
  assert.deepEqual(Array.from(data), before);
});

test("强度为 0 时不碰像素", () => {
  const data = stripes(16, 8);
  const before = Array.from(data);
  assert.equal(applyRadial(data, 16, 8, { ...DEFAULT, amount: 0 }), false);
  assert.deepEqual(Array.from(data), before);
});

test("纯色图模糊之后还是纯色", () => {
  const data = solid(24, 16, [40, 90, 160]);
  assert.equal(applyRadial(data, 24, 16, { ...DEFAULT, amount: 100 }), true);
  for (let i = 0; i < data.length; i += 4) {
    assert.equal(data[i], 40, `位置 ${i} 的红通道串了`);
    assert.equal(data[i + 1], 90);
    assert.equal(data[i + 2], 160);
  }
});

test("缩放模糊把条纹抹平", () => {
  const width = 40;
  const height = 24;
  const sharp = stripes(width, height);
  const before = roughness(sharp, width, height);
  applyRadial(sharp, width, height, { mode: "zoom", amount: 100, cx: 0.5, cy: 0.5 });
  const after = roughness(sharp, width, height);
  assert.ok(before >= 250, `原本相邻差该接近 255，实测 ${before}`);
  assert.ok(after < before / 2, `模糊后相邻差该明显变小：${before} -> ${after}`);
});

test("旋转模糊也把条纹抹平", () => {
  const width = 40;
  const height = 24;
  const data = stripes(width, height);
  const before = roughness(data, width, height);
  applyRadial(data, width, height, { mode: "spin", amount: 100, cx: 0.5, cy: 0.5 });
  const after = roughness(data, width, height);
  assert.ok(after < before / 2, `旋转模糊没起作用：${before} -> ${after}`);
});

test("中心点自己不动：糊的是它周围", () => {
  const width = 41;
  const height = 21;
  const data = stripes(width, height);
  const center = Array.from(data.slice(((10 * width) + 20) * 4, ((10 * width) + 20) * 4 + 3));
  applyRadial(data, width, height, { mode: "zoom", amount: 100, cx: 0.5, cy: 0.5 });
  // 中心像素朝中心收 0 距离 —— 所有采样点都落在它自己身上
  const after = Array.from(data.slice(((10 * width) + 20) * 4, ((10 * width) + 20) * 4 + 3));
  assert.deepEqual(after, center);
});

test("中心越靠边，整图糊得越均匀", () => {
  const width = 40;
  const height = 24;
  const mid = stripes(width, height);
  applyRadial(mid, width, height, { mode: "zoom", amount: 100, cx: 0.5, cy: 0.5 });
  const corner = stripes(width, height);
  applyRadial(corner, width, height, { mode: "zoom", amount: 100, cx: 0, cy: 0 });
  // 中心在正中间时，中间那一小圈几乎不动，整图还留着一块清楚的；
  // 挪到角上以后每个像素离中心都有距离，整张均匀糊开 —— 相邻差更小。
  assert.ok(
    roughness(corner, width, height) < roughness(mid, width, height),
    `中心在角上该糊得更均匀：${roughness(corner, width, height)} vs ${roughness(mid, width, height)}`,
  );
});

test("强度越大越糊", () => {
  const width = 48;
  const height = 24;
  const low = stripes(width, height);
  const high = stripes(width, height);
  applyRadial(low, width, height, { mode: "zoom", amount: 20, cx: 0.5, cy: 0.5 });
  applyRadial(high, width, height, { mode: "zoom", amount: 100, cx: 0.5, cy: 0.5 });
  assert.ok(roughness(high, width, height) < roughness(low, width, height));
});

test("alpha 一个字节都不动", () => {
  const width = 20;
  const height = 10;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = (i / 4) % 255;
    data[i + 3] = 200;
  }
  applyRadial(data, width, height, { mode: "spin", amount: 80, cx: 0.5, cy: 0.5 });
  for (let i = 3; i < data.length; i += 4) assert.equal(data[i], 200);
});

test("全透明像素不被染色", () => {
  const data = new Uint8ClampedArray(4 * 4 * 4);
  applyRadial(data, 4, 4, { mode: "zoom", amount: 100, cx: 0.5, cy: 0.5 });
  for (let i = 0; i < data.length; i++) assert.equal(data[i], 0);
});

test("同参数两遍得到逐像素相同的结果", () => {
  const a = stripes(30, 20);
  const b = stripes(30, 20);
  applyRadial(a, 30, 20, { mode: "spin", amount: 70, cx: 0.4, cy: 0.6 });
  applyRadial(b, 30, 20, { mode: "spin", amount: 70, cx: 0.4, cy: 0.6 });
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("参数被夹回合法范围", () => {
  const o = normalize({ mode: "spin", amount: 999, cx: -3, cy: 5 });
  assert.equal(o.amount, MAX_AMOUNT);
  assert.equal(o.cx, 0);
  assert.equal(o.cy, 1);
  assert.equal(o.mode, "spin");
  assert.equal(normalize({ mode: "乱写" }).mode, "zoom");
  assert.equal(normalize(null).amount, 0);
});

test("预设完整，none 是恒等", () => {
  assert.ok(PRESETS.length >= 4);
  for (const p of PRESETS) {
    assert.ok(p.key && p.label);
    assert.equal(normalize(p).mode, p.mode);
  }
  assert.equal(isIdentity(presetOf("none")), true);
  assert.equal(isIdentity(presetOf("rush")), false);
  // 预设对象是副本，改它不该污染常量表
  const copy = presetOf("burst");
  copy.amount = 0;
  assert.equal(PRESETS.find((p) => p.key === "burst").amount, 100);
});

test("1×1 图不除零也不抛", () => {
  const data = new Uint8ClampedArray([12, 34, 56, 255]);
  assert.equal(applyRadial(data, 1, 1, { mode: "spin", amount: 100, cx: 0.5, cy: 0.5 }), true);
  assert.deepEqual(Array.from(data), [12, 34, 56, 255]);
});

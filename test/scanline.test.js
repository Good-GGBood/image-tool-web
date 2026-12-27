import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MIN_PERIOD,
  MAX_PERIOD,
  MASKS,
  PRESETS,
  normalize,
  isIdentity,
  presetOf,
  lineTable,
  meanTransmission,
  gainOf,
  lineAt,
  maskSlotAt,
  scanLines,
} from "../src/core/scanline.js";

function image(width, height, fn) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a = 255] = fn(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  }
  return data;
}

function px(data, width, x, y) {
  const i = (y * width + x) * 4;
  return [data[i], data[i + 1], data[i + 2], data[i + 3]];
}

function mean(data) {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < data.length; i += 4) {
    sum += data[i] + data[i + 1] + data[i + 2];
    n += 3;
  }
  return sum / n;
}

test("默认参数不动画面", () => {
  const data = image(6, 6, () => [90, 120, 150]);
  const copy = Uint8ClampedArray.from(data);
  const r = scanLines(data, 6, 6, DEFAULT);
  assert.equal(r.touched, false);
  assert.deepEqual(Array.from(data), Array.from(copy));
});

test("没传参数也不动", () => {
  const data = image(4, 4, () => [10, 20, 30]);
  const copy = Uint8ClampedArray.from(data);
  assert.equal(scanLines(data, 4, 4, undefined).touched, false);
  assert.deepEqual(Array.from(data), Array.from(copy));
});

test("周期夹在 2 到 16 之间并取整", () => {
  assert.equal(normalize({ period: 0 }).period, MIN_PERIOD);
  assert.equal(normalize({ period: 99 }).period, MAX_PERIOD);
  assert.equal(normalize({ period: 4.6 }).period, 5);
  assert.equal(normalize({ period: "7" }).period, 7);
});

test("强度夹在 0 到 100 并归一化", () => {
  assert.equal(normalize({ strength: -20 }).strength, 0);
  assert.equal(normalize({ strength: 300 }).strength, 1);
  assert.equal(normalize({ strength: 45 }).strength, 0.45);
});

test("坏字段回落到默认值", () => {
  const o = normalize({ period: null, strength: "", mask: 7, maskStrength: undefined });
  assert.equal(o.period, DEFAULT.period);
  assert.equal(o.strength, DEFAULT.strength / 100);
  assert.equal(o.mask, DEFAULT.mask);
  assert.equal(o.maskStrength, DEFAULT.maskStrength / 100);
  assert.equal(normalize(null).period, DEFAULT.period);
});

test("未知荫罩退回不开", () => {
  assert.equal(normalize({ mask: "aperture" }).mask, "none");
  assert.ok(MASKS.some(([k]) => k === "grille"));
  assert.ok(MASKS.some(([k]) => k === "slot"));
});

test("强度与荫罩都关时算恒等", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity({ strength: 0.2 }), true);
  assert.equal(isIdentity({ strength: 3 }), false);
  assert.equal(isIdentity({ mask: "grille", maskStrength: 20 }), false);
});

test("一个周期内的暗缝比亮行暗", () => {
  const o = normalize({ period: 4, strength: 80 });
  const table = lineTable(o);
  assert.equal(table.length, 4);
  // 余弦在 i=0 处是 1（最暗），半周期 i=2 处是 0（最亮），i=1 与 i=3 对称。
  assert.ok(table[0] < table[1]);
  assert.ok(table[1] < table[2]);
  assert.ok(Math.abs(table[1] - table[3]) < 1e-6);
});

test("平均透过率是余弦的一半，加上荫罩再乘一次", () => {
  const plain = normalize({ period: 3, strength: 100 });
  assert.ok(Math.abs(meanTransmission(plain) - 0.5) < 1e-6);
  const masked = normalize({ period: 3, strength: 100, mask: "grille", maskStrength: 100 });
  assert.ok(Math.abs(meanTransmission(masked) - 0.5 / 3) < 1e-6);
  assert.ok(gainOf(plain) > 1.9 && gainOf(plain) < 2.1);
});

test("亮度补偿把平均亮度拉回来", () => {
  // 行数要足够多，采样才收敛到「半个周期被压暗」这个期望；
  // 9 行配周期 2 会数出 5 暗 4 亮，平均被结构性地拉低，那不是补偿算错。
  for (const period of [2, 3, 4, 5]) {
    const data = image(9, 120, () => [60, 60, 60]);
    const before = mean(data);
    scanLines(data, 9, 120, { period, strength: 100 });
    assert.ok(Math.abs(mean(data) - before) < 6, `周期 ${period}：平均 ${mean(data).toFixed(1)} 应接近 ${before}`);
  }
});

test("隔行变暗：一行全黑一行回来", () => {
  const data = image(4, 2, () => [100, 100, 100]);
  scanLines(data, 4, 2, { period: 2, strength: 100 });
  const dark = px(data, 4, 0, 0)[0];
  const light = px(data, 4, 0, 1)[0];
  assert.ok(dark < 5, `第 0 行应被压黑，实得 ${dark}`);
  assert.ok(light > 150, `第 1 行应被补偿提亮，实得 ${light}`);
});

test("周期决定明暗交替的疏密", () => {
  const data = image(4, 8, () => [100, 100, 100]);
  scanLines(data, 4, 8, { period: 4, strength: 90 });
  const rows = [];
  for (let y = 0; y < 8; y++) rows.push(px(data, 4, 0, y)[0]);
  // 余弦从最暗行起算，第 0 行最暗、第 2 行最亮。
  assert.ok(rows[0] < rows[2]);
  assert.ok(rows[2] > rows[3]);
  // 第 0 行与第 4 行同相位
  assert.ok(Math.abs(rows[0] - rows[4]) < 2, `第 0 行 ${rows[0]} 与第 4 行 ${rows[4]} 应同相`);
});

test("竖条荫罩每列只留一个通道", () => {
  const data = image(3, 1, () => [200, 200, 200]);
  scanLines(data, 3, 1, { period: 2, strength: 0, mask: "grille", maskStrength: 100 });
  const r = px(data, 3, 0, 0);
  const g = px(data, 3, 1, 0);
  const b = px(data, 3, 2, 0);
  assert.ok(r[0] > 150 && r[1] === 0 && r[2] === 0, `第 0 列应只剩红：${r}`);
  assert.ok(g[1] > 150 && g[0] === 0 && g[2] === 0, `第 1 列应只剩绿：${g}`);
  assert.ok(b[2] > 150 && b[0] === 0 && b[1] === 0, `第 2 列应只剩蓝：${b}`);
});

test("横槽荫罩隔行错开一列", () => {
  const o = normalize({ mask: "slot", maskStrength: 60 });
  assert.deepEqual([0, 1, 2].map((x) => maskSlotAt(x, 0, o)), [0, 1, 2]);
  assert.deepEqual([0, 1, 2].map((x) => maskSlotAt(x, 2, o)), [1, 2, 0]);
  const plain = normalize({ mask: "grille", maskStrength: 60 });
  assert.deepEqual([0, 1, 2].map((x) => maskSlotAt(x, 2, plain)), [0, 1, 2]);
  assert.equal(maskSlotAt(0, 0, normalize({ mask: "none", maskStrength: 60 })), -1);
});

test("不开荫罩时三通道同步变暗", () => {
  const data = image(3, 2, () => [120, 140, 160]);
  scanLines(data, 3, 2, { period: 2, strength: 100 });
  const p = px(data, 3, 1, 0);
  assert.equal(p[0], 0);
  assert.equal(p[1], 0);
  assert.equal(p[2], 0);
});

test("透明像素一个字节都不动", () => {
  const data = image(3, 3, (x) => (x === 0 ? [0, 0, 0, 0] : [100, 100, 100, 255]));
  const copy = Uint8ClampedArray.from(data);
  scanLines(data, 3, 3, { period: 2, strength: 100, mask: "grille", maskStrength: 80 });
  for (let y = 0; y < 3; y++) {
    assert.deepEqual(px(data, 3, 0, y), px(copy, 3, 0, y));
  }
});

test("alpha 一律不改", () => {
  const data = image(2, 3, () => [90, 90, 90, 128]);
  scanLines(data, 2, 3, { period: 3, strength: 80, mask: "grille", maskStrength: 40 });
  for (let y = 0; y < 3; y++) assert.equal(px(data, 2, 0, y)[3], 128);
});

test("同一份参数跑两次结果一致", () => {
  const a = image(8, 8, (x, y) => [x * 20, y * 20, 90]);
  const b = Uint8ClampedArray.from(a);
  scanLines(a, 8, 8, { period: 5, strength: 70, mask: "slot", maskStrength: 35 });
  scanLines(b, 8, 8, { period: 5, strength: 70, mask: "slot", maskStrength: 35 });
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("五套预设都合法，除不开外都真的改画面", () => {
  assert.equal(PRESETS.length, 5);
  for (const p of PRESETS) {
    const data = image(12, 12, () => [110, 120, 130]);
    const r = scanLines(data, 12, 12, p);
    if (p.key === "off") assert.equal(r.touched, false);
    else assert.equal(r.touched, true, `${p.key} 应改画面`);
  }
});

test("预设给的是副本，改它不影响下一次", () => {
  const a = presetOf("crt");
  a.period = 99;
  assert.equal(presetOf("crt").period, 4);
  assert.equal(presetOf("nope"), null);
  assert.ok(PRESETS.every((p) => p.key && p.label));
});

test("单像素与空缓冲都不崩", () => {
  const one = image(1, 1, () => [100, 100, 100]);
  const r = scanLines(one, 1, 1, { period: 3, strength: 60 });
  assert.equal(r.touched, true);
  const empty = new Uint8ClampedArray(0);
  assert.equal(scanLines(empty, 0, 0, { period: 3, strength: 60 }).touched, false);
});

test("lineAt 与表一致，返回增益", () => {
  const o = normalize({ period: 4, strength: 60 });
  const table = lineTable(o);
  for (let y = 0; y < 8; y++) {
    assert.ok(Math.abs(lineAt(y, o, table) - table[y % 4]) < 1e-6);
  }
  const data = image(4, 4, () => [80, 80, 80]);
  const r = scanLines(data, 4, 4, o);
  assert.ok(r.gain > 1 && r.gain < 2);
});

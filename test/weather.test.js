import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT, MODES, isIdentity, normalize, weather } from "../src/core/weather.js";

/** 造一张平色 RGBA 图。 */
function flat(w, h, r, g, b, a = 255) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = a;
  }
  return data;
}

function mean(data) {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    sum += (data[i] + data[i + 1] + data[i + 2]) / 3;
    n++;
  }
  return n ? sum / n : 0;
}

function deviation(data) {
  const m = mean(data);
  let sum = 0;
  let n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const v = (data[i] + data[i + 1] + data[i + 2]) / 3;
    sum += (v - m) ** 2;
    n++;
  }
  return n ? Math.sqrt(sum / n) : 0;
}

function countAbove(data, base, gap) {
  let n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] > base + gap) n++;
  }
  return n;
}

function diffCount(a, b) {
  let n = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) n++;
  }
  return n;
}

test("normalize 把越界值与坏值拉回来", () => {
  const o = normalize({ kind: "hail", strength: 500, density: -30, size: 250, angle: 200, seed: -12 });
  assert.equal(o.kind, "rain");
  assert.equal(o.strength, 100);
  assert.equal(o.density, 0);
  assert.equal(o.size, 100);
  assert.equal(o.angle, 80);
  assert.equal(o.seed, 12);
});

test("normalize 把空串当没给，不当 0", () => {
  const o = normalize({ kind: "", strength: "", density: "", size: "", angle: "", seed: "" });
  assert.equal(o.kind, DEFAULT.kind);
  assert.equal(o.strength, DEFAULT.strength);
  assert.equal(o.density, DEFAULT.density);
  assert.equal(o.seed, DEFAULT.seed);
});

test("normalize 认得出三种天气", () => {
  for (const [kind] of MODES) assert.equal(normalize({ kind }).kind, kind);
});

test("isIdentity 只看强度", () => {
  assert.equal(isIdentity({ strength: 0 }), true);
  assert.equal(isIdentity({ strength: 0.4 }), true);
  assert.equal(isIdentity({ strength: 8 }), false);
  assert.equal(isIdentity(null), true);
});

test("空图与零尺寸不动手", () => {
  assert.deepEqual(weather(new Uint8ClampedArray(0), 0, 0, { strength: 100 }), { touched: false, marks: 0 });
  assert.deepEqual(weather(new Uint8ClampedArray(16), 4, 4, { strength: 100 }), { touched: false, marks: 0 });
});

test("强度 0 一个字节都不改", () => {
  const data = flat(40, 30, 80, 90, 100);
  const before = Uint8ClampedArray.from(data);
  const res = weather(data, 40, 30, { kind: "snow", strength: 0, density: 90 });
  assert.deepEqual(res, { touched: false, marks: 0 });
  assert.equal(diffCount(before, data), 0);
});

test("雨在平灰上会出亮点，而且只往白里推", () => {
  const data = flat(80, 60, 80, 80, 80);
  const res = weather(data, 80, 60, { kind: "rain", strength: 100, density: 70, size: 60 });
  assert.ok(res.marks > 0, "应该有雨丝像素");
  assert.ok(countAbove(data, 80, 30) > 0, "应该出现明显更亮的像素");
  assert.ok(mean(data) > 80, "整体应该变亮");
  for (let i = 0; i < data.length; i += 4) {
    assert.ok(data[i] >= 80, "不应该有比原图更暗的像素");
  }
});

test("雨量 0 时一滴都不下", () => {
  const data = flat(60, 60, 80, 80, 80);
  const res = weather(data, 60, 60, { kind: "rain", strength: 100, density: 0 });
  assert.equal(res.marks, 0);
  assert.equal(mean(data), 80);
});

test("雨量越大，落下的雨丝越多", () => {
  const light = flat(90, 70, 90, 90, 90);
  const heavy = flat(90, 70, 90, 90, 90);
  const a = weather(light, 90, 70, { kind: "rain", strength: 100, density: 20 });
  const b = weather(heavy, 90, 70, { kind: "rain", strength: 100, density: 80 });
  assert.ok(b.marks > a.marks, `${b.marks} 应该大于 ${a.marks}`);
});

test("雨的角度会改变落点", () => {
  const a = flat(80, 60, 90, 90, 90);
  const b = flat(80, 60, 90, 90, 90);
  weather(a, 80, 60, { kind: "rain", strength: 100, density: 60, angle: 0 });
  weather(b, 80, 60, { kind: "rain", strength: 100, density: 60, angle: 45 });
  assert.ok(diffCount(a, b) > 0, "换角度应该画在不同位置");
});

test("雪片越大，被雪盖住的面积越大", () => {
  const small = flat(90, 90, 70, 70, 70);
  const big = flat(90, 90, 70, 70, 70);
  weather(small, 90, 90, { kind: "snow", strength: 100, density: 40, size: 5 });
  weather(big, 90, 90, { kind: "snow", strength: 100, density: 40, size: 95 });
  assert.ok(countAbove(big, 70, 20) > countAbove(small, 70, 20));
});

test("雾会抬高亮度、压低反差", () => {
  // 一半黑一半白的图：雾应该同时提亮黑的那半、并让两半靠近
  const w = 80;
  const h = 40;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const v = x < w / 2 ? 30 : 220;
      data[p] = v;
      data[p + 1] = v;
      data[p + 2] = v;
      data[p + 3] = 255;
    }
  }
  const before = { mean: mean(data), std: deviation(data) };
  weather(data, w, h, { kind: "fog", strength: 100, density: 70 });
  assert.ok(mean(data) > before.mean, "雾应该提亮整体");
  assert.ok(deviation(data) < before.std, "雾应该压低反差");
});

test("纯白像素在任何天气下都不变", () => {
  for (const [kind] of MODES) {
    const data = flat(40, 40, 255, 255, 255);
    weather(data, 40, 40, { kind, strength: 100, density: 90 });
    assert.equal(mean(data), 255, `${kind} 不该把白色压暗`);
  }
});

test("透明像素的颜色不被写", () => {
  const data = flat(40, 40, 20, 20, 20, 0);
  weather(data, 40, 40, { kind: "snow", strength: 100, density: 90, size: 90 });
  for (let i = 0; i < data.length; i += 4) {
    assert.equal(data[i], 20);
    assert.equal(data[i + 3], 0);
  }
});

test("同一个 seed 得到同一场天气", () => {
  const a = flat(70, 50, 60, 70, 80);
  const b = flat(70, 50, 60, 70, 80);
  weather(a, 70, 50, { kind: "rain", strength: 80, density: 60, seed: 42 });
  weather(b, 70, 50, { kind: "rain", strength: 80, density: 60, seed: 42 });
  assert.equal(diffCount(a, b), 0);
});

test("换 seed 就是另一场天气", () => {
  const a = flat(70, 50, 60, 70, 80);
  const b = flat(70, 50, 60, 70, 80);
  weather(a, 70, 50, { kind: "snow", strength: 90, density: 60, seed: 1 });
  weather(b, 70, 50, { kind: "snow", strength: 90, density: 60, seed: 2 });
  assert.ok(diffCount(a, b) > 0);
});

test("1×1 不崩", () => {
  const data = flat(1, 1, 120, 120, 120);
  const res = weather(data, 1, 1, { kind: "fog", strength: 100, density: 100 });
  assert.equal(typeof res.touched, "boolean");
  assert.equal(data.length, 4);
});

test("强度 50 的变化小于强度 100", () => {
  const half = flat(80, 60, 60, 60, 60);
  const full = flat(80, 60, 60, 60, 60);
  weather(half, 80, 60, { kind: "snow", strength: 50, density: 80, size: 70 });
  weather(full, 80, 60, { kind: "snow", strength: 100, density: 80, size: 70 });
  assert.ok(mean(half) < mean(full));
  assert.ok(mean(half) > 60);
});

test("三种天气都能跑，且互相不一样", () => {
  const outs = MODES.map(([kind]) => {
    const data = flat(80, 60, 100, 90, 80);
    const res = weather(data, 80, 60, { kind, strength: 100, density: 70, size: 60 });
    return { kind, marks: res.marks, mean: mean(data), data };
  });
  for (const o of outs) assert.ok(o.touched !== false, `${o.kind} 应该有变化`);
  assert.ok(diffCount(outs[0].data, outs[1].data) > 0);
  assert.ok(diffCount(outs[1].data, outs[2].data) > 0);
});

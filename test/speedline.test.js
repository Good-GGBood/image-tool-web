// 速度线：夹值、恒等、中心留白、放射方向、可复现、线的疏密与粗细。

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  MAX_AMOUNT,
  MIN_COUNT,
  MAX_COUNT,
  MIN_WIDTH,
  MAX_WIDTH,
  TONES,
  PRESETS,
  normalize,
  isIdentity,
  presetOf,
  lineAt,
  speedlines,
} from "../src/core/speedline.js";

function blank(w, h, rgb = [200, 200, 200]) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < d.length; i += 4) {
    d[i] = rgb[0];
    d[i + 1] = rgb[1];
    d[i + 2] = rgb[2];
    d[i + 3] = 255;
  }
  return d;
}

function changedCount(a, b) {
  let n = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) n++;
  }
  return n;
}

test("速度线: 默认不动，amount 归零也不动", () => {
  const d = blank(40, 30);
  const copy = new Uint8ClampedArray(d);
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({ amount: 0.4 }), true);
  assert.equal(isIdentity({ amount: 1 }), false);
  assert.equal(speedlines(d, 40, 30, DEFAULT).touched, false);
  assert.deepEqual(Array.from(d), Array.from(copy));
});

test("速度线: 数值夹回范围并取整", () => {
  const o = normalize({ amount: 500, count: 9999, inner: 5, width: 999, ramp: 0, seed: -70 });
  assert.equal(o.amount, MAX_AMOUNT);
  assert.equal(o.count, MAX_COUNT);
  assert.equal(o.inner, 0.92);
  assert.equal(o.width, MAX_WIDTH);
  assert.equal(o.ramp, 0.02);
  assert.equal(o.seed, 0);
  const p = normalize({ amount: -5, count: 1, width: 0 });
  assert.equal(p.amount, 0);
  assert.equal(p.count, MIN_COUNT);
  assert.equal(p.width, MIN_WIDTH);
});

test("速度线: 缺字段与坏值回落默认", () => {
  for (const bad of [null, undefined, "", "abc", {}, { amount: null, count: NaN }]) {
    const o = normalize(bad);
    assert.equal(o.amount, DEFAULT.amount);
    assert.equal(o.count, DEFAULT.count);
    assert.equal(o.width, DEFAULT.width);
    assert.equal(o.seed, DEFAULT.seed);
    assert.equal(o.tone, DEFAULT.tone);
  }
});

test("速度线: 认不得的色调退回黑线", () => {
  assert.equal(normalize({ tone: "rainbow" }).tone, "dark");
  assert.equal(normalize({ tone: "light" }).tone, "light");
  assert.equal(TONES.length, 2);
});

test("速度线: 中心那一圈是干净的", () => {
  const o = normalize({ amount: 100, count: 80, inner: 0.4 });
  // 内圆以内的每个角度都该是 0。
  let solid = 0;
  for (let a = 0; a < 720; a++) {
    if (lineAt((a / 720) * Math.PI * 2, 0.2, o) > 0) solid++;
  }
  assert.equal(solid, 0);
});

test("速度线: 越往外线越实", () => {
  const o = normalize({ amount: 100, count: 48, inner: 0.2, ramp: 0.4, seed: 9 });
  // 找一个角度，比较起点附近与画面边缘的覆盖强度。
  let best = -1;
  let bestA = 0;
  for (let a = 0; a < 3600; a++) {
    const ang = (a / 3600) * Math.PI * 2;
    const near = lineAt(ang, 0.3, o);
    const far = lineAt(ang, 1.2, o);
    const score = far - near;
    if (score > best) {
      best = score;
      bestA = ang;
    }
  }
  assert.ok(best > 0.2, `边缘应比起点实，实测 ${best}`);
  assert.ok(lineAt(bestA, 1.2, o) > lineAt(bestA, 0.3, o));
});

test("速度线: 同一组参数每次重算都一样", () => {
  const o = normalize({ amount: 70, count: 60, seed: 4 });
  for (let a = 0; a < 200; a++) {
    const ang = (a / 200) * Math.PI * 2;
    assert.equal(lineAt(ang, 0.8, o), lineAt(ang, 0.8, o));
  }
});

test("速度线: 换个种子整张重排", () => {
  const a = normalize({ amount: 70, count: 60, seed: 4 });
  const b = normalize({ amount: 70, count: 60, seed: 5 });
  let diff = 0;
  for (let i = 0; i < 400; i++) {
    const ang = (i / 400) * Math.PI * 2;
    if (Math.abs(lineAt(ang, 0.9, a) - lineAt(ang, 0.9, b)) > 0.05) diff++;
  }
  assert.ok(diff > 40, `换种子应重排，实测只有 ${diff} 处不同`);
});

test("速度线: 线数越多，同一圈上被盖住的角度越多", () => {
  const few = normalize({ amount: 100, count: 12, inner: 0.1, width: 30, seed: 2 });
  const many = normalize({ amount: 100, count: 120, inner: 0.1, width: 30, seed: 2 });
  const covered = (o) => {
    let n = 0;
    for (let a = 0; a < 3600; a++) if (lineAt((a / 3600) * Math.PI * 2, 1, o) > 0) n++;
    return n;
  };
  assert.ok(covered(many) > covered(few) * 3, "120 条应比 12 条密得多");
});

test("速度线: 线越粗，同一圈上被盖住的角度越多", () => {
  const thin = normalize({ amount: 100, count: 40, inner: 0.1, width: 10, ramp: 0.05, seed: 6 });
  const thick = normalize({ amount: 100, count: 40, inner: 0.1, width: 90, ramp: 0.05, seed: 6 });
  const covered = (o) => {
    let n = 0;
    for (let a = 0; a < 3600; a++) if (lineAt((a / 3600) * Math.PI * 2, 1.1, o) > 0) n++;
    return n;
  };
  assert.ok(covered(thick) > covered(thin) * 2, "粗线应盖住更多角度");
});

test("速度线: 画面真的被改了，中心没被改", () => {
  const w = 200;
  const h = 160;
  const d = blank(w, h);
  const copy = new Uint8ClampedArray(d);
  const r = speedlines(d, w, h, { amount: 100, count: 60, inner: 0.3, width: 34, seed: 3 });
  assert.equal(r.touched, true);
  assert.equal(r.count, 60);
  assert.ok(changedCount(d, copy) > 800, "应有成片像素被压黑");
  // 正中心那一小块（inner 0.3 以内）一个像素都不动。
  const mid = (Math.floor(h / 2) * w + Math.floor(w / 2)) * 4;
  assert.equal(d[mid], copy[mid]);
});

test("速度线: 黑线变暗、白线变亮", () => {
  const dark = blank(120, 120, [180, 180, 180]);
  const light = blank(120, 120, [180, 180, 180]);
  const darkCopy = new Uint8ClampedArray(dark);
  speedlines(dark, 120, 120, { amount: 100, count: 50, inner: 0.1, width: 50, tone: "dark", seed: 1 });
  speedlines(light, 120, 120, { amount: 100, count: 50, inner: 0.1, width: 50, tone: "light", seed: 1 });
  let minD = 255;
  let maxL = 0;
  for (let i = 0; i < dark.length; i += 4) {
    if (dark[i] < minD) minD = dark[i];
    if (light[i] > maxL) maxL = light[i];
  }
  assert.ok(minD < 60, `黑线应压得很暗，实测最暗 ${minD}`);
  assert.ok(maxL > 240, `白线应提得很亮，实测最亮 ${maxL}`);
  assert.equal(darkCopy[0], 180);
});

test("速度线: 强度是混合，一半强度只改一半", () => {
  const full = blank(120, 120, [200, 200, 200]);
  const half = blank(120, 120, [200, 200, 200]);
  speedlines(full, 120, 120, { amount: 100, count: 50, inner: 0.1, width: 50, seed: 2 });
  speedlines(half, 120, 120, { amount: 50, count: 50, inner: 0.1, width: 50, seed: 2 });
  const dFull = 200 - Math.min(...Array.from({ length: 120 * 120 }, (_, i) => full[i * 4]));
  const dHalf = 200 - Math.min(...Array.from({ length: 120 * 120 }, (_, i) => half[i * 4]));
  assert.ok(dFull > 150, `满强度应几乎压到黑，实测差 ${dFull}`);
  assert.ok(dHalf > dFull * 0.35 && dHalf < dFull * 0.65, `半强度应是一半，实测 ${dHalf}/${dFull}`);
});

test("速度线: 透明像素不画，alpha 不改", () => {
  const w = 60;
  const h = 60;
  const d = blank(w, h, [120, 120, 120]);
  for (let i = 3; i < d.length; i += 4) d[i] = 0;
  const copy = new Uint8ClampedArray(d);
  speedlines(d, w, h, { amount: 100, count: 40, inner: 0.05, width: 60 });
  assert.deepEqual(Array.from(d), Array.from(copy));
});

test("速度线: 半透明的像素被画了，但 alpha 一点不动", () => {
  const w = 80;
  const h = 80;
  const d = blank(w, h, [220, 220, 220]);
  for (let i = 3; i < d.length; i += 4) d[i] = 128;
  speedlines(d, w, h, { amount: 100, count: 40, inner: 0.05, width: 60 });
  for (let i = 0; i < d.length; i += 4) assert.equal(d[i + 3], 128);
});

test("速度线: 中心点可以在画外，仍能画出放射", () => {
  const w = 100;
  const h = 100;
  const d = blank(w, h);
  const copy = new Uint8ClampedArray(d);
  const r = speedlines(d, w, h, { amount: 100, count: 50, cx: -0.2, cy: -0.2, inner: 0.1, width: 50 });
  assert.equal(r.touched, true);
  assert.ok(changedCount(d, copy) > 300);
});

test("速度线: 六套预设都合法，除「不画」外都真的改像素", () => {
  assert.equal(PRESETS.length, 6);
  for (const p of PRESETS) {
    const o = normalize(p);
    assert.equal(o.amount, p.amount, p.key);
    assert.ok(o.count >= MIN_COUNT && o.count <= MAX_COUNT, p.key);
    if (p.key === "off") {
      assert.equal(isIdentity(o), true);
      continue;
    }
    const d = blank(80, 80);
    const copy = new Uint8ClampedArray(d);
    assert.equal(speedlines(d, 80, 80, o).touched, true, p.key);
    assert.ok(changedCount(d, copy) > 100, `${p.key} 应改不少像素`);
  }
});

test("速度线: 预设给的是副本，未知键给 null", () => {
  const a = presetOf("blast");
  a.count = 1;
  assert.notEqual(presetOf("blast").count, 1);
  assert.equal(presetOf("nope"), null);
});

test("速度线: 预设有 key 与 label", () => {
  for (const p of PRESETS) {
    assert.equal(typeof p.key, "string");
    assert.ok(p.key.length > 0);
    assert.equal(typeof p.label, "string");
    assert.ok(p.label.length > 0);
  }
});

test("速度线: 1×1 与零尺寸不崩", () => {
  const one = new Uint8ClampedArray([10, 20, 30, 255]);
  assert.doesNotThrow(() => speedlines(one, 1, 1, { amount: 80, count: 20 }));
  assert.doesNotThrow(() => speedlines(new Uint8ClampedArray(0), 0, 0, { amount: 80 }));
});

test("速度线: 空缓冲返回不动", () => {
  const r = speedlines(new Uint8ClampedArray(0), 0, 0, { amount: 100 });
  assert.equal(r.touched, false);
});

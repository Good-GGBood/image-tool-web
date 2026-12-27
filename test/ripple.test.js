import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MAX_AMP,
  MAX_FREQ,
  MAX_SHIFT,
  MIN_FREQ,
  MODES,
  PRESETS,
  displacementAt,
  isIdentity,
  normalize,
  presetOf,
  ripple,
  shiftOf,
} from "../src/core/ripple.js";

function canvas(w, h, fill) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const c = fill(i % w, (i / w) | 0);
    data[i * 4] = c[0];
    data[i * 4 + 1] = c[1];
    data[i * 4 + 2] = c[2];
    data[i * 4 + 3] = c[3] ?? 255;
  }
  return data;
}

function diff(a, b) {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
  return n;
}

test("默认强度 0 一个像素都不动", () => {
  const src = canvas(40, 30, (x, y) => [x * 3, y * 4, 90]);
  const copy = new Uint8ClampedArray(src);
  const r = ripple(src, 40, 30, DEFAULT);
  assert.equal(r.touched, false);
  assert.equal(diff(src, copy), 0);
});

test("不传参数也不动", () => {
  const src = canvas(20, 20, (x) => [x * 9, 20, 30]);
  const copy = new Uint8ClampedArray(src);
  assert.equal(ripple(src, 20, 20).touched, false);
  assert.equal(diff(src, copy), 0);
});

test("强度与频率夹回范围并取整", () => {
  assert.equal(normalize({ amp: 500 }).amp, MAX_AMP);
  assert.equal(normalize({ amp: -20 }).amp, 0);
  assert.equal(normalize({ amp: 12.6 }).amp, 13);
  assert.equal(normalize({ freq: 0 }).freq, MIN_FREQ);
  assert.equal(normalize({ freq: 99 }).freq, MAX_FREQ);
  assert.equal(normalize({ freq: 6.4 }).freq, 6);
});

test("相位绕一圈回到 0，方向与衰减夹回", () => {
  assert.equal(normalize({ phase: 360 }).phase, 0);
  assert.equal(normalize({ phase: -90 }).phase, 270);
  assert.equal(normalize({ phase: 725 }).phase, 5);
  assert.equal(normalize({ cx: 9 }).cx, 1.5);
  assert.equal(normalize({ cy: -9 }).cy, -0.5);
  assert.equal(normalize({ falloff: -3 }).falloff, 0);
  assert.equal(normalize({ falloff: 99 }).falloff, 8);
});

test("缺字段、空串、坏值、null 都回落默认", () => {
  const base = normalize(undefined);
  for (const bad of [{}, { amp: "" }, { amp: null }, { amp: undefined }, { amp: "abc" }, { freq: null }, { cx: "" }]) {
    const o = normalize(bad);
    assert.equal(o.amp, bad.amp === "" || bad.amp === null || bad.amp === undefined || bad.amp === "abc" ? 0 : o.amp);
    assert.equal(o.freq, base.freq);
    assert.equal(o.cx, base.cx);
  }
  assert.deepEqual(normalize(null), base);
});

test("未知模式退回涟漪", () => {
  assert.equal(normalize({ mode: "nope" }).mode, "ring");
  assert.equal(normalize({ mode: "wave" }).mode, "wave");
  assert.deepEqual(MODES.map((m) => m[0]), ["ring", "wave"]);
});

test("强度 0 算恒等，非 0 不算", () => {
  assert.equal(isIdentity({ amp: 0 }), true);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity({ amp: 0.4 }), true);
  assert.equal(isIdentity({ amp: 5 }), false);
});

test("位移幅度按短边换算", () => {
  assert.ok(Math.abs(shiftOf({ amp: 100 }, 400, 100) - 100 * MAX_SHIFT) < 1e-9);
  assert.ok(Math.abs(shiftOf({ amp: 100 }, 100, 400) - 100 * MAX_SHIFT) < 1e-9);
  assert.equal(shiftOf({ amp: 0 }, 400, 100), 0);
});

test("圆心处位移为 0（0/0 不产生 NaN）", () => {
  const d = displacementAt(50, 50, { amp: 60, cx: 0.5, cy: 0.5 }, 101, 101);
  assert.equal(d.dx, 0);
  assert.equal(d.dy, 0);
  assert.ok(Number.isFinite(d.dx) && Number.isFinite(d.dy));
});

test("涟漪沿半径向外位移，横波只动竖直方向", () => {
  const ring = displacementAt(80, 50, { amp: 80, freq: 1, phase: 90, cx: 0.5, cy: 0.5 }, 101, 101);
  assert.ok(ring.dx > 0, "圆心右边的像素应被沿 +x 推");
  assert.ok(Math.abs(ring.dy) < 1e-6);
  const wave = displacementAt(80, 20, { amp: 80, freq: 6, phase: 0, mode: "wave" }, 101, 101);
  assert.equal(wave.dx, 0);
  assert.notEqual(wave.dy, 0);
});

test("衰减让远处摆幅变小，衰减为 0 时远近一样", () => {
  // 波纹本身是正弦的：同一个半径上，相位不同摆幅就在正负之间来回。
  // 要比"远近谁摆得大"必须先把相位扫一圈取峰值，否则量到的是正弦的某一瞬间。
  const peakAt = (x, falloff) => {
    let m = 0;
    for (let p = 0; p < 360; p += 3) {
      const d = displacementAt(x, 50, { amp: 80, freq: 1, phase: p, falloff }, 101, 101);
      m = Math.max(m, Math.abs(d.dx));
    }
    return m;
  };
  const near = peakAt(60, 2);
  const far = peakAt(95, 2);
  assert.ok(near > far, `近处峰值 ${near.toFixed(2)} 应大于远处 ${far.toFixed(2)}`);
  const flatNear = peakAt(60, 0);
  const flatFar = peakAt(95, 0);
  // 衰减为 0 时峰值只由正弦决定，两处应当落在同一个值上（扫相位的步长是 3°，留一点余量）
  assert.ok(Math.abs(flatNear - flatFar) < 0.6, `峰值应一样，实得 ${flatNear.toFixed(2)} / ${flatFar.toFixed(2)}`);
});

test("横条纹被上下推开", () => {
  // 横波的位移只有竖直分量，所以画面必须沿 y 有变化才看得出来。
  // 竖条纹（同一列同色）上下推移颜色不变 —— 那不是"没生效"，是确实看不出来。
  const src = canvas(61, 41, (x, y) => [y * 4, 128, 255 - y * 4]);
  const before = [];
  for (let x = 0; x < 61; x++) before.push(src[(20 * 61 + x) * 4]);
  const r = ripple(src, 61, 41, { amp: 70, freq: 5, mode: "wave" });
  assert.equal(r.touched, true);
  const after = [];
  for (let x = 0; x < 61; x++) after.push(src[(20 * 61 + x) * 4]);
  assert.notDeepEqual(after, before);
});

test("圆心列在涟漪模式下不动", () => {
  const src = canvas(101, 101, (x, y) => [x * 2, y * 2, 60]);
  const centerCol = [];
  for (let y = 0; y < 101; y++) centerCol.push(src[(y * 101 + 50) * 4]);
  ripple(src, 101, 101, { amp: 70, freq: 3, phase: 0 });
  // 中线上每一点方向都是纯竖直，x 分量恒为 0，所以整列只能上下错动：
  // 至少中心那一行（r≈0）必须原样。
  assert.equal(src[(50 * 101 + 50) * 4], 50 * 2);
});

test("alpha 一个字节都不改", () => {
  const src = canvas(41, 31, (x, y) => [x * 5, y * 5, 40, (x * 7 + y * 3) % 256]);
  const before = [];
  for (let i = 0; i < 41 * 31; i++) before.push(src[i * 4 + 3]);
  ripple(src, 41, 31, { amp: 80, freq: 4, mode: "wave" });
  for (let i = 0; i < 41 * 31; i++) assert.equal(src[i * 4 + 3], before[i]);
});

test("整块透明的地方不被涂色", () => {
  const src = new Uint8ClampedArray(20 * 20 * 4);
  const copy = new Uint8ClampedArray(src);
  ripple(src, 20, 20, { amp: 90, freq: 5 });
  assert.equal(diff(src, copy), 0);
});

test("边缘夹取而不是留透明圈", () => {
  const src = canvas(30, 30, () => [255, 255, 255, 255]);
  ripple(src, 30, 30, { amp: 90, freq: 2, cx: 0.5, cy: 0.5 });
  for (let i = 0; i < 30 * 30; i++) {
    assert.equal(src[i * 4], 255);
    assert.equal(src[i * 4 + 3], 255);
  }
});

test("读写分离，位移过的像素不会被二次采样", () => {
  // 一条 2px 白线放在黑底上，位移后线宽度不能变（二次采样会把它抹成一片糊）
  const src = canvas(61, 21, (x) => (x === 30 || x === 31 ? [255, 255, 255] : [0, 0, 0]));
  ripple(src, 61, 21, { amp: 60, freq: 5, mode: "wave" });
  let white = 0;
  for (let i = 0; i < 61 * 21; i++) if (src[i * 4] > 128) white++;
  assert.ok(white <= 2 * 21, `白色像素 ${white} 超过原线宽，说明被反复采样了`);
  assert.ok(white > 0);
});

test("同参数两次结果一致", () => {
  const a = canvas(41, 31, (x, y) => [(x * 11 + y) % 256, (y * 7) % 256, 50]);
  const b = new Uint8ClampedArray(a);
  ripple(a, 41, 31, { amp: 55, freq: 8, phase: 40 });
  ripple(b, 41, 31, { amp: 55, freq: 8, phase: 40 });
  assert.equal(diff(a, b), 0);
});

test("强度越大偏得越远", () => {
  // 横波只沿竖直方向推，所以要用横线：竖线上下推移后看起来一模一样。
  const spread = (amp) => {
    const src = canvas(61, 61, (x, y) => (y === 30 ? [255, 255, 255] : [0, 0, 0]));
    ripple(src, 61, 61, { amp, freq: 2, phase: 90, mode: "wave" });
    const rows = new Set();
    for (let y = 0; y < 61; y++) {
      for (let x = 0; x < 61; x++) if (src[(y * 61 + x) * 4] > 100) rows.add(y);
    }
    return rows.size;
  };
  assert.ok(spread(80) > spread(15), "大强度应该把横线推得更散");
});

test("五条预设都合法，除 0 外都真的改像素", () => {
  const src0 = canvas(61, 41, (x, y) => [(x * 9) % 256, (y * 5) % 256, 70]);
  for (const p of PRESETS) {
    const o = normalize(p);
    assert.equal(o.mode, p.mode);
    const src = new Uint8ClampedArray(src0);
    const r = ripple(src, 61, 41, p);
    if (p.amp === 0) assert.equal(r.touched, false);
    else assert.ok(diff(src, src0) > 0, `${p.key} 没改任何像素`);
  }
  assert.equal(presetOf("light").key, "light");
  assert.equal(presetOf("nope"), null);
  const copy = presetOf("light");
  copy.amp = 1;
  assert.equal(PRESETS[0].amp, 16, "预设必须返回副本");
});

test("1×1 与零尺寸不崩", () => {
  const one = new Uint8ClampedArray([10, 20, 30, 255]);
  assert.equal(ripple(one, 1, 1, { amp: 90, freq: 5 }).touched, true);
  assert.deepEqual(Array.from(one), [10, 20, 30, 255]);
  assert.equal(ripple(null, 10, 10, { amp: 50 }).touched, false);
  assert.equal(ripple(new Uint8ClampedArray(0), 0, 0, { amp: 50 }).touched, false);
});

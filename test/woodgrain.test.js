import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  KINDS,
  MAX_PORE,
  MAX_RELIEF,
  MAX_RING,
  MAX_WARP,
  MIN_PORE,
  MIN_RELIEF,
  MIN_RING,
  MIN_WARP,
  PRESETS,
  centerOf,
  isIdentity,
  normalize,
  periodOf,
  presetOf,
  profileOf,
  woodgrain,
} from "../src/core/woodgrain.js";

function makeImage(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const c = fn(x, y);
      d[i] = c[0];
      d[i + 1] = c[1];
      d[i + 2] = c[2];
      d[i + 3] = c.length > 3 ? c[3] : 255;
    }
  }
  return d;
}

function px(d, w, x, y) {
  const i = (y * w + x) * 4;
  return [d[i], d[i + 1], d[i + 2], d[i + 3]];
}

function meanChannel(d, ch) {
  let sum = 0;
  const n = d.length / 4;
  for (let i = ch; i < d.length; i += 4) sum += d[i];
  return sum / n;
}

function lumaRange(d) {
  let lo = 255;
  let hi = 0;
  for (let i = 0; i < d.length; i += 4) {
    const v = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return { lo, hi };
}

function distinctColors(d) {
  const set = new Set();
  for (let i = 0; i < d.length; i += 4) {
    set.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
  }
  return set.size;
}

/** 一张中灰的底：木纹不吃画面结构，所以单纯的灰底也该长出年轮。 */
function grey(w = 240, h = 180) {
  return makeImage(w, h, () => [128, 128, 128]);
}

/** 逐行数「横跨多少条晚材线」，用来看圈数：比这一行的均值暗就算晚材。 */
function lateBands(d, w, h) {
  const row = Math.floor(h / 2);
  const vals = [];
  for (let x = 0; x < w; x += 1) {
    const i = (row * w + x) * 4;
    vals.push(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
  }
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  let bands = 0;
  let inside = false;
  for (const v of vals) {
    const dark = v < mean - 6;
    if (dark && !inside) bands += 1;
    inside = dark;
  }
  return bands;
}

test("四档木种与预设都是自洽的", () => {
  assert.equal(KINDS.length, 4);
  assert.deepEqual(
    KINDS.map((k) => k[0]),
    ["oak", "pine", "walnut", "ebony"],
  );
  for (const [, label] of KINDS) assert.ok(label.length > 1);
  assert.equal(PRESETS.length, 4);
  for (const p of PRESETS) {
    assert.ok(typeof p.key === "string" && p.key.length > 0);
    assert.ok(p.amount > 0 && p.amount <= 100);
    assert.ok(KINDS.some(([k]) => k === p.kind));
  }
});

test("默认参数就是不动", () => {
  assert.equal(DEFAULT.amount, 0);
  assert.ok(isIdentity(DEFAULT));
  const img = grey();
  const before = new Uint8ClampedArray(img);
  const r = woodgrain(img, 240, 180, {});
  assert.equal(r.touched, 0);
  assert.deepEqual(Array.from(img), Array.from(before));
});

test("只有强度是开关，别的拉满也不动", () => {
  assert.ok(isIdentity({ amount: 0, ring: MAX_RING, warp: MAX_WARP, pore: MAX_PORE, relief: MAX_RELIEF }));
  assert.ok(isIdentity(null));
  assert.ok(isIdentity({ amount: 0.2 }));
  assert.ok(!isIdentity({ amount: 1 }));
  assert.ok(!isIdentity({ amount: 60 }));

  const img = grey();
  const before = new Uint8ClampedArray(img);
  woodgrain(img, 240, 180, { amount: 0, ring: 100, warp: 100, pore: 100, relief: 100, seed: 3 });
  assert.deepEqual(Array.from(img), Array.from(before));
});

test("参数夹到合法范围，空值和坏值回默认", () => {
  const a = normalize({ amount: 999, ring: -5, warp: 999, pore: -1, relief: 999, seed: 5 });
  assert.equal(a.amount, 100);
  assert.equal(a.ring, MIN_RING);
  assert.equal(a.warp, MAX_WARP);
  assert.equal(a.pore, MIN_PORE);
  assert.equal(a.relief, MAX_RELIEF);
  assert.deepEqual(normalize({}), { ...DEFAULT });

  const b = normalize({ amount: null, ring: "", warp: undefined, pore: "abc", relief: null });
  assert.deepEqual(b, { ...DEFAULT });

  for (const k of ["oak", "pine", "walnut", "ebony"]) {
    assert.equal(normalize({ kind: k }).kind, k);
  }
  assert.equal(normalize({ kind: "nope" }).kind, "oak");
});

test("纹理号绕回不越界", () => {
  assert.equal(normalize({ seed: -7 }).seed, 99993);
  assert.equal(normalize({ seed: 999 }).seed, 999);
  assert.equal(normalize({ seed: 100000 }).seed, 0);
  assert.equal(normalize({ seed: 0 }).seed, 0);
});

test("年轮密度越大，一圈越窄、圈数越多", () => {
  const periods = [0, 25, 50, 100].map((ring) => periodOf(ring, 400, 300));
  for (let i = 1; i < periods.length; i += 1) {
    assert.ok(periods[i] < periods[i - 1], `period ${JSON.stringify(periods)}`);
  }
  assert.ok(periods[3] >= 2);
  // 同样比例放大一倍，圈宽也该翻倍
  const r = periodOf(50, 800, 600) / periodOf(50, 400, 300);
  assert.ok(Math.abs(r - 2) < 1e-9, `ratio ${r}`);

  const bands = [0, 50, 100].map((ring) => {
    const img = grey(300, 220);
    woodgrain(img, 300, 220, { ...DEFAULT, amount: 100, ring, pore: 0, relief: 0 });
    return lateBands(img, 300, 220);
  });
  assert.ok(bands[2] > bands[0], `bands ${JSON.stringify(bands)}`);
});

test("环心落在画面外，画面里看到的是一段段弧", () => {
  const c = centerOf(11, 400, 300);
  assert.ok(c.y < 0, `cy ${c.y}`);
  assert.ok(c.x > 0 && c.x < 400, `cx ${c.x}`);
  const c2 = centerOf(12, 400, 300);
  assert.notDeepEqual(c, c2);
});

test("早材宽、晚材窄：一圈里晚材只占末尾一小段", () => {
  let lateShare = 0;
  const steps = 400;
  for (let i = 0; i < steps; i += 1) {
    if (profileOf(i / steps) > 0.5) lateShare += 1;
  }
  lateShare /= steps;
  assert.ok(lateShare > 0.08 && lateShare < 0.3, `late share ${lateShare}`);
  // 相位首尾都在早材，圈与圈之间没有断开
  assert.ok(profileOf(0) < 0.05);
  assert.ok(profileOf(0.999) < 0.2);
  // 晚材最深的地方在末尾，且确实够深
  assert.ok(profileOf(0.9) > 0.8, `peak ${profileOf(0.9)}`);
  // 环外、负相位都夹住不炸
  assert.equal(profileOf(-1), profileOf(0));
  assert.equal(profileOf(2), profileOf(1));
});

test("灰底上也能长出年轮：纹理由相位算，不靠画面边缘", () => {
  const img = grey();
  const r = woodgrain(img, 240, 180, { ...DEFAULT, amount: 100, pore: 0, relief: 0 });
  assert.ok(r.touched > 240 * 180 * 0.95, `touched ${r.touched}`);
  assert.ok(distinctColors(img) > 40, `distinct ${distinctColors(img)}`);
  const { lo, hi } = lumaRange(img);
  assert.ok(hi - lo > 40, `range ${hi - lo}`);
});

test("同样的参数跑两遍结果一致", () => {
  const a = grey();
  const b = grey();
  woodgrain(a, 240, 180, { ...DEFAULT, amount: 80 });
  woodgrain(b, 240, 180, { ...DEFAULT, amount: 80 });
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("换纹理号木纹形状就变", () => {
  const a = grey();
  const b = grey();
  woodgrain(a, 240, 180, { ...DEFAULT, amount: 100, seed: 7 });
  woodgrain(b, 240, 180, { ...DEFAULT, amount: 100, seed: 8 });
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) diff += 1;
  assert.ok(diff / a.length > 0.1, `diff share ${diff / a.length}`);
});

test("强度是混合：半强度的木头比满强度更接近原图", () => {
  const src = grey();
  const dist = (amount) => {
    const img = new Uint8ClampedArray(src);
    woodgrain(img, 240, 180, { ...DEFAULT, amount });
    let sum = 0;
    for (let i = 0; i < img.length; i += 1) sum += Math.abs(img[i] - src[i]);
    return sum;
  };
  const d25 = dist(25);
  const d50 = dist(50);
  const d100 = dist(100);
  assert.ok(d25 < d50 && d50 < d100, `dist ${d25} ${d50} ${d100}`);
});

test("四档木色各走各的方向", () => {
  const base = grey(200, 150);
  const out = {};
  for (const [key] of KINDS) {
    const img = new Uint8ClampedArray(base);
    woodgrain(img, 200, 150, { ...DEFAULT, amount: 100, kind: key });
    out[key] = {
      r: meanChannel(img, 0),
      g: meanChannel(img, 1),
      b: meanChannel(img, 2),
    };
  }
  // 橡木是暖黄：红高于蓝
  assert.ok(out.oak.r - out.oak.b > 12, `oak ${JSON.stringify(out.oak)}`);
  // 松木最浅：平均亮度最高
  const luma = (m) => 0.299 * m.r + 0.587 * m.g + 0.114 * m.b;
  assert.ok(luma(out.pine) > luma(out.oak), `pine ${luma(out.pine)} oak ${luma(out.oak)}`);
  assert.ok(luma(out.oak) > luma(out.walnut), `oak ${luma(out.oak)} walnut ${luma(out.walnut)}`);
  assert.ok(luma(out.walnut) > luma(out.ebony), `walnut ${luma(out.walnut)} ebony ${luma(out.ebony)}`);
  assert.ok(luma(out.ebony) < 70, `ebony ${luma(out.ebony)}`);
});

test("原图的明暗还在：亮处烙得浅、暗处烙得深", () => {
  const img = makeImage(240, 180, (x) => (x < 120 ? [30, 30, 30] : [220, 220, 220]));
  woodgrain(img, 240, 180, { ...DEFAULT, amount: 100 });
  const darkLeft = meanChannel(img.subarray(0, 120 * 4), 0);
  void darkLeft;
  let left = 0;
  let right = 0;
  for (let y = 0; y < 180; y += 1) {
    for (let x = 0; x < 240; x += 1) {
      const i = (y * 240 + x) * 4;
      if (x < 110) left += img[i];
      else if (x > 130) right += img[i];
    }
  }
  // 左右各自有明暗，但右边（原图亮）整体仍比左边（原图暗）亮 —— 木纹是压上去的一层，
  // 不是把画面替换成一块木头。
  assert.ok(right / (130 * 180) > left / (110 * 180) + 10);
});

test("棕眼越重越暗，是沟不是斑", () => {
  const los = [0, 50, 100].map((pore) => {
    const img = grey(200, 150);
    woodgrain(img, 200, 150, { ...DEFAULT, amount: 100, pore });
    return meanChannel(img, 0);
  });
  assert.ok(los[1] < los[0], `pore ${JSON.stringify(los)}`);
  assert.ok(los[2] < los[1], `pore ${JSON.stringify(los)}`);
});

test("木面起伏越强，明暗跨度越大", () => {
  const spans = [0, 50, 100].map((relief) => {
    const img = grey(200, 150);
    woodgrain(img, 200, 150, { ...DEFAULT, amount: 100, pore: 0, relief });
    const { lo, hi } = lumaRange(img);
    return hi - lo;
  });
  for (let i = 1; i < spans.length; i += 1) {
    assert.ok(spans[i] > spans[i - 1], `span ${JSON.stringify(spans)}`);
  }
  // 关掉起伏也还有色阶（年轮自己就有明暗）
  assert.ok(spans[0] > 20, `span0 ${spans[0]}`);
});

test("年轮是同心环：环心左右对称的地方颜色一致；弯曲之后才散开", () => {
  const w = 240;
  const h = 180;
  const c = centerOf(DEFAULT.seed, w, h);
  const y = 100;

  // 以环心为轴量整行的镜像差：同心环时左右是同一圈，差得很少
  const mirrorDiff = (d) => {
    let sum = 0;
    let n = 0;
    for (let dx = 2; dx < Math.min(c.x - 2, w - c.x - 3); dx += 1) {
      const left = px(d, w, Math.round(c.x - dx), y);
      const right = px(d, w, Math.round(c.x + dx), y);
      sum += Math.abs(left[0] - right[0]) + Math.abs(left[1] - right[1]) + Math.abs(left[2] - right[2]);
      n += 1;
    }
    return sum / n;
  };

  const straight = grey(w, h);
  woodgrain(straight, w, h, { ...DEFAULT, amount: 100, warp: 0, pore: 0, relief: 0 });
  const wavy = grey(w, h);
  woodgrain(wavy, w, h, { ...DEFAULT, amount: 100, warp: 100, pore: 0, relief: 0 });

  const s = mirrorDiff(straight);
  const v = mirrorDiff(wavy);
  // 直纹时左右是同一圈，只剩明暗坡度带来的一点不对称；扰动之后环被推歪，镜像差翻几倍
  assert.ok(s < 6, `直纹镜像差 ${s}`);
  assert.ok(v > s + 8, `弯曲之后 ${v} vs 直纹 ${s}`);
});

test("透明像素保持原样，alpha 一律不改", () => {
  const img = makeImage(200, 150, (x) => (x < 40 ? [0, 0, 0, 0] : [140, 140, 140]));
  const before = new Uint8ClampedArray(img);
  woodgrain(img, 200, 150, { ...DEFAULT, amount: 100 });
  let bad = 0;
  for (let x = 0; x < 40; x += 1) {
    for (let y = 0; y < 150; y += 1) {
      if (px(img, 200, x, y).join() !== px(before, 200, x, y).join()) bad += 1;
    }
  }
  assert.equal(bad, 0);
  for (let i = 3; i < img.length; i += 4) assert.equal(img[i], before[i]);
  let touched = 0;
  for (let x = 60; x < 200; x += 1) {
    for (let y = 0; y < 150; y += 1) {
      const p = px(img, 200, x, y);
      if (p[0] !== 140 || p[1] !== 140) touched += 1;
    }
  }
  assert.ok(touched > 100, `touched ${touched}`);
});

test("坏输入不炸", () => {
  assert.equal(woodgrain(null, 4, 4, {}).touched, 0);
  assert.equal(woodgrain(new Uint8ClampedArray(4), 4, 4, {}).touched, 0);
  assert.equal(woodgrain(new Uint8ClampedArray(64), 0, 0, {}).touched, 0);
  assert.equal(woodgrain(new Uint8ClampedArray(64), 4, 4).touched, 0);
  assert.equal(woodgrain(new Uint8ClampedArray(64), 4, 4, null).touched, 0);
});

test("极小尺寸也不出 NaN", () => {
  for (const [w, h] of [
    [1, 1],
    [2, 3],
    [17, 1],
    [1, 17],
    [33, 33],
  ]) {
    const img = makeImage(w, h, (x, y) => [100 + x, 100 + y, 120]);
    const r = woodgrain(img, w, h, { ...DEFAULT, amount: 100 });
    assert.ok(r.touched >= 0 && r.touched <= w * h, `${w}×${h} touched ${r.touched}`);
    for (let i = 0; i < img.length; i += 1) {
      assert.ok(Number.isFinite(img[i]), `${w}×${h} NaN at ${i}`);
      assert.ok(img[i] >= 0 && img[i] <= 255);
    }
  }
});

test("返回值带上圈宽与木种", () => {
  const img = grey();
  const r = woodgrain(img, 240, 180, { ...DEFAULT, amount: 60, kind: "walnut" });
  assert.equal(r.kind, "walnut");
  assert.ok(Math.abs(r.period - periodOf(42, 240, 180)) < 1e-9);
  assert.ok(Object.keys(r).includes("touched"));
});

test("预设给出可用参数，未知 key 回空对象", () => {
  const p = presetOf("walnut");
  assert.equal(p.kind, "walnut");
  assert.equal(p.amount, 85);
  assert.deepEqual(presetOf("nope"), {});
  for (const item of PRESETS) {
    const got = presetOf(item.key);
    assert.equal(got.amount, item.amount);
    assert.ok(!("label" in got) && !("key" in got));
  }
});

test("1600×1200 跑得完", () => {
  const w = 1600;
  const h = 1200;
  const img = makeImage(w, h, (x, y) => [90 + (x / w) * 90, 92 + (y / h) * 70, 98]);
  const t0 = Date.now();
  const r = woodgrain(img, w, h, { ...DEFAULT, amount: 100, pore: 60 });
  const ms = Date.now() - t0;
  assert.ok(r.touched > 0);
  assert.ok(ms < 2000, `${ms}ms`);
});

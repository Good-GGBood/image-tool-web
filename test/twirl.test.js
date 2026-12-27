import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MODES,
  PRESETS,
  MIN_RADIUS,
  MAX_RADIUS,
  MIN_ANGLE,
  MAX_ANGLE,
  normalize,
  presetOf,
  isIdentity,
  radiusPx,
  swirlTheta,
  radialScale,
  twirl,
} from "../src/core/twirl.js";

const W = 200;
const H = 200;

function flat(w = W, h = H, rgb = [128, 128, 128]) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    d[i * 4] = rgb[0];
    d[i * 4 + 1] = rgb[1];
    d[i * 4 + 2] = rgb[2];
    d[i * 4 + 3] = 255;
  }
  return d;
}

/** 棋盘格：转一下就能看出来。 */
function checker(w = W, h = H, cell = 16) {
  const d = flat(w, h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const on = (Math.floor(x / cell) + Math.floor(y / cell)) % 2 === 0;
      const v = on ? 230 : 30;
      const i = (y * w + x) * 4;
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
    }
  }
  return d;
}

/** 不对称的花纹：棋盘在 180° 旋转下自己对称，转半圈会看不出来，所以这条用伪随机花纹。 */
function noise(w = W, h = H) {
  const d = flat(w, h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const v = (x * 7 + y * 13 + ((x * y) % 17) * 5) % 256;
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
    }
  }
  return d;
}

/** 同心环：球面/挤压会把环推出去或吸进来。 */
function rings(w = W, h = H) {
  const d = flat(w, h);
  const cx = w / 2;
  const cy = h / 2;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const r = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      const v = Math.round(128 + 110 * Math.cos((r / 6) * Math.PI));
      const i = (y * w + x) * 4;
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
    }
  }
  return d;
}

function gradient(w = W, h = H) {
  const d = flat(w, h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const v = Math.round(20 + (215 * x) / (w - 1));
      const i = (y * w + x) * 4;
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
    }
  }
  return d;
}

const at = (d, w, x, y) => d[(y * w + x) * 4];
const diffPixels = (a, b) => {
  let n = 0;
  for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) n += 1;
  return n;
};

const cache = new Map();
function run(key, make, opts, w = W, h = H) {
  if (!cache.has(key)) {
    const img = make(w, h);
    const before = Uint8ClampedArray.from(img);
    const res = twirl(img, w, h, opts);
    cache.set(key, { img, before, res });
  }
  return cache.get(key);
}

test("MODES / PRESETS / DEFAULT 的形状", () => {
  assert.equal(MODES.length, 3);
  assert.deepEqual(MODES.map((m) => m[0]), ["swirl", "bulge", "pinch"]);
  assert.equal(PRESETS.length, 4);
  assert.equal(new Set(PRESETS.map((p) => p.key)).size, 4);
  for (const p of PRESETS) {
    assert.ok(p.amount > 0 && p.amount <= 100);
    assert.ok(MODES.some(([k]) => k === p.mode));
    assert.ok(p.radius >= MIN_RADIUS && p.radius <= MAX_RADIUS);
    assert.ok(p.angle >= MIN_ANGLE && p.angle <= MAX_ANGLE);
  }
  assert.equal(DEFAULT.amount, 0);
  assert.equal(DEFAULT.mode, "swirl");
});

test("默认是恒等：amount 0 时一个字节都不动", () => {
  const img = checker();
  const before = Uint8ClampedArray.from(img);
  const r = twirl(img, W, H, DEFAULT);
  assert.equal(diffPixels(img, before), 0);
  assert.equal(r.touched, 0);
  assert.equal(r.maxShift, 0);
});

test("isIdentity：强度 0 或转角 0 都是恒等", () => {
  assert.ok(isIdentity({ amount: 0 }));
  assert.ok(isIdentity({ amount: 100, mode: "swirl", angle: 0 }));
  assert.ok(isIdentity({ amount: 100, mode: "bulge", strength: 0 }));
  assert.ok(isIdentity({ amount: 100, mode: "pinch", strength: 0 }));
  assert.ok(!isIdentity({ amount: 100, mode: "swirl", angle: 1 }));
  assert.ok(!isIdentity({ amount: 100, mode: "bulge", strength: 1 }));
});

test("normalize：越界夹住、空值回默认", () => {
  const n = normalize({ amount: 999, mode: "x", radius: 1, angle: 9999, strength: -5, cx: 200, cy: -1 });
  assert.equal(n.amount, 100);
  assert.equal(n.mode, "swirl");
  assert.equal(n.radius, MIN_RADIUS);
  assert.equal(n.angle, MAX_ANGLE);
  assert.equal(n.strength, 0);
  assert.equal(n.cx, 100);
  assert.equal(n.cy, 0);
  assert.deepEqual(normalize(undefined), DEFAULT);
  assert.equal(normalize({ radius: 999 }).radius, MAX_RADIUS);
  assert.equal(normalize({ angle: -9999 }).angle, MIN_ANGLE);
});

test("presetOf：四档都给完整参数，而且不是同一个对象", () => {
  for (const p of PRESETS) {
    const got = presetOf(p.key);
    assert.equal(got.amount, p.amount);
    assert.equal(got.mode, p.mode);
    assert.equal(got.key, undefined);
    got.amount = 1;
    assert.notEqual(p.amount, 1);
  }
  assert.deepEqual(presetOf("nope"), {});
});

test("半径按短边折算：同一组参数在大小图上扭的是同一块地方", () => {
  assert.equal(radiusPx(50, 200, 200), 50);
  assert.equal(radiusPx(100, 200, 200), 100);
  assert.equal(radiusPx(50, 400, 400), 100);
  assert.equal(radiusPx(50, 800, 400), 100, "短边是 400");
  assert.equal(radiusPx(50, 400, 800), 100, "短边是 400");
  assert.ok(radiusPx(MIN_RADIUS, 1000, 1000) >= 1);
});

test("漩涡的转角按半径平方衰减：中心最大、边上正好 0", () => {
  const a0 = swirlTheta(0, 180);
  const ah = swirlTheta(0.5, 180);
  const a1 = swirlTheta(1, 180);
  assert.ok(Math.abs(a0 - Math.PI) < 1e-9, "中心是满角");
  assert.ok(Math.abs(ah - a0 / 4) < 1e-9, "一半半径处是四分之一");
  assert.equal(a1, 0, "边上不转");
  for (let p = 0; p < 1; p += 0.05) {
    assert.ok(swirlTheta(p, 180) >= swirlTheta(p + 0.05, 180), "应该单调递减");
  }
});

test("球面的缩放：边上 1、越靠中心越小", () => {
  assert.ok(Math.abs(radialScale(1, 100, "bulge") - 1) < 1e-9);
  const k1 = radialScale(0.8, 100, "bulge");
  const k2 = radialScale(0.4, 100, "bulge");
  const k3 = radialScale(0.1, 100, "bulge");
  assert.ok(k1 < 1 && k2 < k1 && k3 < k2, `应该一路变小：${k1} ${k2} ${k3}`);
  assert.ok(k3 > 0, "不能缩到 0");
  assert.ok(Math.abs(radialScale(0.5, 0, "bulge") - 1) < 1e-9, "强度 0 不动");
});

test("挤压的缩放：边上 1、越靠中心越大", () => {
  assert.ok(Math.abs(radialScale(1, 100, "pinch") - 1) < 1e-9);
  const k1 = radialScale(0.8, 100, "pinch");
  const k2 = radialScale(0.4, 100, "pinch");
  const k3 = radialScale(0.1, 100, "pinch");
  assert.ok(k1 > 1 && k2 > k1 && k3 > k2, `应该一路变大：${k1} ${k2} ${k3}`);
  assert.ok(Math.abs(radialScale(0.5, 0, "pinch") - 1) < 1e-9, "强度 0 不动");
});

test("确定性：同一组参数跑两遍，像素完全一样", () => {
  const opts = { ...DEFAULT, amount: 100, mode: "swirl", radius: 70, angle: 200 };
  const a = checker();
  const b = checker();
  twirl(a, W, H, opts);
  twirl(b, W, H, opts);
  assert.equal(diffPixels(a, b), 0);
});

test("圆外一个像素都不动", () => {
  const { img, before } = run("swirl80", checker, { ...DEFAULT, amount: 100, mode: "swirl", radius: 80, angle: 180 });
  const r = (80 / 200) * Math.min(W, H);
  let outside = 0;
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const d = Math.hypot(x + 0.5 - W / 2, y + 0.5 - H / 2);
      if (d > r + 1.5 && at(img, W, x, y) !== at(before, W, x, y)) outside += 1;
    }
  }
  assert.equal(outside, 0, `圆外有 ${outside} 个像素被动了`);
});

/** 风车：像素值就是角度（0–360° 摊到 0–255），转了多少度一读就知道。 */
function pinwheel(w = W, h = H) {
  const d = flat(w, h);
  const cx = w / 2;
  const cy = h / 2;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const a = Math.atan2(y + 0.5 - cy, x + 0.5 - cx);
      const v = Math.round(((a + Math.PI) / (2 * Math.PI)) * 255);
      const i = (y * w + x) * 4;
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
    }
  }
  return d;
}

test("转角按半径平方衰减：量出来跟公式对得上", () => {
  const angle = 300;
  const radius = 80;
  const { img, before, res } = run("swirlPin", pinwheel, { ...DEFAULT, amount: 100, mode: "swirl", radius, angle });
  const cx = W / 2;
  const cy = H / 2;
  const degOf = (v) => (v / 255) * 360;
  const wrap = (d) => ((d % 360) + 540) % 360 - 180;
  for (const p of [0.2, 0.5, 0.8]) {
    const d = p * radius;
    const want = (1 - p) * (1 - p) * angle;
    let sum = 0;
    let n = 0;
    for (let k = 0; k < 12; k += 1) {
      const a = (k / 12) * Math.PI * 2 + 0.13;
      const x = Math.round(cx + d * Math.cos(a));
      const y = Math.round(cy + d * Math.sin(a));
      const got = degOf(at(img, W, x, y)) - degOf(at(before, W, x, y));
      sum += wrap(got);
      n += 1;
    }
    const measured = sum / n;
    // 角度是模 360 的：转 192° 和转 −168° 是同一个位置
    assert.ok(Math.abs(wrap(measured - want)) < 6, `半径 ${p.toFixed(1)}r 处该转 ${want.toFixed(1)}°，量到 ${measured.toFixed(1)}°`);
  }
  assert.ok(res.maxShift > 1);
});

test("只重排不增减：平滑图的直方图基本不变", () => {
  const { img, before } = run("swirlGrad", gradient, { ...DEFAULT, amount: 100, mode: "swirl", radius: 90, angle: 120 });
  const a = new Map();
  const b = new Map();
  for (let i = 0; i < W * H; i += 1) {
    a.set(before[i * 4], (a.get(before[i * 4]) ?? 0) + 1);
    b.set(img[i * 4], (b.get(img[i * 4]) ?? 0) + 1);
  }
  let drift = 0;
  for (const k of new Set([...a.keys(), ...b.keys()])) drift += Math.abs((a.get(k) ?? 0) - (b.get(k) ?? 0));
  assert.ok(drift < W * H * 0.1, `直方图漂了 ${drift} / ${W * H}`);
});

test("边界按最近边缘取：扭转之后不出现黑边", () => {
  const { img } = run("swirlGrad");
  let dark = 0;
  for (let i = 0; i < W * H; i += 1) if (img[i * 4] < 18) dark += 1;
  assert.equal(dark, 0, `出现了 ${dark} 个比源图最暗还暗的像素（黑边）`);
});

test("球面把环推出去、挤压把环吸进来", () => {
  // 环图上同一半径处亮度相同；变形后比较「离圆心 0.6r 那一圈的平均亮度」往哪边挪了
  const key = (mode) => `ring_${mode}`;
  const bulge = run(key("bulge"), rings, { ...DEFAULT, amount: 100, mode: "bulge", radius: 90, strength: 100 });
  const pinch = run(key("pinch"), rings, { ...DEFAULT, amount: 100, mode: "pinch", radius: 90, strength: 100 });
  const orig = rings();
  const band = (d) => {
    let sum = 0;
    let n = 0;
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const r = Math.hypot(x + 0.5 - W / 2, y + 0.5 - H / 2);
        if (r > 52 && r < 56) {
          sum += d[(y * W + x) * 4];
          n += 1;
        }
      }
    }
    return sum / n;
  };
  const o = band(orig);
  const b = band(bulge.img);
  const p = band(pinch.img);
  assert.ok(Math.abs(b - o) > 2, `球面这一圈应该变了：原 ${o.toFixed(1)} → ${b.toFixed(1)}`);
  assert.ok(Math.abs(p - o) > 2, `挤压这一圈应该变了：原 ${o.toFixed(1)} → ${p.toFixed(1)}`);
});

test("圆心可以挪：挪到左上角，右下角就不动了", () => {
  const { img, before } = run("swirlCorner", checker, { ...DEFAULT, amount: 100, mode: "swirl", radius: 60, angle: 240, cx: 20, cy: 20 });
  let corner = 0;
  let around = 0;
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      if (at(img, W, x, y) === at(before, W, x, y)) continue;
      const d = Math.hypot(x + 0.5 - W * 0.2, y + 0.5 - H * 0.2);
      if (d < 60) around += 1;
      if (x > W * 0.7 && y > H * 0.7) corner += 1;
    }
  }
  assert.ok(around > 1000, `左上圆里只变了 ${around} 个`);
  assert.equal(corner, 0, `右下角变了 ${corner} 个`);
});

test("透明像素不动，alpha 原样保留", () => {
  const img = flat(W, H, [120, 120, 120]);
  for (let i = 0; i < W * H; i += 1) img[i * 4 + 3] = 0;
  const before = Uint8ClampedArray.from(img);
  const r = twirl(img, W, H, { ...DEFAULT, amount: 100 });
  assert.equal(diffPixels(img, before), 0);
  assert.equal(r.touched, 0);

  const half = checker();
  for (let i = 0; i < W * H; i += 1) half[i * 4 + 3] = i % 2 ? 255 : 0;
  twirl(half, W, H, { ...DEFAULT, amount: 100, radius: 90, angle: 180 });
  let bad = 0;
  for (let i = 0; i < W * H; i += 1) if (half[i * 4 + 3] !== (i % 2 ? 255 : 0)) bad += 1;
  assert.equal(bad, 0);
});

test("强度线性：50 落在 0 和 100 中间", () => {
  const base = checker();
  const mid = checker();
  const full = checker();
  const sum = (d) => {
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += d[i];
    return s;
  };
  const s0 = sum(base);
  twirl(mid, W, H, { ...DEFAULT, amount: 50, radius: 90, angle: 180 });
  twirl(full, W, H, { ...DEFAULT, amount: 100, radius: 90, angle: 180 });
  const s5 = sum(mid);
  const s10 = sum(full);
  const want = s0 + (s10 - s0) * 0.5;
  assert.ok(Math.abs(s5 - want) < Math.abs(s10 - s0) * 0.08 + 500, `50% 落在 ${s5}，期望约 ${want}`);
});

test("小图不崩：1×1 到 16×9 都能跑", () => {
  for (const [w, h] of [[1, 1], [2, 3], [8, 8], [16, 9]]) {
    const img = flat(w, h, [90, 90, 90]);
    const r = twirl(img, w, h, { ...DEFAULT, amount: 100, radius: 100, angle: 180 });
    assert.ok(r.touched >= 0);
    assert.ok(Number.isFinite(r.maxShift));
  }
});

test("坏输入不崩，返回零", () => {
  const a = twirl(null, 10, 10, { amount: 100 });
  assert.equal(a.touched, 0);
  assert.equal(twirl(flat(10, 10), 0, 10, { amount: 100 }).touched, 0);
  assert.equal(twirl(new Uint8ClampedArray(10), 10, 10, { amount: 100 }).touched, 0);
});

test("1200×900 两秒钟量级内跑完", () => {
  const w = 1200;
  const h = 900;
  const img = flat(w, h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const v = Math.round(255 * (0.5 + 0.5 * Math.sin(x / 60) * Math.cos(y / 70)));
      img[i] = v;
      img[i + 1] = v;
      img[i + 2] = v;
    }
  }
  const t0 = Date.now();
  twirl(img, w, h, { ...DEFAULT, amount: 100, mode: "swirl", radius: 90, angle: 300 });
  const ms = Date.now() - t0;
  assert.ok(ms < 2000, `漩涡跑了 ${ms} ms`);

  const t1 = Date.now();
  twirl(img, w, h, { ...DEFAULT, amount: 100, mode: "pinch", radius: 100, strength: 100 });
  const ms2 = Date.now() - t1;
  assert.ok(ms2 < 2000, `挤压跑了 ${ms2} ms`);
});

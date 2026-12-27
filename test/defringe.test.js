import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  MAX_BAND,
  MIN_BAND,
  MODES,
  defringe,
  fringeAt,
  isIdentity,
  normalize,
  thresholdOf,
} from "../src/core/defringe.js";

const KR = 0.299;
const KG = 0.587;
const KB = 0.114;

function luma(r, g, b) {
  return KR * r + KG * g + KB * b;
}

function makeImage(w, h, fill = [120, 120, 120, 255]) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < d.length; i += 4) {
    d[i] = fill[0];
    d[i + 1] = fill[1];
    d[i + 2] = fill[2];
    d[i + 3] = fill[3];
  }
  return d;
}

function setPx(d, w, x, y, r, g, b, a = 255) {
  const p = (y * w + x) * 4;
  d[p] = r;
  d[p + 1] = g;
  d[p + 2] = b;
  d[p + 3] = a;
}

function getPx(d, w, x, y) {
  const p = (y * w + x) * 4;
  return [d[p], d[p + 1], d[p + 2], d[p + 3]];
}

/** 紫边强度：r 与 b 都比 g 高多少（取较小的一侧）。 */
function purpleness(px) {
  const y = luma(px[0], px[1], px[2]);
  return Math.min(px[0] - y, px[2] - y);
}

/** 绿边强度：r 与 b 都比 g 低多少。 */
function greenness(px) {
  const y = luma(px[0], px[1], px[2]);
  return Math.min(y - px[0], y - px[2]);
}

test("normalize 夹值并给出默认", () => {
  const o = normalize({ strength: 300, threshold: -20, band: 99, mode: "nope" });
  assert.equal(o.strength, 100);
  assert.equal(o.threshold, 0);
  assert.equal(o.band, MAX_BAND);
  assert.equal(o.mode, DEFAULT.mode);
});

test("normalize 对空值回落", () => {
  for (const v of [null, undefined, "", "abc"]) {
    const o = normalize({ strength: v, threshold: v, band: v });
    assert.equal(o.strength, DEFAULT.strength);
    assert.equal(o.threshold, DEFAULT.threshold);
    assert.equal(o.band, DEFAULT.band);
  }
});

test("normalize 不传参数也能跑", () => {
  const o = normalize();
  assert.deepEqual(o, {
    mode: DEFAULT.mode,
    strength: DEFAULT.strength,
    threshold: DEFAULT.threshold,
    band: DEFAULT.band,
  });
});

test("默认强度是 0，所以恒等", () => {
  assert.equal(DEFAULT.strength, 0);
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity({ ...DEFAULT, strength: 1 }), false);
});

test("thresholdOf 随滑杆单调下降", () => {
  const a = thresholdOf(0);
  const b = thresholdOf(50);
  const c = thresholdOf(100);
  assert.ok(a > b && b > c, `${a} ${b} ${c}`);
  assert.ok(a > 6, "门槛 0 也该留一点");
  assert.ok(c < 2, "门槛 100 该很松");
});

test("三种模式各有各的判据", () => {
  assert.ok(fringeAt(20, 18, "purple") > 15);
  assert.equal(fringeAt(20, -18, "purple"), 0);
  assert.ok(fringeAt(-20, -18, "green") > 15);
  assert.equal(fringeAt(20, 18, "green"), 0);
  assert.ok(fringeAt(20, 18, "both") > 15);
  assert.ok(fringeAt(-20, -18, "both") > 15);
});

test("强度 0 时一个字节都不动", () => {
  const w = 32;
  const h = 32;
  const d = makeImage(w, h);
  for (let x = 10; x < 22; x++) setPx(d, w, x, 16, 210, 80, 230);
  const before = d.slice(0);
  const res = defringe(d, w, h, { strength: 0, threshold: 90 });
  assert.equal(res.touched, 0);
  assert.deepEqual([...d], [...before]);
});

test("紫色边被压掉、而且亮度基本不变", () => {
  const w = 60;
  const h = 20;
  const d = makeImage(w, h, [40, 40, 40]);
  // 一条竖的白边，两侧各一列紫。紫得真一点：色差 60 左右才是真实紫边的量级，
  // 太淡的边在高频里只剩十几个数，连同门槛 0 的 26 都过不去。
  for (let y = 0; y < h; y++) {
    setPx(d, w, 30, y, 250, 250, 250);
    setPx(d, w, 29, y, 200, 90, 230);
    setPx(d, w, 31, y, 200, 90, 230);
  }
  const beforePurple = purpleness(getPx(d, w, 29, 10));
  const beforeLuma = luma(...getPx(d, w, 29, 10).slice(0, 3));
  // 门槛拉满阈值，免得色差小的边被漏掉
  defringe(d, w, h, { strength: 100, threshold: 0, band: 2 });
  const afterPurple = purpleness(getPx(d, w, 29, 10));
  const afterLuma = luma(...getPx(d, w, 29, 10).slice(0, 3));
  assert.ok(afterPurple < beforePurple - 8, `${beforePurple} -> ${afterPurple}`);
  assert.ok(Math.abs(afterLuma - beforeLuma) < 6, `亮度 ${beforeLuma} -> ${afterLuma}`);
});

test("纯紫色的大片色块不被当成紫边", () => {
  const w = 60;
  const h = 60;
  const d = makeImage(w, h, [140, 90, 200]);
  const before = d.slice(0);
  const res = defringe(d, w, h, { strength: 100, threshold: 100, band: 3 });
  assert.equal(res.touched, 0, "整片同色是低频，不该触发");
  assert.deepEqual([...d], [...before]);
});

test("绿边模式压绿，紫边模式不动它", () => {
  const w = 60;
  const h = 20;
  const build = () => {
    const d = makeImage(w, h, [40, 40, 40]);
    for (let y = 0; y < h; y++) {
      setPx(d, w, 30, y, 250, 250, 250);
      setPx(d, w, 29, y, 110, 200, 105);
      setPx(d, w, 31, y, 110, 200, 105);
    }
    return d;
  };
  const a = build();
  defringe(a, w, h, { mode: "purple", strength: 100, threshold: 0, band: 2 });
  const b = build();
  defringe(b, w, h, { mode: "green", strength: 100, threshold: 0, band: 2 });
  assert.ok(greenness(getPx(b, w, 29, 10)) < greenness(getPx(a, w, 29, 10)) - 5);
});

test("strength 越大压得越狠", () => {
  const build = () => {
    const w = 60;
    const h = 20;
    const d = makeImage(w, h, [40, 40, 40]);
    for (let y = 0; y < h; y++) {
      setPx(d, w, 30, y, 250, 250, 250);
      setPx(d, w, 29, y, 190, 120, 210);
      setPx(d, w, 31, y, 190, 120, 210);
    }
    return [d, w, h];
  };
  const [d40, w, h] = build();
  defringe(d40, w, h, { strength: 40, threshold: 0, band: 2 });
  const [d100] = build();
  defringe(d100, w, h, { strength: 100, threshold: 0, band: 2 });
  assert.ok(purpleness(getPx(d100, w, 29, 10)) <= purpleness(getPx(d40, w, 29, 10)));
});

test("门槛越高触发越多", () => {
  const build = () => {
    const w = 60;
    const h = 20;
    const d = makeImage(w, h, [40, 40, 40]);
    for (let y = 0; y < h; y++) {
      setPx(d, w, 30, y, 250, 250, 250);
      setPx(d, w, 29, y, 130, 120, 140);
      setPx(d, w, 31, y, 130, 120, 140);
    }
    return [d, w, h];
  };
  const [dLow, w, h] = build();
  const low = defringe(dLow, w, h, { strength: 100, threshold: 0, band: 2 }).touched;
  const [dHigh] = build();
  const high = defringe(dHigh, w, h, { strength: 100, threshold: 100, band: 2 }).touched;
  assert.ok(high > low, `${low} vs ${high}`);
});

test("透明像素原样保留且 alpha 不改", () => {
  const w = 12;
  const h = 12;
  const d = makeImage(w, h, [0, 0, 0, 0]);
  setPx(d, w, 6, 6, 200, 100, 220, 0);
  const res = defringe(d, w, h, { strength: 100, threshold: 100, band: 6 });
  assert.equal(res.touched, 0);
  assert.deepEqual(getPx(d, w, 6, 6), [200, 100, 220, 0]);
  for (let i = 3; i < d.length; i += 4) assert.equal(d[i], 0);
});

test("全灰图怎么调都不变", () => {
  const w = 40;
  const h = 40;
  const d = makeImage(w, h, [128, 128, 128]);
  const before = d.slice(0);
  for (const band of [1, 3, 8]) {
    const res = defringe(d, w, h, { strength: 100, threshold: 100, band });
    assert.equal(res.touched, 0);
  }
  assert.deepEqual([...d], [...before]);
});

test("红蓝一正一负的红蓝过渡不算紫边", () => {
  const w = 40;
  const h = 16;
  const d = makeImage(w, h, [30, 30, 30]);
  for (let y = 0; y < h; y++) {
    setPx(d, w, 15, y, 220, 120, 60);
    setPx(d, w, 17, y, 60, 140, 230);
  }
  const res = defringe(d, w, h, { strength: 100, threshold: 100, band: 2 });
  assert.equal(res.touched, 0);
});

test("band 越大覆盖越宽", () => {
  const build = () => {
    const w = 60;
    const h = 30;
    const d = makeImage(w, h, [40, 40, 40]);
    for (let y = 0; y < h; y++) {
      setPx(d, w, 30, y, 250, 250, 250);
      for (let k = 1; k <= 4; k++) {
        setPx(d, w, 30 - k, y, 185, 125, 205);
        setPx(d, w, 30 + k, y, 185, 125, 205);
      }
    }
    return [d, w, h];
  };
  const [d1, w, h] = build();
  const n1 = defringe(d1, w, h, { strength: 100, threshold: 40, band: 1 }).touched;
  const [d14] = build();
  const n14 = defringe(d14, w, h, { strength: 100, threshold: 40, band: 8 }).touched;
  assert.ok(n14 >= n1, `${n1} vs ${n14}`);
});

test("同参数跑两次结果一致", () => {
  const build = () => {
    const w = 50;
    const h = 30;
    const d = makeImage(w, h, [50, 50, 50]);
    for (let y = 0; y < h; y++) {
      setPx(d, w, 25, y, 240, 240, 240);
      setPx(d, w, 24, y, 190, 120, 210);
      setPx(d, w, 26, y, 190, 120, 210);
    }
    return [d, w, h];
  };
  const [a, w, h] = build();
  const [b] = build();
  const ra = defringe(a, w, h, { strength: 80, threshold: 30, band: 3 });
  const rb = defringe(b, w, h, { strength: 80, threshold: 30, band: 3 });
  assert.equal(ra.touched, rb.touched);
  assert.deepEqual([...a], [...b]);
});

test("坏输入不崩", () => {
  assert.equal(defringe(new Uint8ClampedArray(0), 0, 0, { strength: 100 }).touched, 0);
  assert.equal(defringe(new Uint8ClampedArray(8), 4, 4, { strength: 100 }).touched, 0);
  const one = new Uint8ClampedArray([200, 100, 220, 255]);
  assert.doesNotThrow(() => defringe(one, 1, 1, { strength: 100, threshold: 100 }));
});

test("返回的 band 与 threshold 是折算后的值", () => {
  const w = 8;
  const h = 8;
  const d = makeImage(w, h);
  const res = defringe(d, w, h, { strength: 50, band: 5, threshold: 70 });
  assert.equal(res.band, 5);
  assert.ok(res.threshold > 0 && res.threshold < 26);
});

test("MODES 与常量自洽", () => {
  assert.equal(MODES.length, 3);
  assert.ok(MAX_BAND > MIN_BAND);
  assert.ok(MIN_BAND >= 1);
  for (const m of MODES) assert.ok(typeof m.key === "string" && m.label);
});

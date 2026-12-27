import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT,
  MAX_BAND,
  MIN_BAND,
  dering,
  detect,
  isIdentity,
  normalize,
  reachOf,
  targetAt,
} from "../src/core/dering.js";

function image(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const v = fn(x, y);
      if (Array.isArray(v)) {
        d[i] = v[0];
        d[i + 1] = v[1];
        d[i + 2] = v[2];
        d[i + 3] = v.length > 3 ? v[3] : 255;
      } else {
        d[i] = v;
        d[i + 1] = v;
        d[i + 2] = v;
        d[i + 3] = 255;
      }
    }
  }
  return d;
}

/** 一条竖直硬边（左 60 右 200），边缘两侧各带一段正负交替的振荡。 */
function ringed(w, h, amp = 10, from = 2, to = 6) {
  return image(w, h, (x) => {
    const base = x < w / 2 ? 60 : 200;
    const d = x - w / 2;
    const a = Math.abs(d);
    if (a >= from && a <= to) {
      const sign = (a % 2 === 0 ? 1 : -1) * (d > 0 ? 1 : -1);
      return Math.round(base + sign * amp);
    }
    return base;
  });
}

const lumaAt = (d, w, x, y) => {
  const i = (y * w + x) * 4;
  return Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
};

const row = (d, w, y, x0, x1) => {
  const out = [];
  for (let x = x0; x < x1; x++) out.push(lumaAt(d, w, x, y));
  return out;
};

test("normalize 夹住五个参数", () => {
  const o = normalize({ amount: 200, band: 9, threshold: 0, limit: 999, flat: -3 });
  assert.deepEqual(o, { amount: 100, band: MAX_BAND, threshold: 1, limit: 48, flat: 2 });
  const lo = normalize({ amount: -1, band: 0, threshold: 99, limit: 0, flat: 999 });
  assert.equal(lo.amount, 0);
  assert.equal(lo.band, MIN_BAND);
  assert.equal(lo.threshold, 20);
  assert.equal(lo.limit, 2);
  assert.equal(lo.flat, 40);
});

test("normalize 对空值回落到默认", () => {
  assert.deepEqual(normalize({}), DEFAULT);
  assert.deepEqual(normalize({ amount: null, band: "", threshold: undefined, limit: "x", flat: null }), DEFAULT);
  assert.deepEqual(normalize(), DEFAULT);
});

test("isIdentity 只看强度", () => {
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity({ amount: 0.4 }), true);
  assert.equal(isIdentity({ amount: 1 }), false);
});

test("reachOf 永远比带宽大一步", () => {
  assert.equal(reachOf(1), 2);
  assert.equal(reachOf(2), 3);
  assert.equal(reachOf(6), 7);
  assert.equal(reachOf(0), 2, "低于下限夹到 1 再 +1");
  assert.equal(reachOf(99), 7, "高于上限夹到 6 再 +1");
});

test("targetAt 认出过冲与下冲", () => {
  const o = normalize({ amount: 100 });
  assert.equal(targetAt(70, 60, 60, o), 60);
  assert.equal(targetAt(50, 60, 60, o), 60);
  assert.equal(targetAt(70, 60, 64, o), 64, "平台取高的那一侧");
  assert.equal(targetAt(54, 60, 64, o), 60, "下冲取低的那一侧");
});

test("targetAt 拒绝真过渡", () => {
  const o = normalize({ amount: 100 });
  assert.equal(targetAt(100, 60, 200, o), null);
  assert.equal(targetAt(60, 60, 60, o), null, "本来就在平台上，没什么好修的");
});

test("targetAt 拒绝超出幅度上限的起伏", () => {
  // 上限的用处：眼睛里的一点高光、金属反光的一点亮斑，都会在边缘旁鼓出二三十级，
  // 那是真内容不是振铃。上限 48 是滑杆的最大值，55 级无论如何都该被拒。
  const o = normalize({ amount: 100, limit: 48 });
  assert.equal(targetAt(88, 40, 40, o), 40, "过冲 48，正好在限内");
  assert.equal(targetAt(89, 40, 40, o), null, "过冲 49 超过上限 48");
  assert.equal(targetAt(95, 40, 40, o), null, "过冲 55 远超上限");
  const wide = normalize({ amount: 100, limit: 20 });
  assert.equal(targetAt(55, 40, 40, wide), 40, "过冲 15 在限内");
  assert.equal(targetAt(70, 40, 40, wide), null, "过冲 30 超过上限 20");
  const tight = normalize({ amount: 100, limit: 6 });
  assert.equal(targetAt(70, 60, 60, tight), null, "上限收到 6 就不该动 10 级");
});

test("targetAt 拒绝低于起修门槛的抖动", () => {
  const o = normalize({ amount: 100, threshold: 5 });
  assert.equal(targetAt(63, 60, 60, o), null);
  assert.equal(targetAt(66, 60, 60, o), 60);
});

test("强度 0 时一个字节都不改", () => {
  const d = ringed(120, 80, 10);
  const copy = d.slice();
  const r = dering(d, 120, 80, { amount: 0 });
  assert.equal(r.touched, 0);
  assert.deepEqual([...d], [...copy]);
});

test("平坦图一个像素都不动", () => {
  const d = image(120, 80, () => 128);
  assert.equal(dering(d, 120, 80, { amount: 100 }).touched, 0);
});

test("硬边两侧的振荡被压回平台", () => {
  const w = 200;
  const h = 120;
  const d = ringed(w, h, 10);
  // 只看边缘左侧的振荡带（x 92..99）：跨过边缘去量起伏，量到的就是真边缘本身
  const before = row(d, w, 60, 92, 100);
  dering(d, w, h, { amount: 100, band: 2 });
  const after = row(d, w, 60, 92, 100);
  const spreadBefore = Math.max(...before) - Math.min(...before);
  const spreadAfter = Math.max(...after) - Math.min(...after);
  assert.ok(spreadBefore >= 15, `夹具该有明显振荡，实测 ${before.join(",")}`);
  assert.ok(spreadAfter < spreadBefore * 0.6, `起伏 ${spreadBefore} → ${spreadAfter}`);
});

test("真实的硬边本身没有被挪", () => {
  const w = 200;
  const h = 120;
  const d = ringed(w, h, 10);
  dering(d, w, h, { amount: 100 });
  assert.equal(lumaAt(d, w, 92, 60), 60, "左侧远处平台");
  assert.equal(lumaAt(d, w, 108, 60), 200, "右侧远处平台");
  assert.equal(lumaAt(d, w, 99, 60) < 130, true, "边缘左边还是暗的");
  assert.equal(lumaAt(d, w, 100, 60) > 130, true, "边缘右边还是亮的");
});

test("圆形亮斑不被当成振铃压平", () => {
  const w = 200;
  const h = 120;
  const d = image(w, h, (x, y) => (Math.hypot(x - 100, y - 60) < 6 ? 160 : 100));
  const copy = d.slice();
  dering(d, w, h, { amount: 100 });
  let changed = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] !== copy[i]) changed++;
  assert.equal(changed, 0, `亮斑被改了 ${changed} 个像素`);
});

test("幅度上限调小后，小起伏也不再动", () => {
  const w = 200;
  const h = 120;
  const d = ringed(w, h, 10);
  const copy = d.slice();
  dering(d, w, h, { amount: 100, limit: 6 });
  assert.deepEqual([...d], [...copy], "上限收到 6 就不该动 10 级起伏");
});

test("带宽变大时取样点跟着往外挪", () => {
  const w = 200;
  const h = 120;
  const d1 = ringed(w, h, 10, 2, 4);
  const d2 = ringed(w, h, 10, 2, 4);
  const r1 = dering(d1, w, h, { amount: 100, band: 1 });
  const r2 = dering(d2, w, h, { amount: 100, band: 4 });
  assert.equal(r1.reach, 2);
  assert.equal(r2.reach, 5);
  assert.notEqual(r1.touched, r2.touched, "两种带宽不该给出同样的结果");
});

test("强度是比例：半强度只压一半", () => {
  const w = 200;
  const h = 120;
  const a = ringed(w, h, 16);
  const b = a.slice();
  const c = a.slice();
  dering(a, w, h, { amount: 50 });
  dering(b, w, h, { amount: 100 });
  const half = lumaAt(a, w, 95, 60);
  const full = lumaAt(b, w, 95, 60);
  const start = lumaAt(c, w, 95, 60);
  assert.ok(Math.abs(half - start) < Math.abs(full - start), `半强度 ${half} 该比全强度 ${full} 更接近 ${start}`);
});

test("alpha 一个数都不改", () => {
  const d = ringed(120, 80, 10);
  for (let i = 3; i < d.length; i += 4) d[i] = 210;
  dering(d, 120, 80, { amount: 100 });
  for (let i = 3; i < d.length; i += 4) assert.equal(d[i], 210);
});

test("透明像素原样保留", () => {
  const w = 120;
  const h = 80;
  const d = ringed(w, h, 10);
  for (let y = 30; y < 50; y++) {
    for (let x = 30; x < 50; x++) {
      const i = (y * w + x) * 4;
      d[i] = 3;
      d[i + 1] = 5;
      d[i + 2] = 7;
      d[i + 3] = 0;
    }
  }
  dering(d, w, h, { amount: 100 });
  const i = (40 * w + 40) * 4;
  assert.deepEqual([d[i], d[i + 1], d[i + 2], d[i + 3]], [3, 5, 7, 0]);
});

test("detect 数得比全图少，且报出幅度", () => {
  const w = 200;
  const h = 120;
  const d = ringed(w, h, 12);
  const r = detect(d, w, h, { band: 2 });
  assert.ok(r.seen > 0, "该认出振铃");
  assert.ok(r.seen < r.total, "不该整幅都算振铃");
  assert.ok(r.ratio > 0 && r.ratio < 0.2, `占比 ${r.ratio}`);
  assert.ok(Math.abs(r.amp - 12) < 3, `幅度 ${r.amp}`);
});

test("detect 对干净图返回 0", () => {
  const d = image(120, 80, (x) => (x < 60 ? 60 : 200));
  const r = detect(d, 120, 80, {});
  assert.equal(r.seen, 0);
  assert.equal(r.amp, 0);
});

test("同参数两次结果一致", () => {
  const a = ringed(160, 100, 11);
  const b = a.slice();
  const ra = dering(a, 160, 100, { amount: 80, band: 3, threshold: 3 });
  const rb = dering(b, 160, 100, { amount: 80, band: 3, threshold: 3 });
  assert.deepEqual([...a], [...b]);
  assert.equal(ra.touched, rb.touched);
});

test("空图、太小与零尺寸都不崩", () => {
  assert.doesNotThrow(() => dering(new Uint8ClampedArray(0), 0, 0, { amount: 100 }));
  assert.doesNotThrow(() => dering(new Uint8ClampedArray(16), 2, 2, { amount: 100 }));
  assert.doesNotThrow(() => detect(new Uint8ClampedArray(0), 0, 0, {}));
  assert.equal(dering(new Uint8ClampedArray(4), 1, 1, { amount: 100 }).touched, 0);
});

test("返回值带 reach", () => {
  const d = ringed(120, 80, 10);
  const r = dering(d, 120, 80, { amount: 100, band: 3 });
  assert.equal(r.reach, 4);
  assert.equal(typeof r.touched, "number");
});

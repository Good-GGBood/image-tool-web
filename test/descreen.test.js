import assert from "node:assert";
import test from "node:test";
import {
  DEFAULT,
  MAX_PERIOD,
  MIN_PERIOD,
  descreen,
  isIdentity,
  normalize,
  radiusOf,
} from "../src/core/descreen.js";

function image(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = fn(x, y);
      const i = (y * w + x) * 4;
      if (Array.isArray(v)) {
        d[i] = v[0];
        d[i + 1] = v[1];
        d[i + 2] = v[2];
        d[i + 3] = v.length > 3 ? v[3] : 255;
      } else {
        d[i] = d[i + 1] = d[i + 2] = v;
        d[i + 3] = 255;
      }
    }
  }
  return d;
}

function dots(w, h, period, amp = 40, base = 150) {
  return image(w, h, (x, y) => {
    const on = (x % period) < period / 2 !== (y % period) < period / 2;
    return base + (on ? amp : -amp);
  });
}

function stdOf(d, w, h, x0 = 0, y0 = 0, x1 = w, y1 = h) {
  let s = 0;
  let s2 = 0;
  let n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const v = d[(y * w + x) * 4];
      s += v;
      s2 += v * v;
      n++;
    }
  }
  const m = s / n;
  return Math.sqrt(Math.max(0, s2 / n - m * m));
}

function at(d, w, x, y) {
  const i = (y * w + x) * 4;
  return [d[i], d[i + 1], d[i + 2], d[i + 3]];
}

test("normalize 把参数夹回合法范围", () => {
  const o = normalize({ amount: 500, period: 100, threshold: -5, edge: 999 });
  assert.equal(o.amount, 100);
  assert.equal(o.period, MAX_PERIOD);
  assert.equal(o.threshold, 0);
  assert.equal(o.edge, 60);
});

test("normalize 对空串与 null 回落到默认值", () => {
  const o = normalize({ amount: "", period: null, threshold: undefined });
  assert.equal(o.amount, DEFAULT.amount);
  assert.equal(o.period, DEFAULT.period);
  assert.equal(o.threshold, DEFAULT.threshold);
});

test("normalize 不传参等于默认值", () => {
  assert.deepEqual(normalize(), { ...DEFAULT });
  assert.deepEqual(normalize(null), { ...DEFAULT });
});

test("isIdentity 只在强度为 0 时为真", () => {
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity({ amount: 40 }), false);
});

test("radiusOf 与点距同值并夹在 2–24", () => {
  assert.equal(radiusOf(2), MIN_PERIOD);
  assert.equal(radiusOf(4), 4);
  assert.equal(radiusOf(8), 8);
  assert.equal(radiusOf(1), MIN_PERIOD);
  assert.equal(radiusOf(100), MAX_PERIOD);
  assert.equal(radiusOf("6"), 6);
  assert.equal(radiusOf(null), DEFAULT.period);
});

test("强度为 0 时一个字节都不动", () => {
  const d = dots(60, 60, 4);
  const keep = d.slice();
  const out = descreen(d, 60, 60, { amount: 0, period: 4 });
  assert.equal(out.touched, 0);
  assert.deepEqual([...d], [...keep]);
});

test("周期 4 的网点被压到原来的三分之一以下", () => {
  const w = 200;
  const h = 200;
  const d = dots(w, h, 4);
  const before = stdOf(d, w, h);
  descreen(d, w, h, { amount: 100, period: 4, threshold: 30 });
  const after = stdOf(d, w, h);
  assert.ok(before > 35, `起点标准差 ${before}`);
  assert.ok(after < before / 3, `${before.toFixed(2)} → ${after.toFixed(2)}`);
});

test("周期 6 与 8 的网点同样压得下去", () => {
  for (const period of [6, 8]) {
    const w = 200;
    const h = 200;
    const d = dots(w, h, period);
    const before = stdOf(d, w, h);
    descreen(d, w, h, { amount: 100, period, threshold: 30 });
    const after = stdOf(d, w, h);
    assert.ok(after < before / 3, `周期 ${period}：${before.toFixed(2)} → ${after.toFixed(2)}`);
  }
});

test("真实边缘一像素都不挪", () => {
  const w = 120;
  const h = 60;
  const d = image(w, h, (x) => (x < 60 ? 40 : 210));
  descreen(d, w, h, { amount: 100, period: 4, threshold: 30 });
  assert.equal(at(d, w, 59, 30)[0], 40);
  assert.equal(at(d, w, 60, 30)[0], 210);
  assert.equal(at(d, w, 0, 0)[0], 40);
  assert.equal(at(d, w, 119, 59)[0], 210);
});

test("网点与真实边缘共存时，网纹被抹平而台阶还在", () => {
  const w = 240;
  const h = 120;
  const d = image(w, h, (x, y) => {
    const on = (x % 4) < 2 !== (y % 4) < 2;
    return (x < 120 ? 90 : 190) + (on ? 22 : -22);
  });
  descreen(d, w, h, { amount: 100, period: 4, threshold: 30 });
  assert.ok(Math.abs(at(d, w, 100, 60)[0] - 90) <= 3, `左半 ${at(d, w, 100, 60)[0]}`);
  assert.ok(Math.abs(at(d, w, 140, 60)[0] - 190) <= 3, `右半 ${at(d, w, 140, 60)[0]}`);
  assert.ok(stdOf(d, w, h, 60, 40, 100, 80) < 4, "左半仍是一片网点");
  assert.ok(stdOf(d, w, h, 140, 40, 180, 80) < 4, "右半仍是一片网点");
});

test("随机噪点不会被当成网纹", () => {
  const w = 160;
  const h = 160;
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const d = image(w, h, () => 150 + Math.round((rnd() - 0.5) * 40));
  const before = stdOf(d, w, h);
  descreen(d, w, h, { amount: 100, period: 4, threshold: 30 });
  const after = stdOf(d, w, h);
  assert.ok(after > before * 0.9, `噪点被削掉了：${before.toFixed(2)} → ${after.toFixed(2)}`);
});

test("平坦灰一个像素都不动", () => {
  const w = 40;
  const h = 40;
  const d = image(w, h, () => 120);
  const out = descreen(d, w, h, { amount: 100, period: 4 });
  assert.equal(out.touched, 0);
  assert.equal(at(d, w, 20, 20)[0], 120);
});

test("点距填错时压不动", () => {
  const w = 160;
  const h = 160;
  const d = dots(w, h, 4);
  const before = stdOf(d, w, h);
  descreen(d, w, h, { amount: 100, period: 11, threshold: 30 });
  const after = stdOf(d, w, h);
  assert.ok(after > before * 0.75, `填错点距也削了：${before.toFixed(2)} → ${after.toFixed(2)}`);
});

// 纯粹的棋盘网点自相关接近 1，门槛调到哪一档都认得出来 —— 要验证门槛确实起作用，
// 得掺上不重复的噪点，把相关度压到中间那一档。
function noisyDots(w, h, period, amp = 20, noise = 30, seed0 = 5) {
  let seed = seed0;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  return image(w, h, (x, y) => {
    const on = (x % period) < period / 2 !== (y % period) < period / 2;
    return 150 + (on ? amp : -amp) + Math.round((rnd() - 0.5) * noise * 2);
  });
}

test("相关阈值越高越保守", () => {
  const w = 200;
  const h = 200;
  const loose = noisyDots(w, h, 4);
  const tight = noisyDots(w, h, 4);
  descreen(loose, w, h, { amount: 100, period: 4, threshold: 0 });
  descreen(tight, w, h, { amount: 100, period: 4, threshold: 85 });
  assert.ok(stdOf(loose, w, h) < stdOf(tight, w, h), "阈值高的时候应该更少动手");
});

test("边缘容差越小越保守", () => {
  const w = 200;
  const h = 200;
  const soft = noisyDots(w, h, 4);
  const hard = noisyDots(w, h, 4);
  descreen(soft, w, h, { amount: 100, period: 4, threshold: 30, edge: 2 });
  descreen(hard, w, h, { amount: 100, period: 4, threshold: 30, edge: 40 });
  assert.ok(stdOf(soft, w, h) > stdOf(hard, w, h), "容差小的时候应该更少动手");
});

test("强度是比例：一半强度只压一半", () => {
  const w = 160;
  const h = 160;
  const half = dots(w, h, 4);
  const full = dots(w, h, 4);
  descreen(half, w, h, { amount: 50, period: 4, threshold: 30 });
  descreen(full, w, h, { amount: 100, period: 4, threshold: 30 });
  assert.ok(stdOf(half, w, h) > stdOf(full, w, h));
});

test("透明像素原样保留，alpha 不被改写", () => {
  const d = dots(40, 40, 4);
  for (let i = 0; i < 40 * 40; i += 3) d[i * 4 + 3] = 0;
  const keep = d.slice();
  descreen(d, 40, 40, { amount: 100, period: 4, threshold: 30 });
  for (let i = 0; i < 40 * 40; i += 3) {
    assert.deepEqual([...d.slice(i * 4, i * 4 + 4)], [...keep.slice(i * 4, i * 4 + 4)]);
  }
});

test("同参数跑两次结果一致", () => {
  const a = dots(80, 80, 4);
  const b = dots(80, 80, 4);
  descreen(a, 80, 80, { amount: 70, period: 4, threshold: 30 });
  descreen(b, 80, 80, { amount: 70, period: 4, threshold: 30 });
  assert.deepEqual([...a], [...b]);
});

test("数据不足与空图不崩", () => {
  const empty = new Uint8ClampedArray(0);
  assert.equal(descreen(empty, 0, 0, { amount: 100, period: 4 }).touched, 0);
  assert.equal(descreen(new Uint8ClampedArray(4), 1, 1, { amount: 100, period: 4 }).touched, 0);
});

test("返回值带上实际使用的半径与点距", () => {
  const d = dots(80, 80, 6);
  const out = descreen(d, 80, 80, { amount: 100, period: 6 });
  assert.equal(out.radius, 6);
  assert.equal(out.period, 6);
  assert.ok(out.touched > 0);
});

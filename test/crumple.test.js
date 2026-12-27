// 揉纸折痕：测试。关注三件事 —— 强度是开关、明暗与内容无关、折痕确实是一阶导断开的脊。
import test from "node:test";
import assert from "node:assert/strict";
import {
  crumple,
  normalize,
  isIdentity,
  foldCellOf,
  DEFAULT,
  MIN_SCALE,
  MAX_SCALE,
  MIN_RELIEF,
  MAX_RELIEF,
  MIN_CREASES,
  MAX_CREASES,
} from "../src/core/crumple.js";

function image(w, h, fill) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const c = typeof fill === "function" ? fill(x, y) : fill;
      d[i] = c;
      d[i + 1] = c;
      d[i + 2] = c;
      d[i + 3] = 255;
    }
  }
  return d;
}

test("常量自洽", () => {
  assert.ok(MIN_SCALE < MAX_SCALE);
  assert.ok(MIN_RELIEF < MAX_RELIEF);
  assert.ok(MIN_CREASES < MAX_CREASES);
  assert.equal(DEFAULT.amount, 0);
  assert.ok(DEFAULT.scale >= MIN_SCALE && DEFAULT.scale <= MAX_SCALE);
  assert.ok(DEFAULT.relief >= MIN_RELIEF && DEFAULT.relief <= MAX_RELIEF);
  assert.ok(DEFAULT.creases >= MIN_CREASES && DEFAULT.creases <= MAX_CREASES);
  assert.ok(DEFAULT.angle >= 0 && DEFAULT.angle < 360);
});

test("默认值就是不动", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity(undefined), true);
});

test("只有强度是开关", () => {
  assert.equal(isIdentity({ amount: 40 }), false);
  assert.equal(isIdentity({ amount: 0.4 }), true);
  // 别的滑杆拉满但强度是 0，仍然是恒等
  assert.equal(isIdentity({ amount: 0, relief: 100, creases: 100, scale: 100 }), true);
});

test("normalize 夹值", () => {
  const n = normalize({ amount: 500, scale: -3, relief: 900, creases: -9, angle: -30, seed: -7 });
  assert.equal(n.amount, 100);
  assert.equal(n.scale, MIN_SCALE);
  assert.equal(n.relief, MAX_RELIEF);
  assert.equal(n.creases, MIN_CREASES);
  assert.equal(n.angle, 330); // −30° 是环形的 330°
  assert.equal(n.seed, 99993);
});

test("normalize 空值与坏值回落", () => {
  for (const v of [null, undefined, "", "x", NaN]) {
    const n = normalize({ amount: v, scale: v, relief: v, creases: v, angle: v, seed: v });
    assert.equal(n.amount, DEFAULT.amount);
    assert.equal(n.scale, DEFAULT.scale);
    assert.equal(n.relief, DEFAULT.relief);
    assert.equal(n.creases, DEFAULT.creases);
    assert.equal(n.angle, DEFAULT.angle);
    assert.equal(n.seed, DEFAULT.seed);
  }
});

test("种子回绕到 0..99999", () => {
  assert.equal(normalize({ seed: 0 }).seed, 0);
  assert.equal(normalize({ seed: 100000 }).seed, 0);
  assert.equal(normalize({ seed: -1 }).seed, 99999);
});

test("格子边长随 scale 单调变大", () => {
  const a = foldCellOf(10, 400, 300);
  const b = foldCellOf(50, 400, 300);
  const c = foldCellOf(100, 400, 300);
  assert.ok(a < b && b < c);
  assert.ok(a >= 6);
});

test("格子按短边折算，横图竖图一样粗", () => {
  assert.equal(foldCellOf(60, 400, 300), foldCellOf(60, 300, 400));
});

test("强度是 0 就一个字节都不动", () => {
  const w = 40, h = 30;
  const a = image(w, h, 128);
  const b = new Uint8ClampedArray(a);
  const r = crumple(b, w, h, { ...DEFAULT, relief: 100, creases: 100, scale: 100 });
  assert.deepEqual(Array.from(b), Array.from(a));
  assert.equal(r.touched, 0);
});

test("同一组参数两跑结果完全一致", () => {
  const w = 60, h = 50;
  const a = image(w, h, 128);
  const b = image(w, h, 128);
  const o = { ...DEFAULT, amount: 90 };
  crumple(a, w, h, o);
  crumple(b, w, h, o);
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("换纹理号就换一套折痕", () => {
  const w = 60, h = 50;
  const a = image(w, h, 128);
  const b = image(w, h, 128);
  const o = { ...DEFAULT, amount: 90 };
  crumple(a, w, h, o);
  crumple(b, w, h, { ...o, seed: 42 });
  assert.notDeepEqual(Array.from(a), Array.from(b));
});

test("明暗乘数与画面内容无关", () => {
  // 同一组参数，两张不同底色的纯色图，同一位置的乘数必须一致 ——
  // 折痕是单独算的一层高度场，不该跟着内容走。
  const w = 70, h = 50;
  const lo = image(w, h, 90);
  const hi = image(w, h, 128);
  const o = { ...DEFAULT, amount: 100 };
  crumple(lo, w, h, o);
  crumple(hi, w, h, o);
  let worst = 0;
  for (let i = 0; i < w * h; i++) {
    worst = Math.max(worst, Math.abs(lo[i * 4] / 90 - hi[i * 4] / 128));
  }
  assert.ok(worst < 0.03, `乘数偏差 ${worst.toFixed(4)} 太大`);
});

test("平坦灰揉过之后有亮有暗", () => {
  const w = 120, h = 90;
  const a = image(w, h, 128);
  crumple(a, w, h, { ...DEFAULT, amount: 100 });
  let lo = 255, hi = 0;
  for (let i = 0; i < w * h; i++) {
    lo = Math.min(lo, a[i * 4]);
    hi = Math.max(hi, a[i * 4]);
  }
  assert.ok(lo < 110, `最暗只有 ${lo}`);
  assert.ok(hi > 150, `最亮只有 ${hi}`);
});

test("强度越大明暗差越大", () => {
  const w = 100, h = 80;
  const spread = (amount) => {
    const a = image(w, h, 128);
    crumple(a, w, h, { ...DEFAULT, amount });
    let lo = 255, hi = 0;
    for (let i = 0; i < w * h; i++) {
      lo = Math.min(lo, a[i * 4]);
      hi = Math.max(hi, a[i * 4]);
    }
    return hi - lo;
  };
  const a = spread(25), b = spread(60), c = spread(100);
  assert.ok(a < b && b < c, `${a} / ${b} / ${c} 不单调`);
});

test("光照方向反过来，明暗也反过来", () => {
  const w = 90, h = 70;
  const a = image(w, h, 128);
  const b = image(w, h, 128);
  crumple(a, w, h, { ...DEFAULT, amount: 100, angle: 135 });
  crumple(b, w, h, { ...DEFAULT, amount: 100, angle: 315 });
  let n = 0, flip = 0;
  for (let i = 0; i < w * h; i++) {
    const da = a[i * 4] - 128;
    const db = b[i * 4] - 128;
    if (Math.abs(da) > 3) {
      n++;
      if (da * db < 0) flip++;
    }
  }
  assert.ok(n > 100, "样本太少");
  assert.ok(flip / n > 0.6, `只有 ${(flip / n).toFixed(2)} 的像素翻转`);
});

test("折痕暗线让画面整体更暗", () => {
  const w = 100, h = 80;
  const a = image(w, h, 160);
  const b = image(w, h, 160);
  crumple(a, w, h, { ...DEFAULT, amount: 100, creases: 0 });
  crumple(b, w, h, { ...DEFAULT, amount: 100, creases: 100 });
  let ma = 0, mb = 0, darker = 0;
  for (let i = 0; i < w * h; i++) {
    ma += a[i * 4];
    mb += b[i * 4];
    if (b[i * 4] < a[i * 4] - 8) darker++;
  }
  assert.ok(mb / (w * h) < ma / (w * h), "折痕拉满反而更亮");
  assert.ok(darker > 200, `只有 ${darker} 个像素被压暗`);
});

test("立体感为 0 时仍然有折痕暗线，不是一张平纸", () => {
  const w = 100, h = 80;
  const a = image(w, h, 140);
  crumple(a, w, h, { ...DEFAULT, amount: 100, relief: 0, creases: 100 });
  let lo = 255, hi = 0;
  for (let i = 0; i < w * h; i++) {
    lo = Math.min(lo, a[i * 4]);
    hi = Math.max(hi, a[i * 4]);
  }
  assert.ok(hi - lo > 10, `明暗差只有 ${hi - lo}`);
  assert.ok(lo < 140, "没有一处被压暗");
});

test("scale 越大，返回的格子越大", () => {
  const w = 200, h = 200;
  const a = image(w, h, 128);
  const b = image(w, h, 128);
  const ra = crumple(a, w, h, { ...DEFAULT, amount: 80, scale: 10 });
  const rb = crumple(b, w, h, { ...DEFAULT, amount: 80, scale: 95 });
  assert.ok(ra.cell < rb.cell);
  assert.ok(ra.fineCell < rb.fineCell);
});

test("透明像素原样保留", () => {
  const w = 24, h = 12;
  const a = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    a[i * 4] = 100;
    a[i * 4 + 1] = 100;
    a[i * 4 + 2] = 100;
    a[i * 4 + 3] = i % 2 ? 0 : 255;
  }
  const r = crumple(a, w, h, { ...DEFAULT, amount: 100 });
  for (let i = 0; i < w * h; i++) {
    assert.equal(a[i * 4 + 3], i % 2 ? 0 : 255);
    if (i % 2) assert.equal(a[i * 4], 100, `透明像素 ${i} 被改了`);
  }
  assert.ok(r.touched > 0);
});

test("坏输入不炸", () => {
  assert.equal(crumple(null, 10, 10, DEFAULT).touched, 0);
  assert.equal(crumple(new Uint8ClampedArray(0), 0, 0, DEFAULT).touched, 0);
  assert.equal(crumple(image(4, 4, 100), 0, 4, { ...DEFAULT, amount: 60 }).touched, 0);
  assert.equal(crumple(image(4, 4, 100), 4, 4, null).touched, 0);
  assert.equal(crumple(image(4, 4, 100), 4, 4, undefined).touched, 0);
});

test("极端尺寸不崩，且值都在 0..255", () => {
  for (const [w, h] of [[1, 1], [2, 3], [17, 1], [1, 17], [64, 64], [128, 8]]) {
    const a = image(w, h, 120);
    crumple(a, w, h, { ...DEFAULT, amount: 100 });
    for (let i = 0; i < w * h * 4; i++) {
      assert.ok(Number.isFinite(a[i]), `${w}x${h} 第 ${i} 个字节不是数`);
    }
  }
});

test("返回值带出格子尺寸与统计", () => {
  const r = crumple(image(120, 90, 128), 120, 90, { ...DEFAULT, amount: 70 });
  assert.ok(r.touched > 0);
  assert.ok(r.cell > 0);
  assert.ok(r.fineCell > 0);
  assert.ok(r.fineCell < r.cell);
});

test("强度只到一半时，画面比满强度轻", () => {
  const w = 100, h = 80;
  const a = image(w, h, 128);
  const b = image(w, h, 128);
  crumple(a, w, h, { ...DEFAULT, amount: 40 });
  crumple(b, w, h, { ...DEFAULT, amount: 100 });
  let sa = 0, sb = 0;
  for (let i = 0; i < w * h; i++) {
    sa += Math.abs(a[i * 4] - 128);
    sb += Math.abs(b[i * 4] - 128);
  }
  assert.ok(sa < sb, `半强度 ${sa} 不比满强度 ${sb} 轻`);
});

test("1600×1200 一秒钟量级内跑完", () => {
  const w = 1600, h = 1200;
  const a = image(w, h, 128);
  const t = Date.now();
  crumple(a, w, h, { ...DEFAULT, amount: 80 });
  const ms = Date.now() - t;
  assert.ok(ms < 2000, `${ms}ms 太慢`);
});

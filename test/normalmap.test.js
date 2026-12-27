import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  MIN_BLUR,
  MAX_BLUR,
  normalize,
  isIdentity,
  slopeOf,
  radiusOf,
  normalMap,
} from "../src/core/normalmap.js";

function image(w, h, paint) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const v = paint(x, y);
      if (Array.isArray(v)) {
        d[p] = v[0];
        d[p + 1] = v[1];
        d[p + 2] = v[2];
        d[p + 3] = v.length > 3 ? v[3] : 255;
      } else {
        d[p] = v;
        d[p + 1] = v;
        d[p + 2] = v;
        d[p + 3] = 255;
      }
    }
  }
  return d;
}

const at = (d, w, x, y) => {
  const p = (y * w + x) * 4;
  return [d[p], d[p + 1], d[p + 2]];
};

function brightImage(w, h) {
  let seed = 17;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  return image(w, h, () => 60 + Math.round(rnd() * 150));
}

test("normalize 把四个参数夹进各自范围", () => {
  const o = normalize({ amount: 300, blur: 999, height: -20, flip: 7 });
  assert.equal(o.amount, 100);
  assert.equal(o.blur, MAX_BLUR);
  assert.equal(o.height, 0);
  assert.equal(o.flip, 1);
});

test("normalize 对空串与 null 回落到默认值", () => {
  const o = normalize({ amount: "", blur: null, height: undefined, flip: "" });
  assert.equal(o.amount, DEFAULT.amount);
  assert.equal(o.blur, DEFAULT.blur);
  assert.equal(o.height, DEFAULT.height);
  assert.equal(o.flip, DEFAULT.flip);
});

test("normalize 不传参等于默认值", () => {
  assert.deepEqual(normalize(), normalize(DEFAULT));
  assert.deepEqual(normalize(null), normalize(DEFAULT));
});

test("isIdentity 只在强度为 0 时为真", () => {
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity({ ...DEFAULT, amount: 0.4 }), true);
  assert.equal(isIdentity({ ...DEFAULT, amount: 1 }), false);
});

test("slopeOf 从平到四倍单调递增", () => {
  assert.equal(slopeOf(0), 0);
  assert.ok(Math.abs(slopeOf(100) - 4) < 1e-9);
  assert.ok(slopeOf(50) < slopeOf(80));
});

test("radiusOf 随短边缩放并夹在 1–24", () => {
  assert.equal(radiusOf(MAX_BLUR, 100, 100), 6);
  assert.equal(radiusOf(MIN_BLUR, 100, 100), 1);
  assert.ok(radiusOf(MAX_BLUR, 4000, 3000) <= 24);
  assert.equal(radiusOf(MAX_BLUR, 10000, 10000), 24);
});

test("强度 0 时一个字节都不动", () => {
  const d = brightImage(32, 32);
  const before = d.slice();
  const res = normalMap(d, 32, 32, { amount: 0, blur: 24, height: 60, flip: 0 });
  assert.equal(res.touched, 0);
  assert.deepEqual(Array.from(d), Array.from(before));
});

test("平坦图整张变成 (128,128,255)", () => {
  const d = image(24, 18, () => 137);
  normalMap(d, 24, 18, { amount: 100, blur: 20, height: 60, flip: 0 });
  // 平坦图没有坡度，法线一律朝正上方 —— 不管原来是什么颜色，出来的都是 (128,128,255)
  for (let y = 0; y < 18; y++) {
    for (let x = 0; x < 24; x++) {
      assert.deepEqual(at(d, 24, x, y), [128, 128, 255]);
    }
  }
});

test("亮度往右变大的坡：法线朝左倾（R 小于 128）", () => {
  const d = image(40, 20, (x) => 60 + x * 4);
  normalMap(d, 40, 20, { amount: 100, blur: MIN_BLUR, height: 100, flip: 0 });
  const mid = at(d, 40, 20, 10);
  assert.ok(mid[0] < 128, `R 应小于 128（法线背向坡顶），实际 ${mid[0]}`);
  assert.ok(Math.abs(mid[1] - 128) <= 2, `G 该在 128 附近，实际 ${mid[1]}`);
});

test("亮度往下变大的坡：法线朝上倾（G 小于 128）", () => {
  const d = image(20, 40, (x, y) => 60 + y * 4);
  normalMap(d, 20, 40, { amount: 100, blur: MIN_BLUR, height: 100, flip: 0 });
  const mid = at(d, 20, 10, 20);
  assert.ok(mid[1] < 128, `G 应小于 128，实际 ${mid[1]}`);
});

test("flip 把 G 通道镜像过来，R 不动", () => {
  const src = image(24, 24, (x, y) => 60 + x * 3 + y * 5);
  const a = src.slice();
  const b = src.slice();
  normalMap(a, 24, 24, { amount: 100, blur: MIN_BLUR, height: 100, flip: 0 });
  normalMap(b, 24, 24, { amount: 100, blur: MIN_BLUR, height: 100, flip: 1 });
  for (const [x, y] of [[6, 6], [12, 12], [18, 9]]) {
    const pa = at(a, 24, x, y);
    const pb = at(b, 24, x, y);
    assert.equal(pa[0], pb[0]);
    assert.ok(Math.abs(pa[1] - 128) < 200);
    assert.ok(Math.abs(pa[1] - 128 + (pb[1] - 128)) <= 1, `G 应关于 128 镜像：${pa[1]} vs ${pb[1]}`);
  }
});

test("坡越陡蓝通道越小", () => {
  const gentle = image(40, 20, (x) => 100 + x * 0.5);
  const steep = image(40, 20, (x) => 20 + x * 6);
  normalMap(gentle, 40, 20, { amount: 100, blur: MIN_BLUR, height: 60, flip: 0 });
  normalMap(steep, 40, 20, { amount: 100, blur: MIN_BLUR, height: 60, flip: 0 });
  const bg = at(gentle, 40, 20, 10)[2];
  const bs = at(steep, 40, 20, 10)[2];
  assert.ok(bs < bg, `陡坡的 B 该更小：${bs} vs ${bg}`);
  assert.ok(bg <= 255);
});

test("高度滑杆拉满比 0 更陡（R 偏离 128 更多）", () => {
  const a = image(40, 20, (x) => 60 + x * 4);
  const b = image(40, 20, (x) => 60 + x * 4);
  normalMap(a, 40, 20, { amount: 100, blur: MIN_BLUR, height: 0, flip: 0 });
  normalMap(b, 40, 20, { amount: 100, blur: MIN_BLUR, height: 100, flip: 0 });
  assert.equal(at(a, 40, 20, 10)[0], 128);
  assert.ok(at(b, 40, 20, 10)[0] < 128);
});

test("强度是比例：50 比 100 更靠近 128", () => {
  const a = image(40, 20, (x) => 60 + x * 4);
  const b = image(40, 20, (x) => 60 + x * 4);
  normalMap(a, 40, 20, { amount: 50, blur: MIN_BLUR, height: 100, flip: 0 });
  normalMap(b, 40, 20, { amount: 100, blur: MIN_BLUR, height: 100, flip: 0 });
  const ra = at(a, 40, 20, 10)[0];
  const rb = at(b, 40, 20, 10)[0];
  assert.ok(ra < 128 && ra > rb, `强度 50 应在 128 与 100 的 ${rb} 之间，实际 ${ra}`);
});

test("模糊半径越大越平（假凹凸被平均掉）", () => {
  const noisy = (w, h) => {
    let seed = 5;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    return image(w, h, () => 40 + Math.round(rnd() * 180));
  };
  const a = noisy(64, 64);
  const b = noisy(64, 64);
  normalMap(a, 64, 64, { amount: 100, blur: 1, height: 20, flip: 0 });
  normalMap(b, 64, 64, { amount: 100, blur: 60, height: 20, flip: 0 });
  // 坡越陡，法线越偏离正上方，蓝通道越小 —— 所以「越平」=蓝通道均值越大
  const blue = (d) => {
    let s = 0;
    for (let y = 16; y < 48; y++) {
      for (let x = 16; x < 48; x++) s += at(d, 64, x, y)[2];
    }
    return s / (32 * 32);
  };
  assert.ok(blue(b) > blue(a), `大半径该更平（蓝更大）：${blue(b)} vs ${blue(a)}`);
});

test("透明像素原样保留", () => {
  const d = image(16, 16, (x, y) => (x < 8 ? 90 : [200, 100, 50, 0]));
  normalMap(d, 16, 16, { amount: 100, blur: MIN_BLUR, height: 100, flip: 0 });
  assert.deepEqual(at(d, 16, 12, 8), [200, 100, 50]);
  assert.equal(d[(8 * 16 + 12) * 4 + 3], 0);
});

test("alpha 通道不被改", () => {
  const d = image(20, 20, (x, y) => [x * 10, y * 10, 120, 200]);
  normalMap(d, 20, 20, { amount: 100, blur: 5, height: 80, flip: 0 });
  for (let i = 0; i < 400; i++) assert.equal(d[i * 4 + 3], 200);
});

test("结果可复现：同参数两次完全一致", () => {
  const maker = () => image(30, 30, (x, y) => 80 + x * 3 + ((y * 7) % 11) * 5);
  const a = maker();
  const b = maker();
  normalMap(a, 30, 30, { amount: 70, blur: 12, height: 55, flip: 1 });
  normalMap(b, 30, 30, { amount: 70, blur: 12, height: 55, flip: 1 });
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("1×1 与空输入不崩", () => {
  const d = image(1, 1, () => 128);
  const res = normalMap(d, 1, 1, { amount: 100, blur: 24, height: 60, flip: 0 });
  assert.ok(res && typeof res.touched === "number");
  assert.equal(normalMap(null, 0, 0, DEFAULT).touched, 0);
  assert.equal(normalMap(new Uint8ClampedArray(4), 8, 8, DEFAULT).touched, 0);
});

test("返回值带 radius 与 flat", () => {
  const d = brightImage(40, 40);
  const res = normalMap(d, 40, 40, { amount: 100, blur: 30, height: 60, flip: 0 });
  assert.ok(res.radius >= 1 && res.radius <= 24);
  assert.deepEqual(res.flat, [128, 128, 255]);
  assert.ok(res.touched > 0);
});

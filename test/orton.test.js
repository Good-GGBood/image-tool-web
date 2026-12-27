import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MAX_RADIUS,
  MAX_CONTRAST,
  PRESETS,
  normalize,
  isIdentity,
  presetOf,
  blurOf,
  orton,
} from "../src/core/orton.js";

function make(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const [r, g, b, a] = fn(x, y);
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  }
  return data;
}

const at = (d, w, x, y) => {
  const i = (y * w + x) * 4;
  return [d[i], d[i + 1], d[i + 2], d[i + 3]];
};

const luma = ([r, g, b]) => r * 0.299 + g * 0.587 + b * 0.114;

test("默认不动像素", () => {
  const data = make(20, 20, (x, y) => [x * 10, y * 10, 40, 255]);
  const copy = Array.from(data);
  const r = orton(data, 20, 20, DEFAULT);
  assert.equal(r.touched, false);
  assert.deepEqual(Array.from(data), copy);
});

test("不传参数也不动", () => {
  const data = make(12, 8, () => [90, 90, 90, 255]);
  assert.equal(orton(data, 12, 8, undefined).touched, false);
});

test("参数夹回范围", () => {
  assert.equal(normalize({ amount: 500 }).amount, 100);
  assert.equal(normalize({ amount: -5 }).amount, 0);
  assert.equal(normalize({ radius: 999 }).radius, MAX_RADIUS);
  assert.equal(normalize({ radius: -1 }).radius, 0);
  assert.equal(normalize({ contrast: 999 }).contrast, MAX_CONTRAST);
  assert.equal(normalize({ contrast: -999 }).contrast, -MAX_CONTRAST);
  assert.equal(normalize({ amount: 30.6 }).amount, 31);
});

test("坏字段回落默认", () => {
  const n = normalize(null);
  assert.deepEqual(n, { amount: 0, radius: 14, contrast: 0 });
  assert.equal(normalize({ amount: "abc" }).amount, 0);
  assert.equal(normalize({ amount: "" }).amount, 0);
  assert.equal(normalize({ radius: null }).radius, 14);
  assert.equal(normalize({ contrast: undefined }).contrast, 0);
});

test("isIdentity 两档", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity({ amount: 0, radius: 40, contrast: -20 }), true);
  assert.equal(isIdentity({ amount: 10 }), false);
});

test("糊的半径按短边折算", () => {
  assert.equal(blurOf(20, 400, 100), 20);
  assert.equal(blurOf(20, 100, 400), 20);
  assert.equal(blurOf(0, 100, 100), 1);
  assert.equal(blurOf(100, 10, 10), 10);
});

test("预设都合法且除不加以外都改像素", () => {
  for (const p of PRESETS) {
    const data = make(60, 40, (x, y) => [(x * 4) % 256, (y * 6) % 256, ((x + y) * 3) % 256, 255]);
    const copy = Array.from(data);
    const r = orton(data, 60, 40, presetOf(p.key));
    if (p.key === "off") assert.equal(r.touched, false);
    else {
      assert.equal(r.touched, true, p.key);
      assert.notDeepEqual(Array.from(data), copy, p.key);
    }
  }
});

test("预设是副本，改一份不影响下一次", () => {
  const a = presetOf("dream");
  a.amount = 999;
  assert.equal(presetOf("dream").amount, 55);
});

test("未知预设返回 null", () => {
  assert.equal(presetOf("nope"), null);
  assert.equal(presetOf(undefined), null);
});

test("结果只变亮不变暗", () => {
  const data = make(40, 30, (x, y) => [40 + x, 60 + y, 90, 255]);
  const before = [];
  for (let y = 0; y < 30; y += 1) for (let x = 0; x < 40; x += 1) before.push(at(data, 40, x, y)[0]);
  orton(data, 40, 30, { amount: 60, radius: 20, contrast: 0 });
  let darker = 0;
  let idx = 0;
  for (let y = 0; y < 30; y += 1) {
    for (let x = 0; x < 40; x += 1) {
      if (at(data, 40, x, y)[0] < before[idx]) darker += 1;
      idx += 1;
    }
  }
  assert.equal(darker, 0, "滤色叠回去不该让任何像素变暗");
});

test("暗部被提亮得比亮部多", () => {
  // 左半 30、右半 220 的竖条，糊完两边都会互相渗一点，暗部提亮幅度应更大
  const data = make(60, 40, (x) => (x < 30 ? [30, 30, 30, 255] : [220, 220, 220, 255]));
  const darkBefore = at(data, 60, 12, 20)[0];
  const lightBefore = at(data, 60, 48, 20)[0];
  orton(data, 60, 40, { amount: 100, radius: 40, contrast: 0 });
  const darkGain = at(data, 60, 12, 20)[0] - darkBefore;
  const lightGain = at(data, 60, 48, 20)[0] - lightBefore;
  assert.ok(darkGain > lightGain + 5, `暗部 +${darkGain} 应明显多于亮部 +${lightGain}`);
});

test("强度一半只走一半", () => {
  const mk = () => make(40, 30, (x, y) => [30 + x * 4, 40 + y * 5, 60, 255]);
  const full = mk();
  const half = mk();
  const base = mk();
  orton(full, 40, 30, { amount: 100, radius: 40, contrast: 0 });
  orton(half, 40, 30, { amount: 50, radius: 40, contrast: 0 });
  const dFull = luma(at(full, 40, 10, 10)) - luma(at(base, 40, 10, 10));
  const dHalf = luma(at(half, 40, 10, 10)) - luma(at(base, 40, 10, 10));
  assert.ok(dFull > 4, "满强度要真的提亮");
  assert.ok(dHalf > dFull * 0.35 && dHalf < dFull * 0.65, `半强度 ${dHalf} 应是满强度 ${dFull} 的一半`);
});

test("负反差压得更暗，正反差拉得更开", () => {
  const mk = () => make(40, 30, (x, y) => [100 + x, 100 + y, 120, 255]);
  const neg = mk();
  const pos = mk();
  const flat = mk();
  orton(neg, 40, 30, { amount: 50, radius: 30, contrast: -40 });
  orton(pos, 40, 30, { amount: 50, radius: 30, contrast: 40 });
  orton(flat, 40, 30, { amount: 50, radius: 30, contrast: 0 });
  const g = (d) => luma(at(d, 40, 5, 5));
  assert.ok(g(neg) < g(flat), "负反差把暗部再压下去");
  assert.ok(g(pos) > g(flat), "正反差把亮部再提上来");
});

test("透明像素不动", () => {
  const data = make(20, 20, (x, y) => (x < 10 ? [200, 100, 50, 0] : [80, 120, 200, 255]));
  const copyLeft = [];
  for (let y = 0; y < 20; y += 1) for (let x = 0; x < 10; x += 1) copyLeft.push(at(data, 20, x, y));
  orton(data, 20, 20, { amount: 80, radius: 50, contrast: 0 });
  let idx = 0;
  for (let y = 0; y < 20; y += 1) {
    for (let x = 0; x < 10; x += 1) {
      assert.deepEqual(at(data, 20, x, y), copyLeft[idx], `透明像素 (${x},${y}) 不该被改`);
      idx += 1;
    }
  }
});

test("alpha 一律不改", () => {
  const data = make(10, 10, (x) => [30 + x, 60, 90, 128]);
  orton(data, 10, 10, { amount: 100, radius: 50, contrast: 10 });
  for (let x = 0; x < 10; x += 1) assert.equal(at(data, 10, x, 5)[3], 128);
});

test("纯色图不会被糊出花", () => {
  const data = make(20, 20, () => [70, 90, 130, 255]);
  orton(data, 20, 20, { amount: 100, radius: 50, contrast: 0 });
  // 常数的模糊还是常数，滤色之后还是同一个常数，整幅不该出现斑块
  const first = at(data, 20, 0, 0);
  for (let y = 0; y < 20; y += 1) {
    for (let x = 0; x < 20; x += 1) {
      assert.deepEqual(at(data, 20, x, y).slice(0, 3), first.slice(0, 3), `(${x},${y}) 应与左上角一致`);
    }
  }
});

test("三个通道分开糊，不串色", () => {
  // 只有红通道有内容，绿蓝是 0：糊完之后绿蓝必须还是 0
  const data = make(30, 30, (x) => (x < 15 ? [255, 0, 0, 255] : [0, 0, 0, 255]));
  orton(data, 30, 30, { amount: 100, radius: 40, contrast: 0 });
  let bad = 0;
  for (let y = 0; y < 30; y += 1) {
    for (let x = 0; x < 30; x += 1) {
      const [, g, b] = at(data, 30, x, y);
      if (g !== 0 || b !== 0) bad += 1;
    }
  }
  assert.equal(bad, 0, "绿蓝通道本来就全是 0，糊也不该糊出颜色");
});

test("同参数两次一致", () => {
  const a = make(30, 24, (x, y) => [(x * 9) % 256, (y * 13) % 256, (x + y) % 256, 255]);
  const b = new Uint8ClampedArray(a);
  orton(a, 30, 24, { amount: 70, radius: 35, contrast: -10 });
  orton(b, 30, 24, { amount: 70, radius: 35, contrast: -10 });
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("半径越大糊得越开", () => {
  // 中间一个亮点。要注意比的是「远处」：大半径把峰值摊平，贴着亮点的位置
  // 反而是小半径更亮（实测 r=8 在 +6 处 32，r=50 在 +6 处只有 12）。
  // 光晕铺得开不开，只能看离亮点足够远的地方。
  const mk = () => make(60, 60, (x, y) => (Math.abs(x - 30) < 2 && Math.abs(y - 30) < 2 ? [255, 255, 255, 255] : [0, 0, 0, 255]));
  const small = mk();
  const big = mk();
  orton(small, 60, 60, { amount: 100, radius: 8, contrast: 0 });
  orton(big, 60, 60, { amount: 100, radius: 50, contrast: 0 });
  const s = luma(at(small, 60, 48, 30));
  const b = luma(at(big, 60, 48, 30));
  assert.ok(b > s + 3, `大半径在远处 ${b.toFixed(1)} 应比小半径 ${s.toFixed(1)} 更亮`);
});

test("1×1 与零尺寸不崩", () => {
  const one = make(1, 1, () => [77, 88, 99, 255]);
  assert.equal(orton(one, 1, 1, { amount: 50, radius: 30 }).touched, true);
  assert.equal(orton(new Uint8ClampedArray(0), 0, 0, { amount: 50 }).touched, false);
});

test("返回实际糊的半径", () => {
  const data = make(100, 60, () => [10, 10, 10, 255]);
  assert.equal(orton(data, 100, 60, { amount: 40, radius: 25 }).blur, 15);
});

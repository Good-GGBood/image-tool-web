import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  MAX_AMOUNT,
  MIN_SPREAD,
  MAX_SPREAD,
  PRESETS,
  normalize,
  isIdentity,
  presetOf,
  tintOf,
  leakAt,
  screenMix,
  lightLeak,
} from "../src/core/lightleak.js";

function makeImage(w, h, value = 60) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = value;
    data[i * 4 + 1] = value;
    data[i * 4 + 2] = value;
    data[i * 4 + 3] = 255;
  }
  return data;
}

function brightest(data, w, h) {
  let best = -1;
  let bx = 0;
  let by = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = data[(y * w + x) * 4];
      if (v > best) {
        best = v;
        bx = x;
        by = y;
      }
    }
  }
  return { x: bx, y: by, value: best };
}

test("默认状态不动像素", () => {
  const d = makeImage(20, 20);
  const copy = Array.from(d);
  const r = lightLeak(d, 20, 20, null);
  assert.equal(r.touched, false);
  assert.deepEqual(Array.from(d), copy);
});

test("没传参数不动像素", () => {
  const d = makeImage(20, 20);
  const copy = Array.from(d);
  assert.equal(lightLeak(d, 20, 20, {}).touched, false);
  assert.deepEqual(Array.from(d), copy);
});

test("强度夹回 0–100 并取整", () => {
  assert.equal(normalize({ amount: 999 }).amount, MAX_AMOUNT);
  assert.equal(normalize({ amount: -50 }).amount, 0);
  assert.equal(normalize({ amount: 33.7 }).amount, 34);
});

test("扩散范围夹回 8–100", () => {
  assert.equal(normalize({ spread: -30 }).spread, MIN_SPREAD);
  assert.equal(normalize({ spread: 500 }).spread, MAX_SPREAD);
});

test("暖度夹回 0–1 且两位小数", () => {
  assert.equal(normalize({ warmth: 5 }).warmth, 1);
  assert.equal(normalize({ warmth: -1 }).warmth, 0);
  assert.equal(normalize({ warmth: 0.617 }).warmth, 0.62);
});

test("坏字段与空串回落默认值", () => {
  const n = normalize({ amount: "", angle: null, spread: undefined, warmth: "abc", seed: {} });
  assert.deepEqual(n, DEFAULT);
});

test("角度绕环归一：负角与超过一圈都折算回 0–359", () => {
  assert.equal(normalize({ angle: -90 }).angle, 270);
  assert.equal(normalize({ angle: 450 }).angle, 90);
  assert.equal(normalize({ angle: 360 }).angle, 0);
});

test("种子只认 0–999，小数取整", () => {
  assert.equal(normalize({ seed: -5 }).seed, 0);
  assert.equal(normalize({ seed: 2000 }).seed, 999);
  assert.equal(normalize({ seed: 12.6 }).seed, 13);
});

test("isIdentity 只看强度", () => {
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({ amount: 0.4 }), true);
  assert.equal(isIdentity({ amount: 1 }), false);
  assert.equal(isIdentity({ amount: 60 }), false);
});

test("tintOf 从暖橙走到近白", () => {
  const warm = tintOf(0);
  const pale = tintOf(1);
  assert.deepEqual(warm, [255, 196, 126]);
  assert.deepEqual(pale, [255, 254, 248]);
  // 暖度越大越接近白：绿与蓝都在涨，红一直在顶
  assert.ok(pale[1] > warm[1] && pale[2] > warm[2]);
  assert.equal(warm[0], 255);
});

test("screenMix 只往上走", () => {
  for (const c of [0, 60, 128, 200, 255]) {
    for (const k of [0, 0.25, 0.6, 1]) {
      assert.ok(screenMix(c, 200, k) >= c, `${c} k=${k}`);
    }
  }
  // 通道是 0 的时候，滤色结果完全由光决定
  assert.equal(screenMix(0, 255, 1), 255);
  // k 是 0 就一点都不亮
  assert.equal(screenMix(77, 255, 0), 77);
});

test("整幅只变亮，没有任何一个通道被压暗", () => {
  const w = 40;
  const h = 30;
  const d = makeImage(w, h, 40);
  const before = Array.from(d);
  lightLeak(d, w, h, { amount: 100, angle: 45, spread: 70, warmth: 0.5 });
  for (let i = 0; i < d.length; i++) {
    if (i % 4 === 3) continue;
    assert.ok(d[i] >= before[i], `第 ${i} 个字节被压暗了`);
  }
  assert.ok(d.some((v, i) => i % 4 !== 3 && v > before[i]), "一个像素都没变亮");
});

test("alpha 一个字节都不动", () => {
  const w = 24;
  const h = 24;
  const d = makeImage(w, h, 90);
  for (let i = 0; i < w * h; i++) d[i * 4 + 3] = i % 5 === 0 ? 0 : 128;
  const before = [];
  for (let i = 0; i < w * h; i++) before.push(d[i * 4 + 3]);
  lightLeak(d, w, h, { amount: 90, angle: 0, spread: 60, warmth: 0.6 });
  for (let i = 0; i < w * h; i++) assert.equal(d[i * 4 + 3], before[i]);
});

test("透明像素不被涂亮", () => {
  const w = 30;
  const h = 20;
  const d = makeImage(w, h, 40);
  for (let i = 0; i < w * h; i++) if (i % 3 === 0) d[i * 4 + 3] = 0;
  const copy = Array.from(d);
  lightLeak(d, w, h, { amount: 100, angle: 0, spread: 100, warmth: 0.5 });
  for (let i = 0; i < w * h; i++) {
    if (d[i * 4 + 3] !== 0) continue;
    assert.deepEqual(Array.from(d.slice(i * 4, i * 4 + 4)), Array.from(copy.slice(i * 4, i * 4 + 4)));
  }
});

test("角度决定从哪一侧漏：0 右、90 下、180 左、270 上", () => {
  const w = 120;
  const h = 90;
  const cases = [
    [0, (p) => p.x > w * 0.75],
    [90, (p) => p.y > h * 0.75],
    [180, (p) => p.x < w * 0.25],
    [270, (p) => p.y < h * 0.25],
  ];
  for (const [angle, check] of cases) {
    const d = makeImage(w, h, 50);
    lightLeak(d, w, h, { amount: 90, angle, spread: 55, warmth: 0.6, seed: 7 });
    const p = brightest(d, w, h);
    assert.ok(check(p), `angle=${angle} 的最亮点落在 (${p.x},${p.y})`);
  }
});

test("强度越大整幅越亮，而且是单调的", () => {
  const w = 60;
  const h = 40;
  const avg = (amount) => {
    const d = makeImage(w, h, 50);
    lightLeak(d, w, h, { amount, angle: 0, spread: 60, warmth: 0.5, seed: 7 });
    let sum = 0;
    for (let i = 0; i < w * h; i++) sum += d[i * 4];
    return sum / (w * h);
  };
  const a = [0, 25, 50, 75, 100].map(avg);
  for (let i = 1; i < a.length; i++) assert.ok(a[i] > a[i - 1], `${a[i - 1]} → ${a[i]}`);
});

test("扩散越大覆盖越广", () => {
  const w = 80;
  const h = 60;
  const lit = (spread) => {
    const d = makeImage(w, h, 40);
    lightLeak(d, w, h, { amount: 100, angle: 0, spread, warmth: 0.5, seed: 7 });
    let n = 0;
    for (let i = 0; i < w * h; i++) if (d[i * 4] > 70) n++;
    return n;
  };
  const a = [MIN_SPREAD, 40, 70, MAX_SPREAD].map(lit);
  for (let i = 1; i < a.length; i++) assert.ok(a[i] > a[i - 1], `${a[i - 1]} → ${a[i]}`);
});

test("暖度决定偏色：暖的偏橙、冷的接近白", () => {
  const w = 40;
  const h = 30;
  const sample = (warmth) => {
    const d = makeImage(w, h, 20);
    lightLeak(d, w, h, { amount: 100, angle: 0, spread: 60, warmth, seed: 7 });
    const p = brightest(d, w, h);
    const i = (p.y * w + p.x) * 4;
    return [d[i] - d[i + 1], d[i] - d[i + 2]];
  };
  const warm = sample(0);
  const pale = sample(1);
  assert.ok(warm[0] > pale[0], `暖版 R−G ${warm[0]} 应大于冷版 ${pale[0]}`);
  assert.ok(warm[1] > pale[1], `暖版 R−B ${warm[1]} 应大于冷版 ${pale[1]}`);
});

test("换种子换一张，同参数可复现", () => {
  const w = 60;
  const h = 40;
  const run = (seed) => {
    const d = makeImage(w, h, 60);
    lightLeak(d, w, h, { amount: 80, angle: 20, spread: 50, warmth: 0.6, seed });
    return Array.from(d);
  };
  const a = run(7);
  const b = run(7);
  const c = run(8);
  assert.deepEqual(a, b);
  let diff = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== c[i]) diff++;
  assert.ok(diff > 200, `换种子只差 ${diff} 个字节`);
});

test("leakAt 与整图结果对得上", () => {
  const w = 64;
  const h = 48;
  const opts = { amount: 100, angle: 30, spread: 55, warmth: 0.5, seed: 5 };
  const d = makeImage(w, h, 0);
  lightLeak(d, w, h, opts);
  // 底子是纯黑，滤色之后红通道就等于「光强 × 亮度」
  for (const [x, y] of [[0, 0], [10, 30], [63, 47], [32, 24]]) {
    const expect = leakAt((x + 0.5) / w, (y + 0.5) / h, opts, w / h);
    const got = d[(y * w + x) * 4] / 255;
    assert.ok(Math.abs(got - expect) < 0.05, `(${x},${y}) 期望 ${expect.toFixed(3)} 实得 ${got.toFixed(3)}`);
  }
});

test("正中心比边缘暗：光是从外面渗进来的，不是从中间打出去的", () => {
  const w = 200;
  const h = 200;
  const d = makeImage(w, h, 30);
  lightLeak(d, w, h, { amount: 100, angle: 0, spread: 60, warmth: 0.5, seed: 7 });
  const center = d[(100 * w + 100) * 4];
  const edge = d[(100 * w + 199) * 4];
  assert.ok(edge > center, `中心 ${center} 应暗于右边缘 ${edge}`);
});

test("长图上斜着的角度不会变成一个压扁的椭圆", () => {
  // 4:1 的长条，45 度上漏光最多的地方应该落在右下角一带；
  // 要是不按画幅折算，方向向量会被拉成近水平，最亮点会跑到正中间偏右一点点。
  const w = 400;
  const h = 100;
  const d = makeImage(w, h, 20);
  lightLeak(d, w, h, { amount: 100, angle: 45, spread: 55, warmth: 0.5, seed: 7 });
  const p = brightest(d, w, h);
  assert.ok(p.x > w * 0.55, `最亮点 x=${p.x} 应当偏右`);
  assert.ok(p.y > h * 0.5, `最亮点 y=${p.y} 应当偏下`);
});

test("五套预设都合法，除「不漏」以外都真的改像素", () => {
  const w = 80;
  const h = 60;
  for (const p of PRESETS) {
    const o = normalize(p);
    assert.equal(o.amount, p.amount);
    assert.equal(o.angle, normalize({ angle: p.angle }).angle);
    const d = makeImage(w, h, 70);
    const before = Array.from(d);
    const r = lightLeak(d, w, h, p);
    if (p.key === "none") {
      assert.equal(r.touched, false);
      assert.deepEqual(Array.from(d), before);
    } else {
      assert.equal(r.touched, true, p.key);
      assert.ok(d.some((v, i) => i % 4 !== 3 && v !== before[i]), `${p.key} 没有改变像素`);
    }
  }
});

test("预设给的是副本，改了不影响下一次", () => {
  const a = presetOf("edge");
  a.amount = 99;
  assert.equal(presetOf("edge").amount, PRESETS.find((p) => p.key === "edge").amount);
  assert.equal(presetOf("nope"), null);
});

test("1×1 与空缓冲不崩", () => {
  const d = makeImage(1, 1, 100);
  const r = lightLeak(d, 1, 1, { amount: 100, angle: 0, spread: 60 });
  assert.equal(typeof r.touched, "boolean");
  // 单像素画的中心正好在光源的衰减范围内，会被提亮一点，这里只要求别抛异常、值域合法
  assert.ok(r.peak >= 0 && r.peak <= 1);
  assert.equal(lightLeak(new Uint8ClampedArray(0), 0, 0, { amount: 100 }).touched, false);
});

test("峰值是几何强度，与强度滑杆无关；整幅平均亮度才随强度单调", () => {
  const w = 60;
  const h = 40;
  const runs = [10, 40, 70, 100].map((amount) => {
    const d = makeImage(w, h, 40);
    const r = lightLeak(d, w, h, { amount, angle: 0, spread: 60, warmth: 0.5, seed: 7 });
    let sum = 0;
    for (let i = 0; i < w * h; i++) sum += d[i * 4];
    return { amount, peak: r.peak, avg: sum / (w * h) };
  });
  for (const r of runs) {
    assert.ok(r.peak >= 0 && r.peak <= 1);
    // 几何形状没变，峰值就该是同一个数
    assert.ok(Math.abs(r.peak - runs[0].peak) < 1e-9, `amount=${r.amount} 的峰值变了`);
  }
  for (let i = 1; i < runs.length; i++) {
    assert.ok(runs[i].avg > runs[i - 1].avg, `${runs[i - 1].avg} → ${runs[i].avg}`);
  }
});

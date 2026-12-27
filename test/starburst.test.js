import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  MAX_SPIKES,
  MIN_SPIKES,
  PRESETS,
  anglesOf,
  isIdentity,
  normalize,
  presetOf,
  reachOf,
  starburst,
} from "../src/core/starburst.js";

const BACK = [18, 20, 26];

function canvas(w, h, dots = []) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = BACK[0];
    data[i * 4 + 1] = BACK[1];
    data[i * 4 + 2] = BACK[2];
    data[i * 4 + 3] = 255;
  }
  for (const [x, y, v] of dots) {
    const i = (y * w + x) * 4;
    data[i] = v;
    data[i + 1] = v;
    data[i + 2] = v;
  }
  return data;
}

const px = (d, w, x, y) => {
  const i = (y * w + x) * 4;
  return [d[i], d[i + 1], d[i + 2]];
};

const total = (d) => {
  let s = 0;
  for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2];
  return s;
};

test("默认不动", () => {
  assert.equal(isIdentity(DEFAULT), true);
  const d = canvas(60, 40, [[30, 20, 255]]);
  const before = total(d);
  const r = starburst(d, 60, 40, DEFAULT);
  assert.equal(r.touched, false);
  assert.equal(r.sources, 0);
  assert.equal(total(d), before);
});

test("强度 0 与长度 0 都不动", () => {
  const d = canvas(80, 60, [[40, 30, 255]]);
  const before = total(d);
  assert.equal(starburst(d, 80, 60, { amount: 0, length: 80 }).touched, false);
  assert.equal(starburst(d, 80, 60, { amount: 80, length: 0 }).touched, false);
  assert.equal(total(d), before);
  assert.equal(isIdentity({ amount: 50, length: 0 }), true);
});

test("参数夹回范围，坏值回落默认", () => {
  const o = normalize({ amount: 300, spikes: 99, length: -20, threshold: 10, rotate: -30 });
  assert.equal(o.amount, 100);
  assert.equal(o.spikes, MAX_SPIKES);
  assert.equal(o.length, 0);
  assert.equal(o.threshold, 40);
  assert.equal(o.rotate, 150); // -30 → 150
});

test("缺字段、空串、null 都回落默认而不是当成 0", () => {
  const o = normalize({ amount: null, spikes: "", length: undefined, threshold: "abc" });
  assert.equal(o.amount, DEFAULT.amount);
  assert.equal(o.spikes, DEFAULT.spikes);
  assert.equal(o.length, DEFAULT.length);
  assert.equal(o.threshold, DEFAULT.threshold);
  assert.deepEqual(normalize(null), DEFAULT);
  assert.deepEqual(normalize(), DEFAULT);
});

test("五套预设都合法", () => {
  assert.equal(PRESETS.length, 5);
  for (const p of PRESETS) {
    const o = normalize(p);
    assert.ok(o.spikes >= MIN_SPIKES && o.spikes <= MAX_SPIKES, p.key);
    assert.ok(o.amount >= 0 && o.amount <= 100, p.key);
    assert.equal(presetOf(p.key).key, p.key);
  }
  assert.equal(presetOf("none").amount, 0);
  assert.equal(presetOf("不存在"), null);
});

test("芒长按短边折算，横竖一致", () => {
  // 同一张图横竖掉个个儿，芒一样长
  assert.equal(reachOf(50, 400, 300), reachOf(50, 300, 400));
  assert.ok(reachOf(100, 400, 300) > reachOf(50, 400, 300));
  assert.equal(reachOf(0, 400, 300), 0);
  // 图大一倍，芒也长一倍（这是「按短边折算」的直接结果）
  assert.equal(reachOf(50, 800, 600), reachOf(50, 400, 300) * 2);
});

test("芒的方向从 rotate 起均匀铺开", () => {
  const a = anglesOf(6, 0).map((v) => Math.round((v * 180) / Math.PI));
  assert.deepEqual(a, [0, 60, 120, 180, 240, 300]);
  const b = anglesOf(4, 45).map((v) => Math.round((v * 180) / Math.PI));
  assert.deepEqual(b, [45, 135, 225, 315]);
  assert.equal(anglesOf(1, 0).length, MIN_SPIKES); // 低于下限按 3 条
});

test("十字滤镜：上下左右都亮，斜对角不亮", () => {
  const w = 200;
  const h = 200;
  const d = canvas(w, h, [[100, 100, 255]]);
  starburst(d, w, h, { amount: 80, spikes: 4, length: 40, threshold: 70, rotate: 0 });
  const r = px(d, w, 130, 100);
  const l = px(d, w, 70, 100);
  const u = px(d, w, 100, 70);
  const dn = px(d, w, 100, 130);
  assert.equal(r[0], l[0]); // 左右对称
  assert.equal(u[0], dn[0]); // 上下对称
  assert.ok(r[0] > BACK[0] + 40, "右边应该有芒");
  assert.deepEqual(px(d, w, 121, 79), BACK); // 45 度方向没有
});

test("芒是两头都射出去的", () => {
  const w = 200;
  const h = 200;
  const d = canvas(w, h, [[100, 100, 255]]);
  starburst(d, w, h, { amount: 80, spikes: 3, length: 60, threshold: 70, rotate: 0 });
  assert.ok(px(d, w, 150, 100)[0] > BACK[0] + 30, "正向");
  assert.ok(px(d, w, 50, 100)[0] > BACK[0] + 30, "反向");
});

test("芒根最亮，越远越淡", () => {
  const w = 240;
  const h = 240;
  const d = canvas(w, h, [[120, 120, 255]]);
  starburst(d, w, h, { amount: 85, spikes: 3, length: 55, threshold: 70, rotate: 0 });
  const far = px(d, w, 200, 120)[0];
  const mid = px(d, w, 160, 120)[0];
  const near = px(d, w, 140, 120)[0];
  assert.ok(near > mid || near === 255, `near ${near} mid ${mid}`);
  assert.ok(mid > far, `mid ${mid} far ${far}`);
});

test("条数越多，竖直方向上覆盖越宽", () => {
  const w = 240;
  const h = 240;
  const a = canvas(w, h, [[120, 120, 255]]);
  const b = canvas(w, h, [[120, 120, 255]]);
  starburst(a, w, h, { amount: 80, spikes: 3, length: 60, threshold: 70, rotate: 0 });
  starburst(b, w, h, { amount: 80, spikes: 12, length: 60, threshold: 70, rotate: 0 });
  let ca = 0;
  let cb = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (px(a, w, x, y)[0] > BACK[0]) ca++;
      if (px(b, w, x, y)[0] > BACK[0]) cb++;
    }
  }
  assert.ok(cb > ca, `12 条 ${cb} 应多于 3 条 ${ca}`);
});

test("阈值高到没有亮点就什么都不做", () => {
  const d = canvas(120, 90, [[60, 45, 90]]); // 90 亮度
  const r = starburst(d, 120, 90, { amount: 80, threshold: 90 });
  assert.equal(r.touched, false);
  assert.equal(r.sources, 0);
});

test("四个分散的亮点都要甩芒，而不是只甩一个", () => {
  const w = 400;
  const h = 300;
  const d = canvas(w, h, [
    [80, 80, 255],
    [320, 80, 255],
    [80, 220, 255],
    [320, 220, 255],
  ]);
  const r = starburst(d, w, h, { amount: 60, threshold: 70 });
  assert.equal(r.sources, 4);
  // 四个亮点各自往右都有芒
  for (const [x, y] of [[80, 80], [320, 80], [80, 220], [320, 220]]) {
    if (x + 40 < w) assert.ok(px(d, w, x + 40, y)[0] > BACK[0] + 5, `(${x},${y}) 右侧应有芒`);
  }
});

test("整片纯亮天空不甩芒", () => {
  const w = 80;
  const h = 60;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = 250;
    data[i * 4 + 1] = 250;
    data[i * 4 + 2] = 252;
    data[i * 4 + 3] = 255;
  }
  const r = starburst(data, w, h, { amount: 90, threshold: 70 });
  assert.equal(r.touched, false);
  assert.equal(r.sources, 0);
});

test("平坦亮区里有一个真亮点：只算它一个", () => {
  const w = 80;
  const h = 60;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = 200;
    data[i * 4 + 1] = 200;
    data[i * 4 + 2] = 200;
    data[i * 4 + 3] = 255;
  }
  const i = (30 * w + 40) * 4;
  data[i] = 255;
  data[i + 1] = 255;
  data[i + 2] = 255;
  const r = starburst(data, w, h, { amount: 80, threshold: 70 });
  assert.equal(r.sources, 1);
});

test("透明像素不参与，也不会被染色", () => {
  const w = 120;
  const h = 120;
  const d = canvas(w, h, [[60, 60, 255]]);
  for (let y = 0; y < h; y++) {
    const i = (y * w + 30) * 4;
    d[i + 3] = 0; // 竖着一整列透明
  }
  starburst(d, w, h, { amount: 90, spikes: 3, length: 60, threshold: 70, rotate: 0 });
  for (let y = 0; y < h; y++) {
    const i = (y * w + 30) * 4;
    assert.equal(d[i + 3], 0);
    assert.equal(d[i], BACK[0], "透明像素的颜色不该被改");
  }
});

test("零尺寸与空图不崩", () => {
  const d = new Uint8ClampedArray(4);
  const r = starburst(d, 0, 0, { amount: 80 });
  assert.equal(r.touched, false);
  const r2 = starburst(new Uint8ClampedArray(0), 1, 1, { amount: 80 });
  assert.equal(r2.touched, false);
});

test("同参数跑两遍结果一致", () => {
  const a = canvas(160, 120, [[80, 60, 255], [40, 30, 200]]);
  const b = new Uint8ClampedArray(a);
  const opt = { amount: 70, spikes: 5, length: 50, threshold: 75, rotate: 11 };
  starburst(a, 160, 120, opt);
  starburst(b, 160, 120, opt);
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("半强度比全强度暗", () => {
  const full = canvas(160, 120, [[80, 60, 255]]);
  const half = canvas(160, 120, [[80, 60, 255]]);
  const base = total(full);
  starburst(full, 160, 120, { amount: 100, spikes: 4, length: 50, threshold: 70 });
  starburst(half, 160, 120, { amount: 50, spikes: 4, length: 50, threshold: 70 });
  assert.ok(total(full) - base > total(half) - base);
});

test("芒不会超过 255", () => {
  const d = canvas(120, 120, [[60, 60, 255]]);
  starburst(d, 120, 120, { amount: 100, spikes: 6, length: 100, threshold: 70 });
  for (let i = 0; i < d.length; i += 4) {
    assert.ok(d[i] <= 255 && d[i + 1] <= 255 && d[i + 2] <= 255);
  }
});

test("返回值带 sources 与 reach", () => {
  const d = canvas(400, 300, [[200, 150, 255]]);
  const r = starburst(d, 400, 300, { amount: 60, spikes: 4, length: 50, threshold: 70 });
  assert.equal(r.touched, true);
  assert.equal(r.sources, 1);
  assert.equal(r.reach, Math.round(reachOf(50, 400, 300)));
});

test("一整块 3×3 的高光也要甩芒，且从高光中心射出来", () => {
  // 「必须比四邻都亮」会把实心平台整片排除，一条芒都甩不出来 —— 这正是浏览器里
  // 主画布怎么点都不变的原因。真照片里的高光几乎都不是单像素，是一小片。
  const w = 200;
  const h = 200;
  const d = canvas(w, h);
  for (let y = -1; y <= 1; y++) {
    for (let x = -1; x <= 1; x++) {
      const i = ((100 + y) * w + (100 + x)) * 4;
      d[i] = d[i + 1] = d[i + 2] = 255;
    }
  }
  const r = starburst(d, w, h, { amount: 100, spikes: 4, length: 60, threshold: 60, rotate: 0 });
  assert.equal(r.sources, 1); // 九格只算一个亮点
  // 芒从 (100,100) 往左右射，离开高光之后仍然比背景亮
  assert.ok(px(d, w, 130, 100)[0] > BACK[0] + 20, "向右");
  assert.ok(px(d, w, 70, 100)[0] > BACK[0] + 20, "向左");
  assert.ok(px(d, w, 100, 130)[0] > BACK[0] + 20, "向下");
  // 高光平台上下左右对称
  assert.equal(px(d, w, 130, 100)[0], px(d, w, 70, 100)[0]);
});

test("一大片亮天空压着暗地面，不算高光", () => {
  const w = 160;
  const h = 120;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const v = y < h / 2 ? 250 : 90;
      data[i] = data[i + 1] = data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  const r = starburst(data, w, h, { amount: 80, spikes: 4, length: 50, threshold: 70 });
  assert.equal(r.touched, false);
  assert.equal(r.sources, 0);
});

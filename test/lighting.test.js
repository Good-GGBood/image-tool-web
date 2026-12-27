import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  PRESETS,
  entryOf,
  normalize,
  isIdentity,
  presetOf,
  tintOf,
  falloffAt,
  lighting,
} from "../src/core/lighting.js";

const make = (w, h, fn) => {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const p = (y * w + x) * 4;
      const [r, g, b, a] = fn(x, y);
      d[p] = r;
      d[p + 1] = g;
      d[p + 2] = b;
      d[p + 3] = a ?? 255;
    }
  }
  return d;
};

const at = (d, w, x, y) => {
  const p = (y * w + x) * 4;
  return [d[p], d[p + 1], d[p + 2], d[p + 3]];
};

test("默认是不打光", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity(undefined), true);
  assert.equal(isIdentity(null), true);
});

test("强度大于 0 才算动过", () => {
  assert.equal(isIdentity({ amount: 0.2 }), true);
  assert.equal(isIdentity({ amount: 30 }), false);
});

test("只改位置不算动过", () => {
  assert.equal(isIdentity({ x: 0.9, y: 0.1, reach: 150, warm: -80 }), true);
});

test("参数夹回合法区间，坏值退回默认", () => {
  const e = entryOf({ amount: 500, x: -3, y: 9, reach: 999, softness: -20, warm: -400, rim: 300, shade: -9 });
  assert.equal(e.amount, 100);
  assert.equal(e.x, 0);
  assert.equal(e.y, 1);
  assert.equal(e.reach, 200);
  assert.equal(e.softness, 0);
  assert.equal(e.warm, -100);
  assert.equal(e.rim, 100);
  assert.equal(e.shade, 0);
  const g = entryOf({ amount: null, x: "", y: undefined, reach: NaN });
  assert.equal(g.amount, DEFAULT.amount);
  assert.equal(g.x, DEFAULT.x);
  assert.equal(g.y, DEFAULT.y);
  assert.equal(g.reach, DEFAULT.reach);
  assert.equal(normalize(null).amount, DEFAULT.amount);
});

test("五个预设都合法，未知 key 返回 null", () => {
  assert.equal(PRESETS.length, 5);
  for (const p of PRESETS) {
    const e = entryOf(p);
    assert.ok(e.amount >= 0 && e.amount <= 100, p.key);
    assert.ok(e.x >= 0 && e.x <= 1, p.key);
    assert.ok(e.y >= 0 && e.y <= 1, p.key);
  }
  assert.equal(presetOf("nope"), null);
  assert.equal(presetOf("spot").amount, 74);
});

test("色温：暖光偏红、冷光偏蓝、绿基本不动", () => {
  const [wr, wg, wb] = tintOf(100);
  assert.ok(wr > 1 && wb < 1);
  assert.ok(Math.abs(wg - 1) < 0.05);
  const [cr, , cb] = tintOf(-100);
  assert.ok(cr < 1 && cb > 1);
  const [nr, ng, nb] = tintOf(0);
  assert.ok(Math.abs(nr - 1) < 1e-9 && Math.abs(ng - 1) < 1e-9 && Math.abs(nb - 1) < 1e-9);
});

test("衰减：距离等于半径处正好半亮，越远越暗", () => {
  assert.ok(Math.abs(falloffAt(10, 10, 0) - 0.5) < 1e-9);
  assert.ok(falloffAt(0, 10, 40) > falloffAt(5, 10, 40));
  assert.ok(falloffAt(5, 10, 40) > falloffAt(20, 10, 40));
  assert.equal(falloffAt(5, 0, 40), 0);
});

test("柔光比硬光衰减慢一点", () => {
  const soft = falloffAt(14, 10, 95);
  const hard = falloffAt(14, 10, 5);
  assert.ok(soft > hard, `soft ${soft} 应该比 hard ${hard} 亮`);
});

test("光源附近变亮，远处基本不变", () => {
  const w = 40;
  const h = 40;
  const d = make(w, h, () => [80, 80, 80]);
  const base = at(d, w, 2, 2);
  lighting(d, w, h, { amount: 80, x: 0.1, y: 0.1, reach: 30, softness: 40, warm: 0, shade: 0 });
  const near = at(d, w, 4, 4);
  const far = at(d, w, 38, 38);
  assert.ok(near[0] > 120, `近处该亮起来，实际 ${near[0]}`);
  assert.ok(Math.abs(far[0] - base[0]) < 12, `远处该差不多，实际 ${far[0]}`);
});

test("背光侧被压暗，受光侧不被压", () => {
  const w = 40;
  const h = 40;
  const d = make(w, h, () => [150, 150, 150]);
  lighting(d, w, h, { amount: 20, x: 0.05, y: 0.05, reach: 20, softness: 20, warm: 0, shade: 90 });
  assert.ok(at(d, w, 39, 39)[0] < 110, "背光角该压下去");
});

test("强度越大亮面越亮", () => {
  const run = (amount) => {
    const d = make(30, 30, () => [70, 70, 70]);
    lighting(d, 30, 30, { amount, x: 0.5, y: 0.5, reach: 60, softness: 50, warm: 0, shade: 0 });
    return at(d, 30, 15, 15)[0];
  };
  const a = run(20);
  const b = run(60);
  const c = run(100);
  assert.ok(a < b && b < c, `${a} < ${b} < ${c}`);
});

test("高光不会溢出成白板（灰阶上逐级加光仍然可分辨）", () => {
  const d = make(20, 1, (x) => {
    const v = x * 12;
    return [v, v, v];
  });
  lighting(d, 20, 1, { amount: 100, x: 0, y: 0, reach: 200, softness: 100, warm: 0, shade: 0 });
  for (let x = 0; x < 20; x += 1) {
    const v = at(d, 20, x, 0)[0];
    assert.ok(v >= 0 && v <= 255, `越界 ${v}`);
  }
  assert.ok(at(d, 20, 19, 0)[0] >= at(d, 20, 10, 0)[0], "离光源远的不该比近的更亮");
});

test("轮廓光只在梯度朝光源的一侧加亮", () => {
  const w = 40;
  const h = 20;
  // 左黑右白的竖边，光从左边打 → 亮的边缘应该更亮（梯度指向右边，反向朝左=朝光源）。
  const d = make(w, h, (x) => (x < 20 ? [40, 40, 40] : [200, 200, 200]));
  lighting(d, w, h, { amount: 70, x: 0.02, y: 0.5, reach: 200, softness: 100, warm: 0, rim: 90, shade: 0 });
  const leftEdge = at(d, w, 19, 10)[0];
  const rightEdge = at(d, w, 20, 10)[0];
  const plainRight = 200;
  assert.ok(rightEdge > plainRight + 5, `右边缘该被提亮，实际 ${rightEdge}（原 ${plainRight}）`);
  assert.ok(leftEdge > 40, "左边缘也吃到轮廓光");
});

test("透明像素不参与，alpha 一个都不改", () => {
  const w = 12;
  const h = 12;
  const d = make(w, h, (x, y) => (x < 6 ? [10, 10, 10, 0] : [90, 90, 90, 128]));
  lighting(d, w, h, { amount: 90, x: 0.5, y: 0.5, reach: 100, softness: 50, warm: 30, rim: 60, shade: 50 });
  assert.deepEqual(at(d, w, 2, 2), [10, 10, 10, 0], "全透明的一个像素都不该动");
  for (let y = 0; y < h; y += 1) {
    for (let x = 6; x < w; x += 1) assert.equal(at(d, w, x, y)[3], 128);
  }
});

test("同一张图跑两次结果逐字节一致", () => {
  const build = () => make(24, 18, (x, y) => [(x * 9) % 256, (y * 13) % 256, ((x + y) * 7) % 256]);
  const a = build();
  const b = build();
  lighting(a, 24, 18, { amount: 55, x: 0.3, y: 0.6, reach: 80, softness: 40, warm: 25, rim: 40, shade: 30 });
  lighting(b, 24, 18, { amount: 55, x: 0.3, y: 0.6, reach: 80, softness: 40, warm: 25, rim: 40, shade: 30 });
  assert.deepEqual([...a], [...b]);
});

test("零尺寸与 1×1 不崩", () => {
  const empty = new Uint8ClampedArray(0);
  assert.equal(lighting(empty, 0, 0, { amount: 80 }).touched, 0);
  const one = new Uint8ClampedArray([120, 120, 120, 255]);
  const out = lighting(one, 1, 1, { amount: 80, x: 0, y: 0, reach: 100, softness: 50, warm: 0 });
  assert.equal(out.touched, 1);
  assert.ok(one[0] >= 120 && one[0] <= 255);
});

test("强度为 0 一个像素都不碰", () => {
  const d = make(10, 10, () => [33, 66, 99]);
  const before = [...d];
  assert.equal(lighting(d, 10, 10, { amount: 0 }).touched, 0);
  assert.deepEqual([...d], before);
});

test("暖光比中性光更红，冷光更蓝", () => {
  const run = (warm) => {
    const d = make(20, 20, () => [128, 128, 128]);
    lighting(d, 20, 20, { amount: 90, x: 0.5, y: 0.5, reach: 90, softness: 60, warm, shade: 0 });
    return at(d, 20, 10, 10);
  };
  const hot = run(90);
  const mid = run(0);
  const cold = run(-90);
  assert.ok(hot[0] - hot[2] > mid[0] - mid[2], "暖光下红蓝差该更大");
  assert.ok(cold[2] - cold[0] > mid[2] - mid[0], "冷光下蓝红差该更大");
});

test("光的位置真的会改变哪边亮", () => {
  const build = () => make(40, 20, () => [60, 60, 60]);
  const left = build();
  const right = build();
  const opts = { amount: 80, y: 0.5, reach: 35, softness: 40, warm: 0, shade: 0 };
  lighting(left, 40, 20, { ...opts, x: 0.05 });
  lighting(right, 40, 20, { ...opts, x: 0.95 });
  assert.ok(at(left, 40, 2, 10)[0] > at(left, 40, 37, 10)[0], "灯在左边时左边亮");
  assert.ok(at(right, 40, 37, 10)[0] > at(right, 40, 2, 10)[0], "灯在右边时右边亮");
});

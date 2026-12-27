import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MIN_RADIUS,
  MAX_RADIUS,
  normalize,
  isIdentity,
  kuwahara,
} from "../src/core/oilpaint.js";

function makeImage(width, height, fn) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const [r, g, b, a] = fn(x, y);
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = a === undefined ? 255 : a;
    }
  }
  return data;
}

const px = (data, w, x, y) => {
  const p = (y * w + x) * 4;
  return [data[p], data[p + 1], data[p + 2], data[p + 3]];
};

function diffCount(a, b) {
  let n = 0;
  let mx = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (d) n++;
    if (d > mx) mx = d;
  }
  return { n, mx };
}

test("默认不动像素", () => {
  const src = makeImage(24, 24, (x, y) => [x * 8, y * 8, 128]);
  const data = new Uint8ClampedArray(src);
  const out = kuwahara(data, 24, 24, DEFAULT);
  assert.equal(out.touched, false);
  assert.equal(diffCount(src, data).n, 0);
});

test("半径夹在 0–MAX_RADIUS 并取整", () => {
  assert.equal(normalize({ radius: 99 }).radius, MAX_RADIUS);
  assert.equal(normalize({ radius: -5 }).radius, 0);
  assert.equal(normalize({ radius: 3.7 }).radius, 4);
});

test("强度夹在 0–100", () => {
  assert.equal(normalize({ strength: 999 }).strength, 100);
  assert.equal(normalize({ strength: -1 }).strength, 0);
});

test("缺字段与坏值都回落默认，不当成 0", () => {
  const base = { radius: 0, strength: 100 };
  assert.deepEqual(normalize({}), base);
  assert.deepEqual(normalize(null), base);
  assert.deepEqual(normalize(undefined), base);
  assert.deepEqual(normalize({ radius: null, strength: "" }), base);
  assert.deepEqual(normalize({ radius: "abc", strength: "x" }), base);
  assert.equal(normalize({}).radius, 0);
});

test("isIdentity：半径小于 1 或强度 0 都算不动", () => {
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity({ radius: 0 }), true);
  assert.equal(isIdentity({ radius: MIN_RADIUS, strength: 0 }), true);
  assert.equal(isIdentity({ radius: MIN_RADIUS }), false);
});

test("纯色图一个像素都不变（四块方差都是 0）", () => {
  const src = makeImage(20, 20, () => [90, 120, 160]);
  const data = new Uint8ClampedArray(src);
  const out = kuwahara(data, 20, 20, { radius: 4 });
  assert.equal(out.touched, true);
  assert.equal(diffCount(src, data).n, 0);
});

test("硬边界在两侧被抹平、边界位置尽量不动", () => {
  // 左半 40、右半 200 的竖条：笔触把各自一侧抹成纯色，边界剩一条反而是硬的
  const W = 40;
  const H = 20;
  const src = makeImage(W, H, (x) => (x < 20 ? [40, 40, 40] : [200, 200, 200]));
  const data = new Uint8ClampedArray(src);
  kuwahara(data, W, H, { radius: 3 });
  // 远离边界的地方应该更"纯"
  assert.deepEqual(px(data, W, 5, 10).slice(0, 3), [40, 40, 40]);
  assert.deepEqual(px(data, W, 34, 10).slice(0, 3), [200, 200, 200]);
  // 边界两侧仍然分得开（没被糊成一片中灰）
  assert.ok(px(data, W, 19, 10)[0] < 80);
  assert.ok(px(data, W, 20, 10)[0] > 160);
});

test("沿边界的噪声被抹掉，同一块内的值趋同", () => {
  // 左半绿、右半红，各自带一点噪点
  const W = 30;
  const H = 30;
  const src = makeImage(W, H, (x, y) => {
    const n = ((x * 37 + y * 91) % 21) - 10;
    return x < 15 ? [20 + n, 120, 20] : [200, 20 + n, 20];
  });
  const data = new Uint8ClampedArray(src);
  kuwahara(data, W, H, { radius: 2 });
  const spread = (x0, x1) => {
    let lo = 255;
    let hi = 0;
    for (let y = 6; y < 24; y++) {
      for (let x = x0; x < x1; x++) {
        const v = px(data, W, x, y)[0];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    return hi - lo;
  };
  const before = (() => {
    let lo = 255;
    let hi = 0;
    for (let y = 6; y < 24; y++) {
      for (let x = 2; x < 13; x++) {
        const v = px(src, W, x, y)[0];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    return hi - lo;
  })();
  assert.ok(before >= 15);
  assert.ok(spread(2, 13) < before / 2);
});

test("强度 50 时结果是原样与满强度的一半", () => {
  const W = 24;
  const H = 24;
  const mk = () => makeImage(W, H, (x, y) => (((x >> 2) + (y >> 2)) % 2 ? [30, 30, 30] : [220, 220, 220]));
  const full = mk();
  const half = mk();
  kuwahara(full, W, H, { radius: 3, strength: 100 });
  kuwahara(half, W, H, { radius: 3, strength: 50 });
  const src = mk();
  for (const [x, y] of [[10, 10], [3, 17], [20, 5]]) {
    const a = px(src, W, x, y)[0];
    const f = px(full, W, x, y)[0];
    const h = px(half, W, x, y)[0];
    assert.ok(Math.abs(h - (a + (f - a) / 2)) <= 1.01, `像素 (${x},${y}) 半强度 ${h} 应介于 ${a} 与 ${f} 之间`);
  }
});

test("读写分离：结果不依赖像素访问顺序", () => {
  // 若原地读已刷过的像素，左右两侧的笔触会互相串联、越刷越偏。
  // 这里对比两次独立运行（同一输入）确保可复现，并检查中灰块没有被拖向邻居。
  const W = 32;
  const H = 32;
  const make = () => makeImage(W, H, (x, y) => (x < 16 ? [30, 60, 90] : [210, 180, 150]));
  const a = make();
  const b = make();
  const r1 = kuwahara(a, W, H, { radius: 5 });
  const r2 = kuwahara(b, W, H, { radius: 5 });
  assert.deepEqual(r1, r2);
  assert.equal(diffCount(a, b).n, 0);
  // 深色块深处不会被拉到浅色块的颜色
  const deep = px(a, W, 2, 16);
  assert.ok(deep[0] < 60, `深色块深处应是原色，实得 ${deep}`);
});

test("全透明像素不动", () => {
  const W = 16;
  const H = 16;
  const src = makeImage(W, H, (x, y) => (y < 8 ? [200, 100, 50, 0] : [20, 40, 60, 255]));
  const data = new Uint8ClampedArray(src);
  kuwahara(data, W, H, { radius: 3 });
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < W; x++) {
      assert.deepEqual(px(data, W, x, y), [200, 100, 50, 0]);
    }
  }
});

test("alpha 一律不改", () => {
  const W = 20;
  const H = 20;
  const src = makeImage(W, H, (x) => [x * 10, 100, 100, 255]);
  const data = new Uint8ClampedArray(src);
  kuwahara(data, W, H, { radius: 3 });
  for (let i = 3; i < data.length; i += 4) assert.equal(data[i], 255);
});

test("半径越大块内越平（区域内的方差下降）", () => {
  // 左右两块各带随机噪点：统计左侧深处一块矩形里的方差。
  // 不能用周期性图案测 —— Kuwahara 在周期纹理上选哪一块随时可能换，统计上不稳。
  const W = 64;
  const H = 64;
  const make = () =>
    makeImage(W, H, (x, y) => {
      const n = ((x * 37 + y * 91) % 41) - 20;
      const v = x < 32 ? 100 + n : 200 + n;
      return [v, v, v];
    });
  const varIn = (data) => {
    let s = 0;
    let q = 0;
    let n = 0;
    for (let y = 8; y < 56; y++) {
      for (let x = 4; x < 28; x++) {
        const v = px(data, W, x, y)[0];
        s += v;
        q += v * v;
        n++;
      }
    }
    const mu = s / n;
    return q / n - mu * mu;
  };
  const before = varIn(make());
  const small = make();
  const big = make();
  kuwahara(small, W, H, { radius: 1 });
  kuwahara(big, W, H, { radius: 6 });
  assert.ok(before > 100, `原图方差应明显大于 0，实得 ${before}`);
  assert.ok(varIn(small) < before * 0.6, `半径 1 应已抹掉近半噪声，实得 ${varIn(small)} vs ${before}`);
  assert.ok(varIn(big) < varIn(small), `半径 6 的残余方差 ${varIn(big)} 应小于半径 1 的 ${varIn(small)}`);
});

test("1×1 与零尺寸不崩", () => {
  const one = new Uint8ClampedArray([10, 20, 30, 255]);
  const out = kuwahara(one, 1, 1, { radius: 3 });
  assert.equal(out.touched, true);
  assert.deepEqual([...one], [10, 20, 30, 255]);
  const zero = kuwahara(new Uint8ClampedArray(0), 0, 0, { radius: 3 });
  assert.equal(zero.touched, false);
});

test("返回实际生效的半径", () => {
  const data = makeImage(10, 10, () => [100, 100, 100]);
  assert.equal(kuwahara(data, 10, 10, { radius: 6 }).radius, 6);
  assert.equal(kuwahara(data, 10, 10, { radius: 0 }).radius, 0);
});

test("同一输入可复现", () => {
  const mk = () => makeImage(24, 24, (x, y) => [x * 9 % 255, y * 9 % 255, 128]);
  const a = mk();
  const b = mk();
  kuwahara(a, 24, 24, { radius: 3, strength: 80 });
  kuwahara(b, 24, 24, { radius: 3, strength: 80 });
  assert.equal(diffCount(a, b).n, 0);
});

test("角上窗口被截短也不出错（不补零）", () => {
  // 全白图：补零会在四角拉出暗块
  const W = 12;
  const H = 12;
  const src = makeImage(W, H, () => [255, 255, 255]);
  const data = new Uint8ClampedArray(src);
  kuwahara(data, W, H, { radius: 5 });
  for (const [x, y] of [[0, 0], [11, 0], [0, 11], [11, 11]]) {
    assert.deepEqual(px(data, W, x, y).slice(0, 3), [255, 255, 255]);
  }
});

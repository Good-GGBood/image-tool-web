import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MAX_RADIUS,
  MIN_RADIUS,
  normalize,
  isIdentity,
  brightPass,
  blurAxis,
  blurRounds,
  glow,
} from "../src/core/glow.js";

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

function pixel(data, width, x, y) {
  const p = (y * width + x) * 4;
  return [data[p], data[p + 1], data[p + 2], data[p + 3]];
}

/** 朴素盒式模糊，用来验证滑动窗口版本 */
function naiveBlur(src, width, height, radius, horizontal) {
  const out = new Uint8ClampedArray(src.length);
  const span = radius * 2 + 1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      let s0 = 0;
      let s1 = 0;
      let s2 = 0;
      for (let k = -radius; k <= radius; k++) {
        const sx = horizontal ? Math.min(width - 1, Math.max(0, x + k)) : x;
        const sy = horizontal ? y : Math.min(height - 1, Math.max(0, y + k));
        const q = (sy * width + sx) * 4;
        s0 += src[q];
        s1 += src[q + 1];
        s2 += src[q + 2];
      }
      out[p] = s0 / span;
      out[p + 1] = s1 / span;
      out[p + 2] = s2 / span;
      out[p + 3] = src[p + 3];
    }
  }
  return out;
}

test("默认参数是不动", () => {
  assert.equal(DEFAULT.strength, 0);
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity({ strength: 0 }), true);
  assert.equal(isIdentity({ strength: 0.001 }), true);
  assert.equal(isIdentity({ strength: 40 }), false);
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity(undefined), true);
});

test("参数夹回范围，缺值回落默认", () => {
  assert.deepEqual(normalize({}), DEFAULT);
  assert.deepEqual(normalize(null), DEFAULT);
  assert.deepEqual(normalize("x"), DEFAULT);
  assert.equal(normalize({ strength: -20 }).strength, 0);
  assert.equal(normalize({ strength: 500 }).strength, 100);
  assert.equal(normalize({ radius: 0 }).radius, MIN_RADIUS);
  assert.equal(normalize({ radius: 999 }).radius, MAX_RADIUS);
  assert.equal(normalize({ radius: 12.6 }).radius, 13);
  assert.equal(normalize({ threshold: -1 }).threshold, 0);
  assert.equal(normalize({ threshold: 2 }).threshold, 1);
  // 空字符串与 null 不能变成 0 —— 那会把 radius 夹成最小值
  assert.equal(normalize({ radius: null }).radius, DEFAULT.radius);
  assert.equal(normalize({ radius: "" }).radius, DEFAULT.radius);
  assert.equal(normalize({ threshold: "" }).threshold, DEFAULT.threshold);
  assert.equal(normalize({ strength: "abc" }).strength, DEFAULT.strength);
});

test("亮部提取只留亮的部分，暗部清零", () => {
  const data = makeImage(4, 1, (x) => {
    const v = x * 80;
    return [v, v, v];
  });
  const out = brightPass(data, 4, 1, 0.5);
  // 0 与 80 的亮度都低于 0.5，被清掉
  assert.equal(pixel(out, 4, 0, 0)[0], 0);
  assert.equal(pixel(out, 4, 1, 0)[0], 0);
  // 160/255 ≈ 0.627，超出 0.5 的比例是 0.255，软膝后保留约 1/4.
   assert.ok(pixel(out, 4, 2, 0)[0] > 0);
  assert.ok(pixel(out, 4, 3, 0)[0] > pixel(out, 4, 2, 0)[0]);
  // 亮的保留得更多，但绝不超过原值
  for (let x = 0; x < 4; x++) {
    assert.ok(pixel(out, 4, x, 0)[0] <= pixel(data, 4, x, 0)[0]);
  }
});

test("亮部提取不碰透明像素", () => {
  const data = makeImage(2, 1, (x) => (x === 0 ? [255, 255, 255, 0] : [255, 255, 255, 255]));
  const out = brightPass(data, 2, 1, 0.2);
  assert.equal(pixel(out, 2, 0, 0)[3], 0);
  assert.equal(pixel(out, 2, 0, 0)[0], 0);
  assert.ok(pixel(out, 2, 1, 0)[0] > 0);
});

test("阈值 0 时整幅图都参与", () => {
  const data = makeImage(3, 1, (x) => {
    const v = 40 + x * 20;
    return [v, v, v];
  });
  const out = brightPass(data, 3, 1, 0);
  for (let x = 0; x < 3; x++) {
    assert.ok(pixel(out, 3, x, 0)[0] > 0);
  }
});

test("滑动窗口模糊与朴素实现逐像素一致（横向）", () => {
  const w = 23;
  const h = 5;
  const src = makeImage(w, h, (x, y) => [(x * 11 + y * 7) % 256, (x * 5 + y * 13) % 256, (x * 3) % 256]);
  for (const r of [1, 2, 3, 7, 40]) {
    const fast = new Uint8ClampedArray(src.length);
    const slow = naiveBlur(src, w, h, r, true);
    blurAxis(src, fast, w, h, r, true);
    for (let i = 0; i < src.length; i++) {
      if (i % 4 === 3) continue;
      assert.ok(Math.abs(fast[i] - slow[i]) <= 1, `半径 ${r} 第 ${i} 项：${fast[i]} vs ${slow[i]}`);
    }
  }
});

test("滑动窗口模糊与朴素实现逐像素一致（纵向）", () => {
  const w = 7;
  const h = 19;
  const src = makeImage(w, h, (x, y) => [(x * 3 + y * 17) % 256, (y * 9) % 256, (x * 21) % 256]);
  for (const r of [1, 4, 9, 30]) {
    const fast = new Uint8ClampedArray(src.length);
    const slow = naiveBlur(src, w, h, r, false);
    blurAxis(src, fast, w, h, r, false);
    for (let i = 0; i < src.length; i++) {
      if (i % 4 === 3) continue;
      assert.ok(Math.abs(fast[i] - slow[i]) <= 1, `半径 ${r} 第 ${i} 项：${fast[i]} vs ${slow[i]}`);
    }
  }
});

test("模糊保留 alpha，且边缘不因补零变暗", () => {
  const data = makeImage(9, 9, () => [200, 200, 200, 255]);
  const out = blurRounds(data, 9, 9, 2, 3);
  // 整幅同色，模糊后处处同色；如果边缘补零，角落会明显变暗
  for (const [x, y] of [[0, 0], [8, 0], [0, 8], [8, 8], [4, 4]]) {
    const [r, g, b, a] = pixel(out, 9, x, y);
    assert.ok(r >= 198, `(${x},${y}) 得到 ${r}`);
    assert.equal(g, r);
    assert.equal(b, r);
    assert.equal(a, 255);
  }
});

test("半径 0 时模糊不改变任何像素", () => {
  const data = makeImage(6, 6, (x, y) => [x * 30, y * 30, 100]);
  const out = blurRounds(data, 6, 6, 0, 3);
  for (let i = 0; i < data.length; i++) assert.equal(out[i], data[i]);
});

test("强度 0 完全不碰数据", () => {
  const data = makeImage(16, 16, (x, y) => [(x * 12) % 256, (y * 12) % 256, 128]);
  const copy = data.slice();
  const r = glow(data, 16, 16, { strength: 0, radius: 20, threshold: 0.4 });
  assert.equal(r.touched, false);
  assert.equal(r.meanDelta, 0);
  for (let i = 0; i < data.length; i++) assert.equal(data[i], copy[i]);
});

test("光晕只把像素变亮，不会变暗", () => {
  // 中间一个白点，四周全黑
  const data = makeImage(41, 41, (x, y) => (Math.hypot(x - 20, y - 20) < 3 ? [255, 255, 255] : [20, 20, 20]));
  const copy = data.slice();
  const r = glow(data, 41, 41, { strength: 100, radius: 60, threshold: 0.3 });
  assert.equal(r.touched, true);
  assert.ok(r.meanDelta > 0);
  for (let i = 0; i < data.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      assert.ok(data[i + c] >= copy[i + c], `第 ${i} 项通道 ${c} 变暗了：${copy[i + c]} → ${data[i + c]}`);
    }
  }
});

test("白块周围被照亮，远处几乎不变", () => {
  // 亮部要有一点面积：一个 2px 的点摊到 24px 半径里，能量被摊得看不清，
  // 这不是实现错，是物理上就这样 —— 所以这条用 20px 的白块。
  const data = makeImage(121, 121, (x, y) => (Math.abs(x - 60) < 10 && Math.abs(y - 60) < 10 ? [255, 255, 255] : [0, 0, 0]));
  glow(data, 121, 121, { strength: 100, radius: 30, threshold: 0.2 });
  const near = pixel(data, 121, 74, 60)[0];
  const far = pixel(data, 121, 0, 0)[0];
  assert.ok(near > 20, `近处应被照亮，实际 ${near}`);
  assert.ok(near > far, `近 ${near} 应比远 ${far} 亮`);
});

test("阈值越高，参与发光的像素越少", () => {
  const build = () => makeImage(31, 31, (x) => {
    const v = Math.round((x / 30) * 255);
    return [v, v, v];
  });
  const low = build();
  const high = build();
  const rLow = glow(low, 31, 31, { strength: 80, radius: 30, threshold: 0.1 });
  const rHigh = glow(high, 31, 31, { strength: 80, radius: 30, threshold: 0.9 });
  assert.ok(rLow.meanDelta > rHigh.meanDelta, `低阈值 ${rLow.meanDelta} 应大于高阈值 ${rHigh.meanDelta}`);
});

test("强度越大，总增亮越多", () => {
  const build = () => makeImage(21, 21, (x, y) => (x + y) % 2 === 0 ? [250, 250, 250] : [30, 30, 30]);
  const a = build();
  const b = build();
  const ra = glow(a, 21, 21, { strength: 30, radius: 40, threshold: 0.5 });
  const rb = glow(b, 21, 21, { strength: 90, radius: 40, threshold: 0.5 });
  assert.ok(rb.meanDelta > ra.meanDelta, `90 的增亮 ${rb.meanDelta} 应大于 30 的 ${ra.meanDelta}`);
});

test("透明像素不被点亮也不敢染上邻居的光", () => {
  const data = makeImage(21, 1, (x) => (x < 10 ? [255, 255, 255, 255] : [0, 0, 0, 0]));
  glow(data, 21, 1, { strength: 100, radius: 100, threshold: 0.2 });
  for (let x = 10; x < 21; x++) {
    assert.equal(pixel(data, 21, x, 0)[3], 0, `x=${x} 的 alpha 被改了`);
    assert.equal(pixel(data, 21, x, 0)[0], 0, `x=${x} 被点亮了`);
  }
});

test("1×1 与 0 尺寸不崩", () => {
  const one = new Uint8ClampedArray([255, 255, 255, 255]);
  const r = glow(one, 1, 1, { strength: 100, radius: 30, threshold: 0.2 });
  assert.equal(r.touched, true);
  const empty = new Uint8ClampedArray(0);
  const r2 = glow(empty, 0, 0, { strength: 100 });
  assert.equal(r2.touched, false);
});

test("实际半径按短边换算，横竖图一致", () => {
  const wide = glow(makeImage(400, 100, () => [255, 255, 255]), 400, 100, { strength: 50, radius: 20, threshold: 0.1 });
  const tall = glow(makeImage(100, 400, () => [255, 255, 255]), 100, 400, { strength: 50, radius: 20, threshold: 0.1 });
  assert.equal(wide.radiusPx, tall.radiusPx);
  assert.ok(wide.radiusPx >= 3);
});

test("纯黑图不产生光晕", () => {
  const data = makeImage(12, 12, () => [0, 0, 0]);
  const r = glow(data, 12, 12, { strength: 100, radius: 40, threshold: 0 });
  assert.equal(r.meanDelta, 0);
  assert.equal(r.touched, false);
});

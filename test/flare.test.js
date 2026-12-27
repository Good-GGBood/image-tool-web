import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  PRESETS,
  MIN_BLADES,
  MAX_BLADES,
  MAX_COUNT,
  normalize,
  isIdentity,
  presetOf,
  radiusOf,
  strideOf,
  findSource,
  polygonAt,
  ringAt,
  flare,
} from "../src/core/flare.js";

function make(w, h, f) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = f(x, y);
      const i = (y * w + x) * 4;
      d[i] = px[0];
      d[i + 1] = px[1];
      d[i + 2] = px[2];
      d[i + 3] = px[3] === undefined ? 255 : px[3];
    }
  }
  return d;
}

const px = (d, w, x, y) => {
  // 必须按 (y*w+x)*4 取：少乘 4 会把相邻通道当红读，得出「没变」这类假结论
  const i = (y * w + x) * 4;
  return [d[i], d[i + 1], d[i + 2], d[i + 3]];
};

function sum(d) {
  let s = 0;
  for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2];
  return s;
}

test("默认状态是恒等：amount 0 一点光都不叠", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity(null), true);
  const d = make(60, 40, () => [40, 50, 60]);
  const before = sum(d);
  const r = flare(d, 60, 40, DEFAULT);
  assert.equal(r.touched, false);
  assert.equal(sum(d), before);
});

test("参数夹回范围，坏值回落默认", () => {
  const n = normalize({
    amount: 155,
    size: -20,
    count: 99,
    halo: -5,
    blades: 42,
    threshold: 300,
  });
  assert.equal(n.amount, 100);
  assert.equal(n.size, 0);
  assert.equal(n.count, MAX_COUNT);
  assert.equal(n.halo, 0);
  assert.equal(n.blades, MAX_BLADES);
  assert.equal(n.threshold, 100);
  const bad = normalize({ amount: null, blades: "", count: undefined });
  assert.equal(bad.amount, DEFAULT.amount);
  assert.equal(bad.blades, DEFAULT.blades);
  assert.equal(bad.count, DEFAULT.count);
});

test("五个预设都合法，不叠那一档是恒等", () => {
  assert.equal(PRESETS.length, 5);
  for (const p of PRESETS) {
    const n = normalize(p);
    assert.equal(n.amount, p.amount);
    assert.equal(n.blades, p.blades);
    assert.equal(presetOf(p.key).key, p.key);
  }
  assert.equal(isIdentity(PRESETS[0]), true);
  assert.equal(isIdentity(PRESETS[1]), false);
  assert.equal(presetOf("nope"), null);
});

test("光斑半径按短边折算，横图竖图一样大", () => {
  assert.equal(radiusOf(46, 400, 300), radiusOf(46, 300, 400));
  assert.ok(radiusOf(100, 400, 300) > radiusOf(0, 400, 300));
  assert.equal(radiusOf(0, 400, 300), 0);
});

test("缩图步长按短边算，小图不缩", () => {
  assert.equal(strideOf(400, 300), 1);
  assert.equal(strideOf(960, 700), 1);
  assert.equal(strideOf(1400, 1200), 3);
  assert.equal(strideOf(4000, 3000), 6);
});

test("找光源：整幅最亮那一点，太暗就没有", () => {
  const d = make(80, 60, (x, y) => (Math.hypot(x - 20, y - 15) < 5 ? [255, 250, 240] : [40, 40, 40]));
  const s = findSource(d, 80, 60, 60);
  assert.ok(s);
  // 光源取的是「最亮那一小片」的重心，不是第一个最亮像素 ——
  // 取左上角那个点，整条鬼影会歪出去半个光斑
  assert.ok(Math.abs(s.x - 20) <= 1, `光源 x 应在 20 附近，实际 ${s.x}`);
  assert.ok(Math.abs(s.y - 15) <= 1, `光源 y 应在 15 附近，实际 ${s.y}`);
  assert.equal(findSource(d, 80, 60, 99), null, "亮度 250 的块过不了 99 这道线");
  assert.ok(findSource(d, 80, 60, 90), "同一个块在 90 这一档应该还能被认出来");
  const dark = make(40, 40, () => [30, 30, 30]);
  assert.equal(findSource(dark, 40, 40, 50), null);
});

test("找光源跳过透明像素", () => {
  const d = make(40, 40, (x, y) => (x < 20 ? [255, 255, 255, 0] : [80, 80, 80, 255]));
  const s = findSource(d, 40, 40, 0);
  assert.ok(s);
  assert.ok(s.x >= 20, "透明的高光不该被当成光源");
});

test("多边形覆盖：中心是 1，远处是 0，边缘有过渡", () => {
  assert.equal(polygonAt(0, 0, 20, 6, 0, 2), 1);
  assert.equal(polygonAt(200, 0, 20, 6, 0, 2), 0);
  const edge = polygonAt(20, 0, 20, 6, 0, 4);
  assert.ok(edge > 0 && edge < 1, `边界上应有一半左右的覆盖，实际 ${edge}`);
  // 同一个半径 r=22：0° 方向已经出界（边界就在 20），30° 方向还在里面（边界 20/cos30°=23.1）
  const along0 = polygonAt(22, 0, 20, 6, 0, 1);
  const along30 = polygonAt(22 * Math.cos(Math.PI / 6), 22 * Math.sin(Math.PI / 6), 20, 6, 0, 1);
  assert.equal(along0, 0);
  assert.ok(along30 > 0.9, `六边形顶点方向应仍在块内，实际 ${along30}`);
});

test("叶片越少形状越尖：顶点半径与内切半径的比值", () => {
  // ap 传的是「内切圆半径」：a=0 的方向正好贴着边，半径就是 ap；
  // a = seg/2 的方向是顶点，半径是 ap / cos(π/k)。
  // 所以「尖不尖」就是这两个半径的比值：三角是 2.0，九边形只有 1.06。
  const boundary = (blades, deg) => {
    const th = (deg * Math.PI) / 180;
    let lo = 0;
    let hi = 200;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (polygonAt(mid * Math.cos(th), mid * Math.sin(th), 18, blades, 0, 0.5) > 0.5) lo = mid;
      else hi = mid;
    }
    return lo;
  };
  const tri = boundary(3, 60) / boundary(3, 0);
  const nine = boundary(9, 20) / boundary(9, 0);
  assert.ok(Math.abs(tri - 2) < 0.06, `三角形顶点/内切应约 2.0，实际 ${tri.toFixed(3)}`);
  assert.ok(Math.abs(nine - 1.064) < 0.03, `九边形应约 1.064，实际 ${nine.toFixed(3)}`);
  assert.ok(tri > nine, "叶片越少越尖");
});

test("光环只在半径附近有值", () => {
  assert.equal(ringAt(0, 0, 30, 4), 0);
  assert.equal(ringAt(30, 0, 30, 4), 1);
  assert.ok(ringAt(32, 0, 30, 4) > 0 && ringAt(32, 0, 30, 4) < 1);
  assert.equal(ringAt(60, 0, 30, 4), 0);
});

test("叠一层光晕会让画面变亮，而且只亮在有光源的时候", () => {
  const d = make(120, 90, (x, y) => (Math.hypot(x - 30, y - 25) < 6 ? [255, 255, 255] : [30, 30, 30]));
  const before = sum(d);
  const r = flare(d, 120, 90, { amount: 70, size: 60, count: 4, halo: 50, blades: 6, threshold: 60 });
  assert.equal(r.touched, true);
  assert.ok(sum(d) > before, "光晕是加光，总和只能变大");
  assert.ok(px(d, 120, 30, 25)[0] >= 250, "光源本身不该被压暗");
});

test("雾只加不减：暗部被抬起来，但不会超过原亮度太多", () => {
  const d = make(100, 100, (x, y) => (Math.hypot(x - 10, y - 10) < 4 ? [255, 255, 255] : [20, 20, 20]));
  flare(d, 100, 100, { amount: 100, size: 30, count: 0, halo: 0, blades: 6, threshold: 50 });
  // 雾的半径是短边 × 0.62 = 62，(40,40) 离光源 42.4，落在雾里
  const near = px(d, 100, 40, 40);
  assert.ok(near[0] > 20, `暗部该被雾抬亮，实际 ${near[0]}`);
  assert.ok(near[0] < 90, `雾不该把暗部抬成亮灰，实际 ${near[0]}`);
  // 雾的范围之外不该动：右上角离光源 120 多，远超 62
  assert.equal(px(d, 100, 95, 5)[0], 20);
});

test("鬼影落在光源对面：亮斑不出现在光源自己那一侧", () => {
  // 光源在左上，鬼影应该出现在右下 —— 取光源附近一小块与中心对面一小块比亮度增量
  const d = make(200, 200, (x, y) => (Math.hypot(x - 40, y - 40) < 6 ? [255, 255, 255] : [18, 18, 18]));
  const before = new Uint8ClampedArray(d);
  flare(d, 200, 200, { amount: 100, size: 60, count: 5, halo: 0, blades: 6, threshold: 50 });
  const near = px(d, 200, 55, 55)[0] - px(before, 200, 55, 55)[0];
  // 镜像点：中心 (99.5,99.5) 对面是 (159,159)
  const far = px(d, 200, 159, 159)[0] - px(before, 200, 159, 159)[0];
  assert.ok(far > near, `对面增量 ${far} 应大于光源旁增量 ${near}`);
});

test("光源在正中心时不崩，也不产生方向性鬼影", () => {
  // 只有奇数边长时「中心」才落在整数像素上，光源才可能与它重合
  const d = make(81, 81, (x, y) => (Math.hypot(x - 40, y - 40) < 4 ? [255, 255, 255] : [25, 25, 25]));
  const r = flare(d, 81, 81, { amount: 80, size: 50, count: 6, halo: 60, blades: 6, threshold: 50 });
  assert.equal(r.touched, true);
  assert.ok(Math.abs(r.source.x - 40) <= 0.6, `光源应在中心，实际 ${r.source.x}`);
  assert.ok(Math.abs(r.source.y - 40) <= 0.6, `光源应在中心，实际 ${r.source.y}`);
});

test("没有光源就一点不动，也不报错", () => {
  const d = make(60, 60, () => [24, 24, 24]);
  const before = sum(d);
  const r = flare(d, 60, 60, { amount: 100, size: 50, count: 6, halo: 80, blades: 6, threshold: 90 });
  assert.equal(r.touched, false);
  assert.equal(r.source, null);
  assert.equal(sum(d), before);
});

test("强度越大越亮，且单调", () => {
  const build = () => make(120, 120, (x, y) => (Math.hypot(x - 30, y - 30) < 6 ? [255, 255, 255] : [20, 20, 20]));
  const a = build();
  const b = build();
  flare(a, 120, 120, { amount: 30, size: 50, count: 4, halo: 40, blades: 6, threshold: 50 });
  flare(b, 120, 120, { amount: 90, size: 50, count: 4, halo: 40, blades: 6, threshold: 50 });
  assert.ok(sum(b) > sum(a));
});

test("鬼影个数为 0 时只有雾与光环，光环参数为 0 就只有雾", () => {
  const build = () => make(140, 100, (x, y) => (Math.hypot(x - 20, y - 20) < 5 ? [255, 255, 255] : [22, 22, 22]));
  const only = build();
  flare(only, 140, 100, { amount: 80, size: 50, count: 0, halo: 0, blades: 6, threshold: 50 });
  const withGhosts = build();
  flare(withGhosts, 140, 100, { amount: 80, size: 50, count: 5, halo: 0, blades: 6, threshold: 50 });
  assert.ok(sum(withGhosts) > sum(only), "加了鬼影应该更亮");
});

test("透明像素不被加光", () => {
  const d = make(80, 80, (x, y) => (y < 40 ? [255, 255, 255] : [0, 0, 0, 0]));
  flare(d, 80, 80, { amount: 100, size: 80, count: 4, halo: 60, blades: 6, threshold: 50 });
  assert.deepEqual(px(d, 80, 40, 70), [0, 0, 0, 0]);
});

test("alpha 从头到尾不变", () => {
  const d = make(70, 70, (x, y) => (Math.hypot(x - 15, y - 15) < 4 ? [255, 255, 255, 200] : [30, 30, 30, 128]));
  const before = new Uint8ClampedArray(d);
  flare(d, 70, 70, { amount: 90, size: 70, count: 5, halo: 70, blades: 5, threshold: 50 });
  for (let i = 3; i < d.length; i += 4) assert.equal(d[i], before[i]);
});

test("重复调用结果一致（无随机）", () => {
  const build = () => make(90, 70, (x, y) => (Math.hypot(x - 60, y - 20) < 5 ? [250, 245, 235] : [35, 40, 48]));
  const a = build();
  const b = build();
  flare(a, 90, 70, { amount: 72, size: 55, count: 5, halo: 45, blades: 7, threshold: 60 });
  flare(b, 90, 70, { amount: 72, size: 55, count: 5, halo: 45, blades: 7, threshold: 60 });
  assert.deepEqual([...a], [...b]);
});

test("零尺寸与 1×1 不崩", () => {
  const zero = new Uint8ClampedArray(0);
  assert.equal(flare(zero, 0, 0, { amount: 100 }).touched, false);
  const one = make(1, 1, () => [255, 255, 255]);
  const r = flare(one, 1, 1, { amount: 100, size: 50, count: 6, halo: 80, blades: 6, threshold: 0 });
  assert.equal(r.touched, true);
  assert.ok(one[0] >= 255);
});

test("叶片数与个数的下限守住", () => {
  assert.equal(normalize({ blades: 1 }).blades, MIN_BLADES);
  assert.equal(normalize({ blades: 100 }).blades, MAX_BLADES);
  assert.equal(normalize({ count: -5 }).count, 0);
});

test("光晕不该压暗任何像素", () => {
  const d = make(100, 100, (x, y) => (Math.hypot(x - 70, y - 30) < 6 ? [255, 255, 255] : [90, 80, 70]));
  const before = new Uint8ClampedArray(d);
  flare(d, 100, 100, { amount: 100, size: 90, count: 6, halo: 100, blades: 4, threshold: 40 });
  for (let i = 0; i < d.length; i += 4) {
    assert.ok(d[i] >= before[i], `第 ${i / 4} 个像素的红被压低了`);
  }
});

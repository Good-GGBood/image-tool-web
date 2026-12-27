import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MAX_RADIUS_PX,
  MIN_RADIUS_PX,
  PRESETS,
  epsFor,
  isIdentity,
  normalize,
  radiusPx,
  retouch,
} from "../src/core/retouch.js";

function make(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const c = fn(x, y);
      d[i] = c[0];
      d[i + 1] = c[1];
      d[i + 2] = c[2];
      d[i + 3] = c.length > 3 ? c[3] : 255;
    }
  }
  return d;
}

const px = (d, w, x, y) => {
  const i = (y * w + x) * 4;
  return [d[i], d[i + 1], d[i + 2], d[i + 3]];
};

const luma = (c) => c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114;

function maxDiff(a, b) {
  let m = 0;
  for (let i = 0; i < a.length; i++) {
    if (i % 4 === 3) continue;
    const v = Math.abs(a[i] - b[i]);
    if (v > m) m = v;
  }
  return m;
}

/** 横向相邻差之和：越小越平 */
function roughness(d, w, h) {
  let s = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 1; x < w; x++) s += Math.abs(d[(y * w + x) * 4] - d[(y * w + x - 1) * 4]);
  }
  return s;
}

test("默认参数等于不动", () => {
  const img = make(8, 8, () => [120, 90, 60]);
  const before = Uint8ClampedArray.from(img);
  const r = retouch(img, 8, 8, DEFAULT);
  assert.equal(r.touched, false);
  assert.equal(maxDiff(img, before), 0);
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity(null), true);
});

test("强度 0 与半径 0 都不动", () => {
  const a = make(16, 16, (x) => [x * 8, 100, 100]);
  const b = Uint8ClampedArray.from(a);
  assert.equal(retouch(a, 16, 16, { strength: 0, radius: 50, edge: 40 }).touched, false);
  assert.equal(maxDiff(a, b), 0);
  assert.equal(retouch(a, 16, 16, { strength: 60, radius: 0, edge: 40 }).touched, false);
  assert.equal(maxDiff(a, b), 0);
});

test("参数夹回范围，坏值回落 DEFAULT", () => {
  const o = normalize({ strength: 500, radius: -20, edge: 999 });
  assert.deepEqual(o, { strength: 100, radius: 0, edge: 100 });
  const p = normalize({ strength: null, radius: "", edge: "abc" });
  assert.equal(p.strength, DEFAULT.strength);
  assert.equal(p.radius, DEFAULT.radius);
  assert.equal(p.edge, DEFAULT.edge);
  assert.deepEqual(normalize(null), DEFAULT);
  assert.deepEqual(normalize(), DEFAULT);
});

test("五个预设都合法，且不磨是恒等", () => {
  assert.equal(PRESETS.length, 5);
  assert.equal(PRESETS[0].key, "none");
  assert.equal(isIdentity(PRESETS[0]), true);
  for (const p of PRESETS) {
    const o = normalize(p);
    assert.ok(o.strength >= 0 && o.strength <= 100, p.key + " 强度越界");
    assert.ok(o.radius >= 0 && o.radius <= 100, p.key + " 半径越界");
    assert.ok(o.edge >= 0 && o.edge <= 100, p.key + " 边缘越界");
  }
});

test("半径按短边折算，长边不额外放大", () => {
  assert.equal(radiusPx(50, 400, 300), radiusPx(50, 300, 400));
  assert.ok(radiusPx(100, 800, 600) > radiusPx(100, 400, 300));
  assert.ok(radiusPx(0, 400, 300) >= MIN_RADIUS_PX);
  assert.ok(radiusPx(100, 4000, 3000) <= MAX_RADIUS_PX);
  assert.ok(radiusPx(100, 6, 4) <= 2);
});

test("边缘阈值随滑杆单调增大，落在 2–30 级", () => {
  const a = epsFor(0);
  const b = epsFor(50);
  const c = epsFor(100);
  assert.ok(a < b && b < c);
  assert.ok(Math.abs(Math.sqrt(a) - 2) < 0.01);
  assert.ok(Math.abs(Math.sqrt(c) - 30) < 0.01);
});

test("细微起伏被抹平，对比大的斑点留着", () => {
  // 导向滤波的核心语义：平坦区的小起伏被当噪声摊平，大对比被当边缘留下。
  // 皮肤上的细纹（±6）该没，痣（+78）该留 —— 抹掉痣就不是磨皮了。
  const w = 200;
  const img = make(w, w, (x, y) => {
    if ((x * 7 + y * 13) % 11 === 0) return [215, 180, 150]; // 痣
    const n = ((x * 31 + y * 17) % 5) - 2; // 细纹：-2..2
    return [140 + n, 100 + n, 70 + n];
  });
  let dot = null;
  for (let y = 90; y < 110 && !dot; y++) {
    for (let x = 90; x < 110; x++) {
      if ((x * 7 + y * 13) % 11 === 0) {
        dot = [x, y];
        break;
      }
    }
  }
  // 取一颗紧邻的细纹像素（不是痣）
  let grain = null;
  for (let y = 90; y < 110 && !grain; y++) {
    for (let x = 90; x < 110; x++) {
      if ((x * 7 + y * 13) % 11 !== 0 && (((x * 31 + y * 17) % 5) - 2) !== 0) {
        grain = [x, y];
        break;
      }
    }
  }
  const mudBefore = luma(px(img, w, dot[0], dot[1]));
  const grainBefore = luma(px(img, w, grain[0], grain[1]));
  const base = 108.5;
  retouch(img, w, w, { strength: 100, radius: 60, edge: 40 });
  const mudAfter = luma(px(img, w, dot[0], dot[1]));
  const grainAfter = luma(px(img, w, grain[0], grain[1]));
  assert.ok(Math.abs(grainAfter - base) < Math.abs(grainBefore - base), "细纹没被抹平");
  assert.ok(mudAfter > base + 55, "痣被抹掉了：" + mudBefore.toFixed(1) + " → " + mudAfter.toFixed(1));
});

test("硬边缘基本不动", () => {
  const img = make(40, 40, (x) => (x < 20 ? [20, 20, 20] : [230, 230, 230]));
  retouch(img, 40, 40, { strength: 100, radius: 40, edge: 8 });
  assert.ok(luma(px(img, 40, 19, 20)) < 45, "暗边被抬亮了");
  assert.ok(luma(px(img, 40, 20, 20)) > 205, "亮边被压暗了");
});

test("强度越大越平", () => {
  const build = () =>
    make(48, 48, (x, y) => {
      const n = ((x * 37 + y * 91) % 17) * 9;
      return [110 + n, 90 + n, 70 + n];
    });
  const a = build();
  const b = build();
  const base = roughness(build(), 48, 48);
  retouch(a, 48, 48, { strength: 25, radius: 50, edge: 50 });
  retouch(b, 48, 48, { strength: 100, radius: 50, edge: 50 });
  const r1 = roughness(a, 48, 48);
  const r2 = roughness(b, 48, 48);
  assert.ok(r1 < base, "25% 没变平");
  assert.ok(r2 < r1, "100% 没有比 25% 更平");
});

test("半径越大越平", () => {
  // 48×48 的图上 RADIUS_RATIO 换算下来所有档位都被夹到 1 像素，比不出差别
  const w = 400;
  const h = 400;
  // 竖条纹 + 细噪点：条纹是低频、噪点是高频，半径只影响低频那一层
  const build = () =>
    make(w, h, (x, y) => {
      const bar = Math.floor(x / 20) % 2 ? 18 : 0;
      const v = 110 + bar + ((x * 53 + y * 29) % 13) * 4;
      return [v, v, v];
    });
  // 别比「相邻像素差之和」：导向滤波把边缘摊成一片斜坡，总落差守恒，
  // 只是从一格分摊到十几格，那个和几乎不变（同水彩扩散那次的坑）。
  // 也别比 16×16 的小块：那格子落在条纹内部时方差只剩噪点，跟半径无关。
  // 该比 40×40 的大块 —— 窗口要能装下条纹，半径才体现得出。
  const blockVar = (d) => {
    const B = 40;
    let total = 0;
    for (let by = 0; by + B <= h; by += B) {
      for (let bx = 0; bx + B <= w; bx += B) {
        let s = 0;
        let q = 0;
        for (let y = by; y < by + B; y++) {
          for (let x = bx; x < bx + B; x++) {
            const v = d[(y * w + x) * 4];
            s += v;
            q += v * v;
          }
        }
        const n = B * B;
        const m = s / n;
        total += q / n - m * m;
      }
    }
    return total;
  };
  const a = build();
  const b = build();
  const base = blockVar(build());
  retouch(a, w, h, { strength: 100, radius: 25, edge: 50 });
  retouch(b, w, h, { strength: 100, radius: 100, edge: 50 });
  assert.ok(radiusPx(100, w, h) > radiusPx(25, w, h));
  assert.ok(blockVar(a) < base, "25% 半径没把条纹摊开");
  assert.ok(blockVar(b) < blockVar(a), "100% 半径没有比 25% 更平");
});

test("边缘阈值低时细节留得更多", () => {
  const build = () =>
    make(48, 48, (x, y) => {
      const n = ((x * 31 + y * 17) % 9) * 11;
      return [90 + n, 90 + n, 90 + n];
    });
  const a = build();
  const b = build();
  retouch(a, 48, 48, { strength: 100, radius: 60, edge: 4 });
  retouch(b, 48, 48, { strength: 100, radius: 60, edge: 100 });
  assert.ok(roughness(a, 48, 48) >= roughness(b, 48, 48));
});

test("全透明像素既不参与也不被染色", () => {
  const img = make(24, 24, (x) => (x < 12 ? [200, 40, 40, 255] : [0, 0, 0, 0]));
  retouch(img, 24, 24, { strength: 100, radius: 80, edge: 60 });
  assert.deepEqual(px(img, 24, 20, 12), [0, 0, 0, 0]);
  assert.ok(px(img, 24, 5, 12)[0] > 150, "实心区被透明像素拖暗");
});

test("整张全透明的图原地返回", () => {
  const img = make(8, 8, () => [0, 0, 0, 0]);
  assert.equal(retouch(img, 8, 8, { strength: 100, radius: 50, edge: 40 }).touched, false);
});

test("零尺寸与 1×1 都不崩", () => {
  assert.equal(retouch(new Uint8ClampedArray(0), 0, 0, { strength: 100, radius: 50 }).touched, false);
  assert.equal(retouch(new Uint8ClampedArray(0), 0, 8, { strength: 100, radius: 50 }).touched, false);
  const one = make(1, 1, () => [123, 45, 67]);
  const r = retouch(one, 1, 1, { strength: 100, radius: 100, edge: 40 });
  assert.equal(r.radius, 1);
  assert.deepEqual(px(one, 1, 0, 0), [123, 45, 67, 255]);
});

test("返回值带半径与阈值", () => {
  const img = make(40, 30, () => [128, 128, 128]);
  const r = retouch(img, 40, 30, { strength: 50, radius: 60, edge: 50 });
  assert.ok(r.radius >= 1);
  assert.ok(r.eps > 0);
});

test("纯色图磨完还是自己", () => {
  const img = make(32, 32, () => [77, 133, 199]);
  retouch(img, 32, 32, { strength: 100, radius: 80, edge: 40 });
  assert.deepEqual(px(img, 32, 10, 10), [77, 133, 199, 255]);
});

test("alpha 通道始终不动", () => {
  const img = make(20, 20, (x, y) => [x * 10, y * 10, 120, 200]);
  retouch(img, 20, 20, { strength: 100, radius: 70, edge: 40 });
  for (let i = 3; i < img.length; i += 4) assert.equal(img[i], 200);
});

test("半强度结果夹在原图与全强度之间", () => {
  const img = make(32, 32, (x, y) => ((x + y) % 2 ? [200, 200, 200] : [60, 60, 60]));
  const half = Uint8ClampedArray.from(img);
  retouch(half, 32, 32, { strength: 50, radius: 70, edge: 40 });
  const full = Uint8ClampedArray.from(img);
  retouch(full, 32, 32, { strength: 100, radius: 70, edge: 40 });
  let inside = 0;
  for (let i = 0; i < img.length; i += 4) {
    const lo = Math.min(img[i], full[i]) - 1;
    const hi = Math.max(img[i], full[i]) + 1;
    if (half[i] >= lo && half[i] <= hi) inside++;
  }
  assert.ok(inside >= (img.length / 4) * 0.98, "半强度越界");
});

test("同参数两遍结果一致", () => {
  const build = () => make(28, 28, (x, y) => [x * 5, y * 5, ((x * y) % 7) * 20]);
  const a = build();
  const b = build();
  retouch(a, 28, 28, { strength: 70, radius: 55, edge: 35 });
  retouch(b, 28, 28, { strength: 70, radius: 55, edge: 35 });
  assert.equal(maxDiff(a, b), 0);
});

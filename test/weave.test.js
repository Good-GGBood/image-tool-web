import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  MAX_DEPTH,
  MAX_GAP,
  MAX_STRIPS,
  MIN_STRIPS,
  PRESETS,
  isIdentity,
  normalize,
  presetOf,
  weave,
  weaveGrid,
} from "../src/core/weave.js";

function image(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b, a = 255] = fn(x, y);
      const j = (y * w + x) * 4;
      d[j] = r;
      d[j + 1] = g;
      d[j + 2] = b;
      d[j + 3] = a;
    }
  }
  return d;
}

function at(d, w, x, y) {
  const j = (y * w + x) * 4;
  return [d[j], d[j + 1], d[j + 2], d[j + 3]];
}

function luma(px) {
  return px[0] * 0.299 + px[1] * 0.587 + px[2] * 0.114;
}

// 渐变底 + 中间一块红 + 左上角一块蓝：位移与缝都能看出来。
const SCENE = (x, y) => {
  if (x > 90 && x < 150 && y > 60 && y < 120) return [220, 60, 50];
  if (x < 40 && y < 40) return [40, 80, 220];
  return [40 + (x / 240) * 120, 60 + (y / 180) * 120, 90];
};

const W = 240;
const H = 180;

function scene() {
  return image(W, H, SCENE);
}

function same(a, b) {
  assert.equal(a.length, b.length, "长度不一致");
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return i;
  return -1;
}

test("常量自洽", () => {
  assert.ok(MIN_STRIPS < MAX_STRIPS);
  assert.ok(DEFAULT.strips >= MIN_STRIPS && DEFAULT.strips <= MAX_STRIPS);
  assert.ok(DEFAULT.gap <= MAX_GAP);
  assert.ok(DEFAULT.depth <= MAX_DEPTH);
  assert.ok(PRESETS.length >= 5);
  for (const p of PRESETS) {
    assert.ok(typeof p.key === "string" && p.label.length > 0);
    assert.ok(p.strips >= MIN_STRIPS && p.strips <= MAX_STRIPS, p.key);
  }
});

test("出厂默认就是恒等", () => {
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity({ ...DEFAULT, amount: 40 }), false);
});

test("不传参跑一遍，一个字节都不动", () => {
  const a = scene();
  const b = a.slice();
  const r = weave(b, W, H, undefined);
  assert.equal(r.touched, 0);
  assert.equal(same(a, b), -1);
});

test("normalize 夹住越界与坏值", () => {
  const n = normalize({ amount: 500, strips: 99, gap: -5, depth: 300, sway: -1, seed: -7 });
  assert.equal(n.amount, 100);
  assert.equal(n.strips, MAX_STRIPS);
  assert.equal(n.gap, 0);
  assert.equal(n.depth, MAX_DEPTH);
  assert.equal(n.sway, 0);
  assert.equal(n.seed, 99993);
});

test("normalize 让空值回落到默认", () => {
  const n = normalize({ amount: null, strips: "", gap: undefined, depth: null, sway: "", seed: null });
  assert.equal(n.amount, DEFAULT.amount);
  assert.equal(n.strips, DEFAULT.strips);
  assert.equal(n.gap, DEFAULT.gap);
  assert.equal(n.depth, DEFAULT.depth);
  assert.equal(n.sway, DEFAULT.sway);
  assert.equal(n.seed, DEFAULT.seed);
});

test("未知预设回落到出厂默认", () => {
  const p = presetOf("zzz");
  assert.equal(p.amount, DEFAULT.amount);
  assert.equal(p.strips, DEFAULT.strips);
  assert.equal(p.seed, DEFAULT.seed);
});

test("五个预设都真能编起来", () => {
  for (const p of PRESETS) {
    if (p.key === "none") continue;
    const d = scene();
    const r = weave(d, W, H, p);
    assert.equal(r.touched, W * H, p.key);
    assert.equal(r.cells, p.strips * p.strips, p.key);
    assert.equal(same(d, scene()) === -1, false, p.key + " 应该有像素变了");
  }
});

test("格数决定格宽，缝宽按短边像素算", () => {
  const a = weaveGrid(W, H, { strips: 6 });
  const b = weaveGrid(W, H, { strips: 24 });
  assert.equal(a.cellW, W / 6);
  assert.equal(b.cellW, W / 24);
  assert.ok(a.gapPx > 0);
  // 同一个 gap 值在不同格数下都是同一批像素宽 —— 不然细锦的缝会细到看不见。
  const c = weaveGrid(W, H, { strips: 6, gap: 40 });
  const d = weaveGrid(W, H, { strips: 24, gap: 40 });
  assert.equal(c.gapPx, d.gapPx);
});

test("缝宽有上限，条子不会被挤没", () => {
  const g = weaveGrid(W, H, { strips: 30, gap: 100 });
  assert.ok(g.gapU <= 0.14 + 1e-9);
  assert.ok(g.gapV <= 0.14 + 1e-9);
});

test("强度 0 逐字节退回", () => {
  const a = scene();
  const b = a.slice();
  weave(b, W, H, { amount: 0, strips: 8, gap: 40, depth: 100, sway: 100 });
  assert.equal(same(a, b), -1);
});

test("缝里露的是纸，不是原图", () => {
  const flat = image(W, H, () => [30, 40, 200]); // 一整片蓝
  weave(flat, W, H, { amount: 100, strips: 6, gap: 50, depth: 0, sway: 0 });
  // 找一格最左上的那条缝
  const g = weaveGrid(W, H, { strips: 6, gap: 50 });
  const gx = Math.round(g.cellW * 0.5);
  const gy = Math.round(g.cellH * g.gapV * 0.5);
  const px = at(flat, W, gx, 1);
  // 纸是 [232,226,214]：蓝从 200 落到 214 附近（纸自己也带一点蓝），红则要从 30 跳到 232。
  assert.ok(px[0] > 200, "缝里该出现纸的暖色，实际红 " + px[0]);
  assert.ok(px[2] < 220, "缝里的蓝应该被纸色盖下去，实际蓝 " + px[2]);
  assert.ok(px[2] > 200, "取到的不是纸色，别的像素漏进来了");
});

test("缝只出现在被压下去那个方向的两边", () => {
  const flat = image(W, H, () => [20, 20, 20]);
  const g = weaveGrid(W, H, { strips: 6, gap: 60, depth: 0, sway: 0 });
  const r = weave(flat, W, H, { amount: 100, strips: 6, gap: 60, depth: 0, sway: 0 });
  // 四面都留缝的话，一格四边都是缝，占比会接近 (2g)² 的量级；只留两侧才是 2g。
  assert.ok(r.gapShare < 0.42, "缝的占比 " + r.gapShare.toFixed(3));
  assert.ok(r.gapShare > 0.02, "一条缝都没有");
  void g;
});

test("斜面让平坦的面出现亮暗起伏", () => {
  function spread(depth) {
    const d = image(W, H, () => [140, 140, 140]);
    weave(d, W, H, { amount: 100, strips: 6, gap: 0, depth, sway: 0 });
    let lo = 255;
    let hi = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] < lo) lo = d[i];
      if (d[i] > hi) hi = d[i];
    }
    return hi - lo;
  }
  const s0 = spread(0);
  const s50 = spread(50);
  const s100 = spread(100);
  assert.equal(s0, 0, "深度 0 不该有起伏");
  assert.ok(s50 > 20, "中档该看得出来");
  assert.ok(s100 > s50, "拉满要比中档更深");
});

test("斜面按奇偶翻面，不是整幅一个方向", () => {
  const d = image(W, H, () => [140, 140, 140]);
  weave(d, W, H, { amount: 100, strips: 4, gap: 0, depth: 100, sway: 0 });
  const g = weaveGrid(W, H, { strips: 4 });
  // 偶数格（0,0）与奇数格（1,0）各自左上角的亮度应该反着走。
  const cx0 = Math.round(g.cellW * 0.06);
  const cy0 = Math.round(g.cellH * 0.06);
  const even = luma(at(d, W, cx0, cy0));
  const odd = luma(at(d, W, Math.round(g.cellW * 1.06), cy0));
  assert.ok(Math.abs(even - 140) > 3, "偶数格该有落差");
  assert.ok(Math.abs(odd - 140) > 3, "奇数格该有落差");
  assert.ok((even - 140) * (odd - 140) < 0, "两格的方向应该相反");
});

test("位移按格算：关掉位移就只剩斜面与缝", () => {
  const a = scene();
  const b = a.slice();
  weave(b, W, H, { amount: 100, strips: 6, gap: 0, depth: 0, sway: 0 });
  assert.equal(same(a, b), -1, "全关掉应该跟原图一模一样");
});

test("位移越大，动过的像素越多", () => {
  function moved(sway) {
    const d = scene();
    weave(d, W, H, { amount: 100, strips: 6, gap: 0, depth: 0, sway });
    const base = scene();
    let c = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] !== base[i] || d[i + 1] !== base[i + 1] || d[i + 2] !== base[i + 2]) c++;
    return c;
  }
  const m0 = moved(0);
  const m20 = moved(20);
  const m100 = moved(100);
  assert.equal(m0, 0);
  assert.ok(m20 > 0, "小位移也该动");
  assert.ok(m100 >= m20, "大位移不该比小位移动得少");
});

test("细锦的亚像素位移也生效", () => {
  // 26 格时一格只有九像素，位移不到一个像素；取整的实现会整根不动。
  const a = scene();
  const b = a.slice();
  weave(b, W, H, { amount: 100, strips: 26, gap: 0, depth: 0, sway: 100 });
  assert.notEqual(same(a, b), -1, "亚像素位移被取整吞掉了");
});

test("强度是混合，不是替换", () => {
  function diff(amount) {
    const d = scene();
    weave(d, W, H, { amount, strips: 8, gap: 30, depth: 60, sway: 50 });
    const base = scene();
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += Math.abs(d[i] - base[i]) + Math.abs(d[i + 1] - base[i + 1]) + Math.abs(d[i + 2] - base[i + 2]);
    return s / (W * H * 3);
  }
  const d25 = diff(25);
  const d50 = diff(50);
  const d100 = diff(100);
  assert.ok(d25 > 0 && d25 < d50 && d50 < d100, [d25, d50, d100].join(" / "));
  assert.ok(d50 < d100 * 0.72, "半强度该明显小于满强度");
});

test("同种子可复现，换种子变样", () => {
  const o = { amount: 100, strips: 7, gap: 20, depth: 50, sway: 40, seed: 5 };
  const a = scene();
  weave(a, W, H, o);
  const b = scene();
  weave(b, W, H, o);
  assert.equal(same(a, b), -1);
  const c = scene();
  weave(c, W, H, { ...o, seed: 6 });
  assert.notEqual(same(a, c), -1);
});

test("透明像素不碰，alpha 不变", () => {
  const d = image(60, 60, (x) => (x < 30 ? [200, 40, 40, 0] : [40, 200, 40]));
  weave(d, 60, 60, { amount: 100, strips: 4, gap: 40, depth: 60, sway: 50 });
  for (let y = 0; y < 60; y++) {
    for (let x = 0; x < 30; x++) {
      assert.deepEqual(at(d, 60, x, y), [200, 40, 40, 0], "透明区被改了");
    }
  }
  for (let i = 3; i < d.length; i += 4) assert.ok(d[i] === 0 || d[i] === 255, "alpha 被插值了");
});

test("缝只压暗不提亮", () => {
  const d = image(W, H, () => [200, 200, 200]);
  weave(d, W, H, { amount: 100, strips: 6, gap: 50, depth: 100, sway: 0 });
  // 纸是暖白的，比 200 亮 —— 但被阴影压过之后，缝中心应该比纸暗。
  const g = weaveGrid(W, H, { strips: 6, gap: 50 });
  const gy = Math.round(g.cellH * g.gapV * 0.5);
  const px = at(d, W, Math.round(g.cellW * 0.5), gy);
  assert.ok(luma(px) < 232 + 6, "缝里应该被压过一道阴影");
});

test("返回的统计对得上", () => {
  const d = scene();
  const r = weave(d, W, H, { amount: 100, strips: 5, gap: 30, depth: 50, sway: 40 });
  assert.equal(r.touched, W * H);
  assert.equal(r.cells, 25);
  assert.ok(r.gapShare > 0 && r.gapShare < 0.4);
  assert.ok(r.gapPx > 0);
  assert.ok(r.swayPx > 0);
});

test("坏输入不崩", () => {
  const d = scene();
  const r = weave(d, W, H, { amount: null, strips: "x", gap: undefined, depth: NaN, sway: {}, seed: -3 });
  assert.ok(r.touched >= 0);
  assert.ok(Number.isFinite(r.gapShare));
});

test("极值参数不出界", () => {
  const d = image(80, 60, (x, y) => [x * 3, y * 4, 128]);
  weave(d, 80, 60, { amount: 100, strips: MAX_STRIPS, gap: MAX_GAP, depth: MAX_DEPTH, sway: 100, seed: 1 });
  for (let i = 0; i < d.length; i += 4) {
    assert.ok(d[i] >= 0 && d[i] <= 255, "红通道出界 " + d[i]);
    assert.ok(d[i + 1] >= 0 && d[i + 1] <= 255, "绿通道出界 " + d[i + 1]);
    assert.ok(d[i + 2] >= 0 && d[i + 2] <= 255, "蓝通道出界 " + d[i + 2]);
  }
});

test("同参两跑一致", () => {
  const o = presetOf("ribbon");
  const a = scene();
  weave(a, W, H, o);
  const b = scene();
  weave(b, W, H, o);
  assert.equal(same(a, b), -1);
});

test("小图也能编（一格只有几像素）", () => {
  const d = image(12, 9, (x, y) => [x * 20, y * 25, 100]);
  const r = weave(d, 12, 9, { amount: 100, strips: 3, gap: 40, depth: 60, sway: 60 });
  assert.ok(r.touched > 0);
  for (let i = 0; i < d.length; i += 4) assert.ok(Number.isFinite(d[i]));
});

test("网格几何与主循环口径一致", () => {
  const g = weaveGrid(W, H, { strips: 9, gap: 35, sway: 50 });
  assert.equal(g.n, 9);
  assert.ok(Math.abs(g.cellW - W / 9) < 1e-9);
  assert.ok(Math.abs(g.cellH - H / 9) < 1e-9);
  assert.ok(g.sway > 0 && g.sway < Math.min(g.cellW, g.cellH) * 0.6);
});

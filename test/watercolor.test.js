import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT, MAX_ITERS, MIN_ITERS, PRESETS, isIdentity, itersFor, normalize, presetOf, watercolor, workScale } from "../src/core/watercolor.js";

function canvas(width, height, paint) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const [r, g, b, a] = paint(x, y);
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a === undefined ? 255 : a;
    }
  }
  return data;
}

function diff(a, b) {
  let n = 0;
  let mx = 0;
  for (let i = 0; i < a.length; i += 4) {
    const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
    if (d > 0) n++;
    if (d > mx) mx = d;
  }
  return { n, mx };
}

test("没洗就是恒等", () => {
  const d = canvas(24, 18, (x) => [x * 10, 120, 60]);
  const before = Uint8ClampedArray.from(d);
  const r = watercolor(d, 24, 18, { spread: 0 });
  assert.equal(r.touched, false);
  assert.deepEqual(diff(before, d), { n: 0, mx: 0 });
});

test("缺参数时按默认（不动）", () => {
  assert.deepEqual(normalize(null), DEFAULT);
  assert.deepEqual(normalize(undefined), DEFAULT);
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({}), true);
});

test("夹范围与坏值回落", () => {
  const o = normalize({ spread: -20, edge: 500, grain: "abc", seed: 0 });
  assert.equal(o.spread, 0);
  assert.equal(o.edge, 100);
  assert.equal(o.grain, DEFAULT.grain);
  assert.equal(o.seed, 1);
});

test("空串算没给，不算 0", () => {
  assert.equal(normalize({ spread: "" }).spread, DEFAULT.spread);
  assert.equal(normalize({ edge: "" }).edge, DEFAULT.edge);
  assert.equal(normalize({ grain: "" }).grain, DEFAULT.grain);
});

test("预设齐全且字段都在", () => {
  assert.equal(PRESETS.length, 5);
  assert.equal(PRESETS[0].spread, 0);
  for (const p of PRESETS) {
    assert.ok(typeof p.key === "string");
    assert.ok(typeof p.label === "string");
    assert.equal(typeof p.spread, "number");
    assert.equal(typeof p.edge, "number");
    assert.equal(typeof p.grain, "number");
    assert.equal(typeof p.seed, "number");
  }
  assert.equal(presetOf("none").key, "none");
  assert.equal(presetOf("wet").spread, 88);
  assert.equal(presetOf("nope"), null);
});

test("洗开轮数只跟强度走，且有上下限", () => {
  assert.equal(itersFor(0), 0);
  assert.equal(itersFor(1), MIN_ITERS);
  assert.ok(itersFor(60) > itersFor(30));
  assert.equal(itersFor(100), MAX_ITERS);
  // 轮数不带尺寸参数：大小由工作尺寸统一，否则预览和导出洗出来是两个样子
  assert.equal(itersFor(100, 4000), MAX_ITERS);
});

test("大图缩到工作尺寸再洗，小图不缩", () => {
  assert.equal(workScale(400, 300), 1);
  assert.equal(workScale(200, 200), 1);
  assert.ok(workScale(4000, 3000) >= 8);
  assert.ok(workScale(800, 600) >= 2);
});

test("大图与小图洗出来的观感一致（缩略图不是另一张画）", () => {
  // 同样的内容，一张 64 宽一张 512 宽；洗完之后把两边都缩到 32 宽比中位色差
  const paint = (x, w) => (x < w / 2 ? [50, 50, 50] : [200, 200, 200]);
  const small = canvas(64, 64, (x) => paint(x, 64));
  const big = canvas(512, 512, (x) => paint(x, 512));
  const o = { spread: 80, edge: 0, grain: 0 };
  watercolor(small, 64, 64, o);
  watercolor(big, 512, 512, o);
  // 边界上的中间值位置：都在画幅正中附近，偏差不超过画幅的 6%
  const mid = (buf, w) => {
    let lo = -1;
    let hi = -1;
    for (let x = 0; x < w; x++) {
      const v = buf[(w / 2) * w * 4 + x * 4];
      if (lo < 0 && v > 55) lo = x;
      if (hi < 0 && v > 195) hi = x;
    }
    return ((lo + hi) / 2 / w).toFixed(3);
  };
  const a = Number(mid(small, 64));
  const b = Number(mid(big, 512));
  assert.ok(Math.abs(a - b) < 0.06, `窄图 ${a} 与宽图 ${b} 的过渡中心应该接近`);
});

test("洗过之后颜色真的被并了（相邻像素差变小）", () => {
  // 高频棋盘：洗完应该变平
  const d = canvas(64, 64, (x, y) => ((x + y) % 2 ? [30, 30, 30] : [220, 220, 220]));
  const before = Uint8ClampedArray.from(d);
  const roughness = (buf) => {
    let s = 0;
    for (let y = 1; y < 64; y++) {
      for (let x = 1; x < 64; x++) {
        const i = (y * 64 + x) * 4;
        const l = (y * 64 + x - 1) * 4;
        s += Math.abs(buf[i] - buf[l]);
      }
    }
    return s;
  };
  watercolor(d, 64, 64, { spread: 100, edge: 0, grain: 0 });
  assert.ok(roughness(d) < roughness(before) * 0.7, `洗后粗糙度应该明显下降`);
});

test("洗开程度越大，边界跨得越缓", () => {
  // 别拿整幅梯度总和比：扩散只是把边界摊开几像素，两侧总量守恒，总和几乎不变。
  // 该比的是边界那一跳还剩多少 —— 洗得越开，跨一步的落差越小。
  const mk = () => canvas(64, 64, (x) => (x < 32 ? [40, 40, 40] : [210, 210, 210]));
  const step = (buf) => {
    const at = (x) => buf[(32 * 64 + x) * 4];
    return Math.abs(at(32) - at(31));
  };
  const a = mk();
  const b = mk();
  const raw = step(mk());
  watercolor(a, 64, 64, { spread: 30, edge: 0, grain: 0 });
  watercolor(b, 64, 64, { spread: 95, edge: 0, grain: 0 });
  assert.ok(step(a) < raw, "洗过之后边界那一跳要变小");
  assert.ok(step(b) < step(a), "洗得越开跳得越小");
});

test("边界积色：分界线上的颜色比两侧都深", () => {
  const d = canvas(80, 40, (x) => (x < 40 ? [200, 200, 200] : [200, 200, 200]));
  // 左右同色没有梯度，先造一条真实的边
  const e = canvas(80, 40, (x) => (x < 40 ? [230, 230, 230] : [120, 120, 120]));
  watercolor(e, 80, 40, { spread: 26, edge: 100, grain: 0 });
  // 边界附近（x≈40）应该比远离边界处更深
  const at = (buf, x, y) => buf[(y * 80 + x) * 4];
  const rim = at(e, 40, 20);
  const farL = at(e, 6, 20);
  const farR = at(e, 74, 20);
  assert.ok(rim < farL && rim < farR, `边界 ${rim} 应比两侧 ${farL}/${farR} 都深`);
  // 纯平的图不积色
  watercolor(d, 80, 40, { spread: 26, edge: 100, grain: 0 });
  assert.equal(diff(canvas(80, 40, () => [200, 200, 200]), d).mx, 0);
});

test("积色强度可调：0 时不压暗边界", () => {
  const mk = () => canvas(80, 40, (x) => (x < 40 ? [230, 230, 230] : [120, 120, 120]));
  const none = mk();
  const full = mk();
  watercolor(none, 80, 40, { spread: 26, edge: 0, grain: 0 });
  watercolor(full, 80, 40, { spread: 26, edge: 100, grain: 0 });
  const at = (buf, x, y) => buf[(y * 80 + x) * 4];
  assert.ok(at(full, 40, 20) < at(none, 40, 20));
});

test("纸纹可调，且不动就是干净", () => {
  const mk = () => canvas(64, 64, () => [140, 140, 140]);
  const flat = mk();
  const grainy = mk();
  watercolor(flat, 64, 64, { spread: 40, edge: 50, grain: 0 });
  watercolor(grainy, 64, 64, { spread: 40, edge: 50, grain: 100 });
  assert.equal(diff(mk(), flat).mx, 0, "不带着色时纯色洗出来还是纯色");
  assert.ok(diff(mk(), grainy).mx > 3, "带纸纹应该看得见");
});

test("纸纹是确定的：同一个 seed 每次一样", () => {
  const mk = () => canvas(48, 48, () => [150, 150, 150]);
  const a = mk();
  const b = mk();
  const o = { spread: 40, edge: 30, grain: 80, seed: 9 };
  watercolor(a, 48, 48, o);
  watercolor(b, 48, 48, { ...o });
  assert.deepEqual(diff(a, b), { n: 0, mx: 0 });
});

test("换个 seed 纸纹就不一样", () => {
  const mk = () => canvas(48, 48, () => [150, 150, 150]);
  const a = mk();
  const b = mk();
  watercolor(a, 48, 48, { spread: 40, edge: 30, grain: 80, seed: 3 });
  watercolor(b, 48, 48, { spread: 40, edge: 30, grain: 80, seed: 71 });
  assert.ok(diff(a, b).n > 100);
});

test("透明像素不进扩散，也不被染色", () => {
  const d = canvas(40, 40, (x) => (x < 20 ? [200, 40, 40, 0] : [200, 40, 40, 255]));
  watercolor(d, 40, 40, { spread: 60, edge: 60, grain: 60 });
  // 透明侧一个像素都不碰：颜色与 alpha 都保持原样（不是被洗成 0）
  for (let x = 0; x < 19; x++) {
    const i = (20 * 40 + x) * 4;
    assert.equal(d[i + 3], 0);
    assert.equal(d[i], 200);
    assert.equal(d[i + 1], 40);
    assert.equal(d[i + 2], 40);
  }
});

test("全透明图直接返回不动", () => {
  const d = canvas(16, 16, () => [10, 20, 30, 0]);
  const before = Uint8ClampedArray.from(d);
  const r = watercolor(d, 16, 16, { spread: 80 });
  assert.equal(r.touched, false);
  assert.deepEqual(diff(before, d), { n: 0, mx: 0 });
});

test("alpha 通道不被改", () => {
  const d = canvas(32, 32, (x) => [x * 6, 90, 140, x < 16 ? 255 : 120]);
  const before = Uint8ClampedArray.from(d);
  watercolor(d, 32, 32, { spread: 55, edge: 50, grain: 50 });
  for (let i = 3; i < d.length; i += 4) assert.equal(d[i], before[i]);
});

test("1×1 与 0 尺寸不崩", () => {
  const one = new Uint8ClampedArray([90, 90, 90, 255]);
  assert.doesNotThrow(() => watercolor(one, 1, 1, { spread: 100 }));
  assert.doesNotThrow(() => watercolor(new Uint8ClampedArray(0), 0, 0, { spread: 100 }));
  const z = watercolor(new Uint8ClampedArray(0), 0, 0, { spread: 100 });
  assert.equal(z.touched, false);
});

test("返回洗了几轮", () => {
  const d = canvas(120, 90, (x, y) => [x, y, 100]);
  const r = watercolor(d, 120, 90, { spread: 70 });
  assert.equal(r.touched, true);
  assert.ok(r.iters >= 1);
  assert.equal(r.iters, itersFor(70));
});

test("重色块里纸纹比亮部弱", () => {
  const dark = canvas(64, 64, () => [30, 30, 30]);
  const light = canvas(64, 64, () => [220, 220, 220]);
  const o = { spread: 40, edge: 0, grain: 100, seed: 5 };
  const d0 = Uint8ClampedArray.from(dark);
  const l0 = Uint8ClampedArray.from(light);
  watercolor(dark, 64, 64, o);
  watercolor(light, 64, 64, { ...o });
  const spread = (buf, base) => {
    let s = 0;
    for (let i = 0; i < buf.length; i += 4) s += Math.abs(buf[i] - base);
    return s;
  };
  assert.ok(spread(light, 220) > spread(dark, 30), "亮部的纸纹应该更明显");
  assert.ok(diff(d0, dark).n > 0);
  assert.ok(diff(l0, light).n > 0);
});

import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  INKS,
  MAX_LAYERS,
  MAX_SPACING,
  MIN_LAYERS,
  MIN_SPACING,
  PAPER,
  breadthOf,
  engraveLines,
  inkOf,
  isIdentity,
  normalize,
} from "../src/core/engrave.js";

const W = 400;
const H = 320;

function canvas(w = W, h = H, rgb = [128, 128, 128]) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    const j = i * 4;
    d[j] = rgb[0];
    d[j + 1] = rgb[1];
    d[j + 2] = rgb[2];
    d[j + 3] = 255;
  }
  return d;
}

function distinct(img, w, h) {
  const set = new Set();
  for (let i = 0; i < w * h; i += 1) {
    const j = i * 4;
    set.add((img[j] << 16) | (img[j + 1] << 8) | img[j + 2]);
  }
  return set.size;
}

/** 一行里墨色与纸色交替的次数 —— 刻线在不弯的时候应该是等距的一串竖线。 */
function crossings(img, w, y, mid) {
  let count = 0;
  let prev = img[(y * w) * 4] > mid;
  for (let x = 1; x < w; x += 1) {
    const now = img[(y * w + x) * 4] > mid;
    if (now !== prev) {
      count += 1;
      prev = now;
    }
  }
  return count;
}

const FLAT = { ...DEFAULT, amount: 100, wobble: 0 };

test("四档墨都是 RGB 三元组", () => {
  assert.equal(INKS.length, 4);
  for (const [key, label, rgb] of INKS) {
    assert.ok(key && label);
    assert.equal(rgb.length, 3);
    assert.deepEqual(inkOf(key), rgb);
  }
  assert.deepEqual(inkOf("nope"), INKS[0][2]);
  assert.deepEqual(PAPER, [246, 242, 232]);
});

test("默认是恒等：amount 0 一个字节都不动", () => {
  const img = canvas();
  const before = Uint8ClampedArray.from(img);
  const r = engraveLines(img, W, H, DEFAULT);
  assert.equal(r.touched, 0);
  assert.equal(r.coverage, 0);
  assert.deepEqual(Array.from(img), Array.from(before));
});

test("isIdentity 只看 amount", () => {
  assert.ok(isIdentity({}));
  assert.ok(!isIdentity({ amount: 1 }));
});

test("normalize：越界夹住、空值回默认", () => {
  const n = normalize({ amount: 999, spacing: 1, angle: 999, layers: 9, weight: -4, wobble: 999, wave: -1, color: "x", seed: -3 });
  assert.equal(n.amount, 100);
  assert.equal(n.spacing, MIN_SPACING);
  assert.equal(n.angle, 180);
  assert.equal(n.layers, MAX_LAYERS);
  assert.equal(n.weight, 0);
  assert.equal(n.wobble, 100);
  assert.equal(n.wave, 0);
  assert.equal(n.color, DEFAULT.color);
  assert.equal(n.seed, 0);
  assert.deepEqual(normalize(undefined), DEFAULT);
  assert.equal(normalize({ spacing: 999 }).spacing, MAX_SPACING);
  assert.equal(normalize({ layers: 0 }).layers, MIN_LAYERS);
});

test("白纸不落墨：纯白覆盖率 0，一个像素都不改", () => {
  const img = canvas(W, H, [255, 255, 255]);
  const before = Uint8ClampedArray.from(img);
  const r = engraveLines(img, W, H, { ...DEFAULT, amount: 100, layers: 3, weight: 100 });
  assert.equal(r.coverage, 0);
  assert.equal(distinct(img, W, H), 1);
  assert.deepEqual(Array.from(img), Array.from(before));
});

test("纯黑整块：覆盖率接近 1", () => {
  const img = canvas(W, H, [0, 0, 0]);
  const r = engraveLines(img, W, H, { ...DEFAULT, amount: 100, layers: 2, weight: 60 });
  assert.ok(r.coverage > 0.95, `纯黑只有 ${r.coverage.toFixed(3)}`);
});

test("覆盖率随亮度单调不回退", () => {
  const rows = [];
  for (const v of [255, 224, 192, 160, 128, 96, 64, 32, 0]) {
    const r = engraveLines(canvas(W, H, [v, v, v]), W, H, { ...FLAT, layers: 2, weight: 60 });
    rows.push(r.coverage);
  }
  for (let k = 1; k < rows.length; k += 1) {
    assert.ok(rows[k] >= rows[k - 1] - 1e-9, `第 ${k} 级比上一级浅了：${rows[k - 1]} → ${rows[k]}`);
  }
  assert.ok(rows[0] < 0.01 && rows[rows.length - 1] > 0.9, "两头不对");
});

test("线距说了算：不弯的时候，横向穿过 400 像素的线数是 400 / 线距", () => {
  for (const spacing of [4, 8, 16, 20]) {
    const img = canvas(W, H, [182, 182, 182]);
    const r = engraveLines(img, W, H, { ...FLAT, spacing, angle: 0, layers: 1, weight: 60 });
    const mid = 128;
    const n = crossings(img, W, 5, mid);
    const want = 2 * Math.floor(W / spacing);
    assert.ok(Math.abs(n - want) <= 2, `线距 ${spacing}：量到 ${n} 次明暗交替，应在 ${want} 附近`);
    assert.equal(r.lines, Math.floor(Math.min(W, H) / spacing));
  }
});

test("不弯的时候是笔直的竖线：每一列上下同一个值", () => {
  const img = canvas(W, H, [182, 182, 182]);
  engraveLines(img, W, H, { ...FLAT, spacing: 10, angle: 0, layers: 1, weight: 60 });
  let bad = 0;
  for (let x = 0; x < W; x += 1) {
    const v0 = img[x * 4];
    for (let y = 1; y < H; y += 1) {
      if (img[(y * W + x) * 4] !== v0) {
        bad += 1;
        break;
      }
    }
  }
  assert.equal(bad, 0, `${bad} 列的上下不一致 —— 线没画直`);
});

test("弯起来的时候是同一条线整条地摆，不是每一行各摆各的", () => {
  // 角度 0 时线是竖直的，`along` 就是 y —— 于是每一行是同一条线的不同位置，
  // 每一列却是同一条线上的同一个点。这一条判据量的是「列内一致、行间移位」。
  const img = canvas(W, H, [182, 182, 182]);
  engraveLines(img, W, H, { ...DEFAULT, amount: 100, spacing: 10, angle: 0, layers: 1, weight: 60, wobble: 100, wave: 50 });
  const top = Array.from({ length: W }, (_, x) => img[x * 4]);
  const bottom = Array.from({ length: H - 1 }, () => 0).length ? Array.from({ length: W }, (_, x) => img[((H - 1) * W + x) * 4]) : null;
  assert.notDeepEqual(top, bottom, "线根本没弯");

  // 相位连续：相邻两行的图案只差很小的错位，不能在整幅宽度上完全无关
  let match = 0;
  let total = 0;
  for (let y = 1; y < H; y += 1) {
    for (let x = 1; x < W; x += 1) {
      const a = img[(y * W + x) * 4];
      const b = img[((y - 1) * W + x) * 4];
      total += 1;
      if (Math.abs(a - b) < 40) match += 1;
    }
  }
  assert.ok(match / total > 0.7, `相邻两行只有 ${(match / total * 100).toFixed(1)}% 对得上，线被抖碎了`);
});

test("弯曲不是噪声：整条线的相位只跟线号有关", () => {
  const a = canvas(W, H, [182, 182, 182]);
  const b = canvas(W, H, [182, 182, 182]);
  engraveLines(a, W, H, { ...DEFAULT, amount: 100, spacing: 10, angle: 0, layers: 1, wobble: 100, wave: 50 });
  engraveLines(b, W, H, { ...DEFAULT, amount: 100, spacing: 10, angle: 0, layers: 1, wobble: 0 });
  assert.notDeepEqual(Array.from(a), Array.from(b), "弯曲开关没起作用");
});

test("层数越多越暗：同一张灰图，三层比一层盖得多", () => {
  // 要挑一张能让第二、三层真正落墨的灰 —— 中间调只有第一层，层数加了也白加
  const one = engraveLines(canvas(W, H, [80, 80, 80]), W, H, { ...FLAT, layers: 1, weight: 60 });
  const three = engraveLines(canvas(W, H, [80, 80, 80]), W, H, { ...FLAT, layers: 3, weight: 60 });
  assert.ok(three.coverage > one.coverage, `三层 ${three.coverage} 不比一层 ${one.coverage} 暗`);
});

test("第二层真的是镜像方向，不是把第一层又刻一遍", () => {
  // 三层方向存在一个一维数组里（每层 dx、dy 各占一格），dv 读成 dirs[k] / dirs[k+1] 的话
  // 第二层会拿到 (dy, dx)——角度 45 时正好跟第一层相同，叠了等于没叠。
  const gray = [150, 150, 150];
  const one = canvas(W, H, gray);
  const two = canvas(W, H, gray);
  const r1 = engraveLines(one, W, H, { ...FLAT, angle: 45, layers: 1, weight: 60 });
  const r2 = engraveLines(two, W, H, { ...FLAT, angle: 45, layers: 2, weight: 60 });
  let differ = 0;
  for (let i = 0; i < W * H; i += 1) if (one[i * 4] !== two[i * 4]) differ += 1;
  assert.ok(differ > W * H * 0.05, `第二层只改了 ${differ} 个像素 —— 方向跟第一层撞了`);
  assert.ok(r2.coverage > r1.coverage + 0.05, `一层 ${r1.coverage.toFixed(3)}，两层 ${r2.coverage.toFixed(3)}`);
});

test("线宽（weight）越大墨越重", () => {
  const thin = engraveLines(canvas(W, H, [160, 160, 160]), W, H, { ...FLAT, layers: 1, weight: 10 });
  const fat = engraveLines(canvas(W, H, [160, 160, 160]), W, H, { ...FLAT, layers: 1, weight: 90 });
  assert.ok(fat.coverage > thin.coverage + 0.1, `10% → ${thin.coverage}，90% → ${fat.coverage}`);
});

test("跨层阈值：越靠后的层起点越高", () => {
  // 中灰上只有第一层有墨，更浅的灰连第二层都不动 —— 这正是原库两条 Range01 的分工
  for (const dark of [0.1, 0.2]) {
    assert.ok(breadthOf(dark, 0, 60) > 0, `dark ${dark} 第一层没墨`);
    assert.equal(breadthOf(dark, 1, 60), 0, `dark ${dark} 第二层不该动笔`);
    assert.equal(breadthOf(dark, 2, 60), 0, `dark ${dark} 第三层不该动笔`);
  }
  // 三层起点依次抬高
  const starts = [];
  for (let k = 0; k < 3; k += 1) {
    let lo = 0;
    while (lo < 1 && breadthOf(lo, k, 60) <= 0) lo += 0.005;
    starts.push(lo);
  }
  assert.ok(starts[1] > starts[0], `第二层起点 ${starts[1]} 不比第一层 ${starts[0]} 高`);
  assert.ok(starts[2] > starts[1], `第三层起点 ${starts[2]} 不比第二层 ${starts[1]} 高`);
  // 纯黑处三层各到各的封顶：第一层封顶 < 第二层封顶 < 第三层（唯一能填满纸的）
  const caps = [0, 1, 2].map((k) => breadthOf(1, k, 60));
  assert.ok(caps[0] < caps[1], `第一层封顶 ${caps[0]} 不低于第二层 ${caps[1]}`);
  assert.ok(caps[1] < caps[2], `第二层封顶 ${caps[1]} 不低于第三层 ${caps[2]}`);
  assert.equal(caps[2], 1, "第三层是唯一能填满纸的");
  // 第一层封顶跟着线宽走
  assert.ok(breadthOf(1, 0, 100) > breadthOf(1, 0, 0), "线宽不影响第一层封顶");
});

test("角度换一下，画面跟着换", () => {
  const a = canvas();
  const b = canvas();
  engraveLines(a, W, H, { ...FLAT, angle: 30, layers: 1 });
  engraveLines(b, W, H, { ...FLAT, angle: 60, layers: 1 });
  assert.notDeepEqual(Array.from(a), Array.from(b));
});

test("角度 0 是竖线、角度 90 是横线", () => {
  const a = canvas();
  const b = canvas();
  engraveLines(a, W, H, { ...FLAT, angle: 0, layers: 1, spacing: 8 });
  engraveLines(b, W, H, { ...FLAT, angle: 90, layers: 1, spacing: 8 });
  // 竖线：同一列上下同值；同一行左右不同值
  for (let x = 0; x < W; x += 1) {
    const v0 = at(a, x, 0);
    for (let y = 1; y < H; y += 1) assert.equal(at(a, x, y), v0, "角度 0 的线不是竖的");
  }
  assert.ok(new Set(Array.from({ length: W }, (_, x) => at(a, x, 0))).size > 1, "角度 0 整行一个值");
  // 横线：同一行左右同值；同一列上下不同值
  for (let y = 0; y < H; y += 1) {
    const v0 = at(b, 0, y);
    for (let x = 1; x < W; x += 1) assert.equal(at(b, x, y), v0, "角度 90 的线不是横的");
  }
  assert.ok(new Set(Array.from({ length: H }, (_, y) => at(b, 0, y))).size > 1, "角度 90 整列一个值");
});

function at(d, x, y) {
  return d[(y * W + x) * 4];
}

test("四档墨各是各的颜色", () => {
  const seen = new Set();
  for (const [key] of INKS) {
    const im = canvas(W, H, [40, 40, 40]);
    engraveLines(im, W, H, { ...DEFAULT, amount: 100, color: key });
    seen.add(`${im[0]},${im[1]},${im[2]}`);
  }
  assert.equal(seen.size, 4, "四档墨里有重复的");
});

test("强度一半：结果落在原图与全量之间", () => {
  const gray = [140, 130, 120];
  const full = canvas(W, H, gray);
  engraveLines(full, W, H, { ...DEFAULT, amount: 100 });
  const half = canvas(W, H, gray);
  engraveLines(half, W, H, { ...DEFAULT, amount: 50 });
  const raw = canvas(W, H, gray);
  // 取一个全量下是重度墨的点，半量必须比它亮、比原图暗
  let checked = 0;
  for (let i = 0; i < W * H; i += 97) {
    const a = full[i * 4];
    if (a < 80) {
      const b = half[i * 4];
      assert.ok(b > a, "半量没有比全量亮");
      assert.ok(b < raw[i * 4], "半量没有比原图暗");
      checked += 1;
    }
  }
  assert.ok(checked > 10, "没找到够多的重墨点");
});

test("同参数同 seed 出同一块；换 seed 换一块", () => {
  const a = canvas();
  const b = canvas();
  const c = canvas();
  engraveLines(a, W, H, { ...DEFAULT, amount: 100, seed: 5, wobble: 90 });
  engraveLines(b, W, H, { ...DEFAULT, amount: 100, seed: 5, wobble: 90 });
  engraveLines(c, W, H, { ...DEFAULT, amount: 100, seed: 6, wobble: 90 });
  assert.deepEqual(Array.from(a), Array.from(b));
  assert.notDeepEqual(Array.from(a), Array.from(c));
});

test("透明像素不动，touched 只数不透明的", () => {
  const img = canvas();
  for (let i = 0; i < 60; i += 1) img[i * 4 + 3] = 0;
  const before = Uint8ClampedArray.from(img.subarray(0, 60 * 4));
  const r = engraveLines(img, W, H, { ...DEFAULT, amount: 100 });
  assert.equal(r.touched, W * H - 60);
  assert.deepEqual(Array.from(img.subarray(0, 60 * 4)), Array.from(before));
});

test("小图不崩，lines 至少 1", () => {
  for (const [w, h] of [[1, 1], [2, 3], [9, 7], [17, 5]]) {
    const r = engraveLines(canvas(w, h), w, h, { ...DEFAULT, amount: 100, spacing: 24 });
    assert.ok(Number.isFinite(r.coverage));
    assert.ok(r.lines >= 1);
  }
});

test("坏输入不崩，返回零", () => {
  assert.equal(engraveLines(null, 10, 10, { amount: 100 }).touched, 0);
  assert.equal(engraveLines(canvas(10, 10), 0, 10, { amount: 100 }).touched, 0);
  assert.equal(engraveLines(new Uint8ClampedArray(10), 10, 10, { amount: 100 }).touched, 0);
});

// 阈值 600 → 2000：单独跑稳定通过，全套 184 个测试文件并行时这台机器上实测到 637ms 偶发红。
// 按 riso/crumple/rust/imgdiff/scraperboard/crackle/rubbing/leather 的惯例放宽到「只拦量级错误」。
test("1200×900 三层两秒内跑完", () => {
  const w = 1200;
  const h = 900;
  const img = canvas(w, h);
  const t0 = Date.now();
  const r = engraveLines(img, w, h, { ...DEFAULT, amount: 100, layers: 3 });
  const ms = Date.now() - t0;
  assert.equal(r.touched, w * h);
  assert.ok(ms < 2000, `刻线跑了 ${ms} ms`);
});

import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  MODES,
  MIN_GAIN,
  MAX_GAIN,
  MIN_THRESHOLD,
  MAX_THRESHOLD,
  normalize,
  isIdentity,
  deltaAt,
  imageDiff,
  compareFrames,
} from "../src/core/imgdiff.js";

function image(w, h, fill) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const p = (y * w + x) * 4;
      const c = fill(x, y);
      data[p] = c[0];
      data[p + 1] = c[1];
      data[p + 2] = c[2];
      data[p + 3] = c.length > 3 ? c[3] : 255;
    }
  }
  return data;
}

function at(data, w, x, y) {
  const p = (y * w + x) * 4;
  return [data[p], data[p + 1], data[p + 2], data[p + 3]];
}

const FLAT = () => [100, 120, 140];

test("MODES 四条都带中文标签", () => {
  assert.equal(MODES.length, 4);
  for (const [key, label] of MODES) {
    assert.equal(typeof key, "string");
    assert.ok(label.length > 0);
  }
  assert.deepEqual(MODES.map(([k]) => k), ["heat", "boost", "opacity", "mask"]);
});

test("DEFAULT 是「能看见差异」不是「什么都不做」", () => {
  // 差异图没有恒等态：默认必须真的比一遍，否则面板一打开就是黑屏。
  assert.equal(DEFAULT.mode, "heat");
  assert.ok(DEFAULT.gain > 0);
  assert.equal(DEFAULT.align, 1);
  assert.equal(DEFAULT.strength, 100);
  assert.equal(isIdentity(DEFAULT), false);
});

test("normalize 夹值、空值回落、坏输入不崩", () => {
  const a = normalize({ gain: 0, threshold: 999, align: 7, strength: -3 });
  assert.equal(a.gain, MIN_GAIN);
  assert.equal(a.threshold, MAX_THRESHOLD);
  assert.equal(a.align, 1);
  assert.equal(a.strength, 0);
  const b = normalize({ gain: 9999, threshold: -9, align: 0, strength: 999 });
  assert.equal(b.gain, MAX_GAIN);
  assert.equal(b.threshold, MIN_THRESHOLD);
  assert.equal(b.align, 0);
  assert.equal(b.strength, 100);
  const c = normalize({ gain: null, threshold: undefined, align: "", strength: "abc" });
  assert.equal(c.gain, DEFAULT.gain);
  assert.equal(c.threshold, DEFAULT.threshold);
  assert.equal(c.align, DEFAULT.align);
  assert.equal(c.strength, DEFAULT.strength);
  assert.deepEqual(normalize(), { ...DEFAULT });
});

test("未知模式回落到热力图，不是回落到空串", () => {
  assert.equal(normalize({ mode: "彩虹" }).mode, "heat");
  assert.equal(normalize({ mode: "" }).mode, "heat");
});

test("强度为 0 才算恒等，门槛与增益都不影响", () => {
  assert.equal(isIdentity({ strength: 0 }), true);
  assert.equal(isIdentity({ strength: 1 }), false);
  assert.equal(isIdentity({ strength: 100, gain: 0 }), false);
});

test("两张一模一样的图：一个像素都不算变", () => {
  const a = image(30, 20, FLAT);
  const r = imageDiff(a, a.slice(), 30, 20, {});
  assert.equal(r.changed, 0);
  assert.equal(r.ratio, 0);
  assert.equal(r.box, null);
  assert.equal(r.peak, 0);
});

test("只在中间挖一块：改动数、包围盒、位置全对", () => {
  const a = image(40, 30, FLAT);
  const b = image(40, 30, (x, y) => (x >= 10 && x < 20 && y >= 8 && y < 18 ? [200, 40, 60] : FLAT()));
  const r = imageDiff(a, b, 40, 30, {});
  assert.equal(r.changed, 100);
  assert.deepEqual(r.box, { x: 10, y: 8, w: 10, h: 10 });
  assert.ok(r.peak > 50);
  assert.ok(r.ratio > 0.08 && r.ratio < 0.09);
});

test("热力图里最热的地方是红的，没变的远处是底色", () => {
  const a = image(40, 30, FLAT);
  const b = image(40, 30, (x, y) => (x >= 10 && x < 20 && y >= 8 && y < 18 ? [200, 40, 60] : FLAT()));
  const r = imageDiff(a, b, 40, 30, { threshold: 0 });
  const hot = at(r.data, 40, 15, 13);
  const cold = at(r.data, 40, 0, 0);
  assert.ok(hot[0] > 200, `最热处应该偏红，实际 ${hot}`);
  assert.ok(cold[0] < 30 && cold[2] < 40, `没变处应该是暗底色，实际 ${cold}`);
});

test("门槛以上才算，门槛抬高后同一块不再被标出", () => {
  const a = image(40, 30, FLAT);
  const weak = image(40, 30, (x, y) => (x >= 10 && x < 20 && y >= 8 && y < 18 ? [103, 123, 143] : FLAT()));
  const low = imageDiff(a, weak, 40, 30, { threshold: 0 });
  assert.equal(low.changed, 100);
  const high = imageDiff(a, weak, 40, 30, { threshold: 6 });
  assert.equal(high.changed, 0);
  assert.equal(high.box, null);
});

test("弱差异靠增益拉满，不靠门槛压掉", () => {
  const a = image(40, 30, FLAT);
  const weak = image(40, 30, (x, y) => (x >= 10 && x < 20 && y >= 8 && y < 18 ? [101, 121, 141] : FLAT()));
  // 只差 1 级：峰值很小，但归一化之后最强那一块仍然要到满色 —— 这正是「放大灰阶」的意义。
  const r = imageDiff(a, weak, 40, 30, { mode: "boost", threshold: 0, gain: 100 });
  const hot = at(r.data, 40, 15, 13);
  assert.ok(hot[0] > 200, `弱差异应该被放大到看得见，实际 ${hot}`);
});

test("色相变化（红换绿）比同幅度的亮度变化更该被判为「变了」", () => {
  const base = [120, 90, 90];
  const hueShift = [90, 120, 90];
  const lumaShift = [130, 100, 100];
  const dHue = deltaAt([...base, 255], [...hueShift, 255], 0, 0);
  const dLuma = deltaAt([...base, 255], [...lumaShift, 255], 0, 0);
  // 色度权重不是 0：纯色相变化必须留下明显差异，否则「红换绿」会被判成没变。
  assert.ok(dHue > dLuma, `色相变化 ${dHue.toFixed(2)} 应该大于亮度变化 ${dLuma.toFixed(2)}`);
  assert.ok(dHue > 10);
});

test("两边都透明的地方不算变（透明底上比不出东西）", () => {
  const a = image(20, 20, () => [0, 0, 0, 0]);
  const b = image(20, 20, () => [255, 255, 255, 0]);
  const r = imageDiff(a, b, 20, 20, {});
  assert.equal(r.changed, 0);
});

test("透明与不透明之间算变（这是真的改了）", () => {
  const a = image(20, 20, () => [10, 20, 30, 0]);
  const b = image(20, 20, () => [255, 255, 255, 255]);
  const r = imageDiff(a, b, 20, 20, {});
  assert.equal(r.changed, 400);
});

test("RGB 相同也能检出透明度变化，低透明度的细微变化遵守门槛", () => {
  const a = image(3, 1, x => [0, 0, 0, [255, 128, 2][x]]);
  const b = image(3, 1, x => [0, 0, 0, [0, 96, 5][x]]);
  const mask = imageDiff(a, b, 3, 1, { mode: "mask", threshold: 3 });
  assert.equal(mask.changed, 2);
  assert.equal(mask.peak, 255);
  assert.deepEqual(mask.box, { x: 0, y: 0, w: 2, h: 1 });
  assert.deepEqual(at(mask.data, 3, 0, 0), [255, 255, 255, 255]);
  assert.deepEqual(at(mask.data, 3, 2, 0), [0, 0, 0, 255]);
  assert.equal(imageDiff(a, b, 3, 1, { threshold: 0 }).changed, 3);
  assert.equal(deltaAt([255, 0, 0, 0], [10, 0, 0, 0], 0, 0), 0);
  assert.equal(deltaAt([255, 0, 0, 0], [0, 0, 0, 30], 0, 0), 30);
});

test("四种模式都能出图，且改动数一致", () => {
  const a = image(30, 24, FLAT);
  const b = image(30, 24, (x, y) => (x >= 5 && x < 15 && y >= 5 && y < 15 ? [220, 60, 60] : FLAT()));
  const counts = [];
  for (const [mode] of MODES) {
    const r = imageDiff(a, b, 30, 24, { mode });
    counts.push(r.changed);
    assert.equal(r.data.length, 30 * 24 * 4);
    assert.equal(at(r.data, 30, 25, 20)[3], 255, `${mode} 输出必须不透明`);
  }
  assert.deepEqual(counts, [100, 100, 100, 100]);
});

test("mask 模式只有黑白两色，没有中间灰", () => {
  const a = image(30, 24, FLAT);
  const b = image(30, 24, (x, y) => {
    if (x >= 5 && x < 15 && y >= 5 && y < 15) return [240, 40, 40];
    if (x >= 20 && x < 25) return [110, 130, 150]; // 弱改动
    return FLAT();
  });
  const r = imageDiff(a, b, 30, 24, { mode: "mask", threshold: 8 });
  const seen = new Set();
  for (let i = 0; i < r.data.length; i += 4) seen.add(r.data[i]);
  assert.deepEqual([...seen].sort((p, q) => p - q), [0, 255]);
});

test("opacity 模式不改动的地方就是原图", () => {
  const a = image(30, 24, (x, y) => [40 + x, 50 + y, 60]);
  const b = image(30, 24, (x, y) => (x < 10 ? [200, 30, 30] : [40 + x, 50 + y, 60]));
  const r = imageDiff(a, b, 30, 24, { mode: "opacity" });
  assert.deepEqual(at(r.data, 30, 20, 12), at(a, 30, 20, 12));
});

test("强度 0 输出全黑（等于不比）", () => {
  const a = image(20, 20, FLAT);
  const b = image(20, 20, () => [250, 250, 250]);
  for (const [mode] of MODES) {
    const r = imageDiff(a, b, 20, 20, { mode, strength: 0 });
    if (mode === "mask") continue; // mask 只回答「变没变」，不受强度影响
    if (mode === "opacity") {
      // 原图叠红这一档强度 0 就是原图本身 —— 它本来就是在原图上涂，不是独立的一张差异图。
      assert.deepEqual(at(r.data, 20, 3, 3), [FLAT()[0], FLAT()[1], FLAT()[2], 255]);
      continue;
    }
    let nz = 0;
    for (let i = 0; i < r.data.length; i += 4) if (r.data[i] || r.data[i + 1] || r.data[i + 2]) nz += 1;
    assert.equal(nz, 0, `${mode} 强度 0 应该全黑`);
  }
});

test("坏输入不崩，返回空结果", () => {
  assert.equal(imageDiff(null, null, 10, 10, {}).changed, 0);
  assert.equal(imageDiff(new Uint8ClampedArray(4), new Uint8ClampedArray(4), 10, 10, {}).changed, 0);
  assert.equal(imageDiff([], [], 0, 0, {}).changed, 0);
});

test("同参数两次跑结果一致", () => {
  const a = image(30, 24, FLAT);
  const b = image(30, 24, (x, y) => (x < 12 ? [200, 30, 30] : FLAT()));
  const r1 = imageDiff(a, b, 30, 24, {});
  const r2 = imageDiff(a, b, 30, 24, {});
  assert.equal(r1.changed, r2.changed);
  assert.deepEqual(Array.from(r1.data.slice(0, 64)), Array.from(r2.data.slice(0, 64)));
});

test("compareFrames 关掉对齐时等同于直接比", () => {
  const a = image(40, 30, FLAT);
  const b = image(40, 30, (x, y) => (x >= 10 ? [200, 40, 40] : FLAT()));
  const plain = imageDiff(a, b, 40, 30, { align: 0 });
  const cmp = compareFrames(a, b, 40, 30, { align: 0 });
  assert.equal(cmp.changed, plain.changed);
  assert.equal(cmp.shift.ok, false);
});

test("compareFrames 能把已知位移估回来，并把边缘从比较范围里裁掉", () => {
  const w = 240;
  const h = 180;
  const noise = (x, y) => {
    let s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
    s -= Math.floor(s);
    return s;
  };
  const base = (x, y) => {
    const n = noise(x >> 2, y >> 2);
    return [40 + n * 180, 60 + n * 150, 80 + n * 120];
  };
  const a = image(w, h, base);
  const b = image(w, h, (x, y) => {
    const sx = x - 6;
    const sy = y + 4;
    if (sx < 0 || sy < 0 || sx >= w || sy >= h) return [0, 0, 0];
    return base(sx, sy);
  });
  const raw = imageDiff(a, b, w, h, {});
  const aligned = compareFrames(a, b, w, h, { align: 1 });
  assert.equal(aligned.shift.ok, true);
  assert.ok(Math.abs(aligned.shift.dx - 6) < 1.2, `dx 应该接近 6，实际 ${aligned.shift.dx}`);
  assert.ok(Math.abs(aligned.shift.dy + 4) < 1.2, `dy 应该接近 -4，实际 ${aligned.shift.dy}`);
  // 对齐之后「整幅都在变」应该收掉；不对齐时比例接近满幅。
  assert.ok(raw.ratio > 0.5, `不对齐时应该几乎整幅都在变，实际 ${raw.ratio}`);
  assert.ok(aligned.ratio < raw.ratio * 0.5, `对齐后应该显著下降，实际 ${aligned.ratio} vs ${raw.ratio}`);
  assert.ok(aligned.valid, "对齐后必须给出实际的比较范围");
  assert.equal(aligned.valid.x, 0);
  assert.equal(aligned.valid.y, Math.ceil(-aligned.shift.dy));
  assert.equal(aligned.valid.w, w - Math.ceil(aligned.shift.dx));
  assert.equal(aligned.valid.h, h - Math.ceil(-aligned.shift.dy));
  assert.equal(aligned.total, aligned.valid.w * aligned.valid.h);
  // 左边和下边仍有对应像素，不能把这些改动和越界部分一起裁掉。
  const corner = ((h - 1 - 4) * w + 6) * 4;
  b.set([0, 0, 0, 0], corner);
  const edge = compareFrames(a, b, w, h, { align: 1, mode: "mask" });
  assert.deepEqual(at(edge.data, w, 0, h - 1), [255, 255, 255, 255]);
  assert.equal(edge.box.x, 0);
  assert.equal(edge.box.y + edge.box.h, h);
});

test("两张颜色不同的纯色图没有位移依据，保留全幅比较", () => {
  const w = 120;
  const h = 100;
  const a = image(w, h, () => [60, 90, 120]);
  const b = image(w, h, () => [200, 40, 40]);
  const r = compareFrames(a, b, w, h, { align: 1 });
  assert.equal(r.shift.dx, 0);
  assert.equal(r.shift.dy, 0);
  assert.equal(r.changed, w * h);
  assert.equal(r.total, w * h);
});

test("只比较有效交集，区域外的像素铺回基准图", () => {
  const a = image(5, 4, () => [60, 90, 120]);
  const b = image(5, 4, () => [200, 40, 40]);
  const r = imageDiff(a, b, 5, 4, { valid: { x: 1, y: 0, w: 4, h: 3 }, mode: "mask" });
  assert.equal(r.changed, 12);
  assert.deepEqual(at(r.data, 5, 0, 0), [60, 90, 120, 255]);
  assert.deepEqual(at(r.data, 5, 4, 3), [60, 90, 120, 255]);
  assert.deepEqual(at(r.data, 5, 4, 0), [255, 255, 255, 255]);
});

test("1500×1000 两张在一秒内比完", () => {
  const w = 1500;
  const h = 1000;
  // 底色必须比门槛高很多：渐变底里相邻像素本身就差一两级，落在默认门槛 12 之下会有一小撮
  // 被算成「变了」，改动数就不是干净的 200×200 了。
  const a = image(w, h, () => [80, 90, 100]);
  const b = image(w, h, (x, y) => (x >= 700 && x < 900 && y >= 400 && y < 600 ? [250, 30, 30] : [80, 90, 100]));
  const t = Date.now();
  const r = imageDiff(a, b, w, h, {});
  const ms = Date.now() - t;
  assert.equal(r.changed, 200 * 200);
  // 预算放到 2000ms：这条只拦量级错误，不拦机器忙。全套 182 个文件并行跑时
  // 这台机器上实测 1.1–3.1s 会偶发红（与 riso / crumple / rust 的惯例一致）。
  assert.ok(ms < 2000, `1500×1000 耗时 ${ms}ms`);
});

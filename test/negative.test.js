import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  GAMMA_MIN,
  GAMMA_MAX,
  MAX_GAIN_SHIFT,
  normalize,
  isIdentity,
  analyze,
  buildChannelLut,
  lutsFor,
  negative,
} from "../src/core/negative.js";

/** 造一张 width*height 的图，fill(x, y) 返回 [r, g, b, a]。 */
function makeImage(width, height, fill) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const [r, g, b, a = 255] = fill(x, y);
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = a;
    }
  }
  return { data, width, height };
}

/** 一张「片基偏橙」的假底片：亮处偏橙（未曝光），暗处接近中性，中间是渐变。 */
function fakeNegative(width = 32, height = 24) {
  return makeImage(width, height, (x) => {
    const t = x / (width - 1); // 0 最暗 … 1 片基
    // 片基 ≈ (230, 175, 120)，最暗 ≈ (40, 35, 30)
    return [
      Math.round(40 + (230 - 40) * t),
      Math.round(35 + (175 - 35) * t),
      Math.round(30 + (120 - 30) * t),
    ];
  });
}

test("默认不生效，一进面板不改图", () => {
  assert.equal(DEFAULT.strength, 0);
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity(DEFAULT), true);
});

test("isIdentity 只看强度", () => {
  assert.equal(isIdentity({ strength: 0, gamma: 200 }), true);
  assert.equal(isIdentity({ strength: 100, gamma: 200 }), false);
  assert.equal(isIdentity({ strength: 1 }), false);
});

test("normalize 夹值与坏字段回落", () => {
  const o = normalize({ strength: 500, gamma: 5, contrast: -9, balance: 400 });
  assert.equal(o.strength, 100);
  assert.equal(o.gamma, GAMMA_MIN);
  assert.equal(o.contrast, 0);
  assert.equal(o.balance, 100);
  const d = normalize({ strength: "", gamma: null, contrast: undefined, balance: "x" });
  assert.deepEqual(d, DEFAULT);
  assert.deepEqual(normalize(null), DEFAULT);
});

test("强度为 0 时一个字节都不动", () => {
  const img = fakeNegative();
  const before = Uint8ClampedArray.from(img.data);
  const res = negative(img.data, img.width, img.height, { strength: 0 });
  assert.equal(res.touched, false);
  assert.deepEqual(Array.from(img.data), Array.from(before));
});

test("analyze 逐通道给片基与最暗：橙色片基在三个通道上不一样", () => {
  const img = fakeNegative();
  const { base, floor } = analyze(img.data, img.width, img.height);
  assert.ok(base[0] > base[1] && base[1] > base[2], `片基应逐通道递减：${base}`);
  assert.ok(floor[0] > floor[2], `最暗也逐通道不同：${floor}`);
  assert.ok(base[0] - floor[0] > 100, "红通道跨度应该够大");
});

test("analyze 不算透明像素", () => {
  const img = makeImage(8, 8, (x, y) => (x < 4 ? [10, 10, 10, 255] : [250, 40, 60, 0]));
  const { base } = analyze(img.data, img.width, img.height);
  // 右半是透明的亮色，若算进去片基会跑到 250
  assert.ok(base[0] < 30, `透明像素不该参与统计，实际 ${base}`);
});

test("buildChannelLut 端点相等时退回恒等表", () => {
  const lut = buildChannelLut(128, 128, 50, 100);
  for (let v = 0; v < 256; v++) assert.equal(lut[v], v);
});

test("buildChannelLut 把片基翻成 0、最暗翻成 255", () => {
  const lut = buildChannelLut(220, 40, 50, 100);
  assert.ok(lut[220] <= 2, `片基应翻到最暗，实际 ${lut[220]}`);
  assert.ok(lut[40] >= 252, `最暗应翻到最亮，实际 ${lut[40]}`);
  // 单调降：底片越亮，正像越暗
  for (let v = 40; v < 220; v++) {
    assert.ok(lut[v] >= lut[v + 1], `在 ${v} 处不单调：${lut[v]} < ${lut[v + 1]}`);
  }
});

test("gain 大于 1 让通道整体变亮", () => {
  const plain = buildChannelLut(220, 40, 50, 100, 1);
  const bright = buildChannelLut(220, 40, 50, 100, 1 + MAX_GAIN_SHIFT);
  assert.ok(bright[140] > plain[140], `偏色增益没起作用：${plain[140]} vs ${bright[140]}`);
});

test("gamma 拉大提亮中间调（和色阶的约定一致：数字越大越亮）", () => {
  const lo = buildChannelLut(220, 40, 50, 60);
  const hi = buildChannelLut(220, 40, 50, 180);
  assert.ok(hi[140] > lo[140], `gamma 方向反了：${lo[140]} vs ${hi[140]}`);
});

test("反差在两端更陡", () => {
  const flat = buildChannelLut(220, 40, 0, 100);
  const punch = buildChannelLut(220, 40, 100, 100);
  // 靠近暗端（片基那侧）应当更暗
  assert.ok(punch[200] <= flat[200], `拉反差后靠片基侧应更暗：${flat[200]} vs ${punch[200]}`);
  // 靠近亮端（最暗那侧）应当更亮
  assert.ok(punch[60] >= flat[60], `拉反差后靠最暗侧应更亮：${flat[60]} vs ${punch[60]}`);
});

test("整幅翻过来之后三个通道的均值接近，橙色片基被吸掉", () => {
  const img = fakeNegative();
  const before = [0, 1, 2].map((c) => {
    let sum = 0;
    for (let p = c; p < img.data.length; p += 4) sum += img.data[p];
    return sum / (img.data.length / 4);
  });
  negative(img.data, img.width, img.height, { strength: 100 });
  const after = [0, 1, 2].map((c) => {
    let sum = 0;
    for (let p = c; p < img.data.length; p += 4) sum += img.data[p];
    return sum / (img.data.length / 4);
  });
  // 翻之前红比蓝亮 60 左右，翻之后三通道应该咬得很近
  assert.ok(before[0] - before[2] > 50, `原图应该明显偏橙：${before}`);
  assert.ok(Math.abs(after[0] - after[2]) < 12, `翻完应基本中性：${after}`);
});

test("翻出来的正像与原始正像的亮度走向相反", () => {
  const img = fakeNegative();
  // 底片 x=0 最暗 → 正像 x=0 应该最亮
  negative(img.data, img.width, img.height, { strength: 100 });
  const at = (x) => {
    const p = (12 * img.width + x) * 4;
    return (img.data[p] + img.data[p + 1] + img.data[p + 2]) / 3;
  };
  assert.ok(at(0) > at(img.width - 1) + 80, `左端应比右端亮得多：${at(0)} vs ${at(img.width - 1)}`);
});

test("强度 50 落在原样与全翻之间", () => {
  const a = fakeNegative();
  const b = fakeNegative();
  const c = fakeNegative();
  negative(b.data, b.width, b.height, { strength: 100 });
  negative(c.data, c.width, c.height, { strength: 50 });
  const mid = (12 * 32 + 8) * 4;
  assert.ok(c.data[mid] > a.data[mid] && c.data[mid] < b.data[mid], `半强度应在中间：${a.data[mid]} / ${c.data[mid]} / ${b.data[mid]}`);
});

test("透明像素原样保留，alpha 不动", () => {
  const img = makeImage(6, 4, () => [200, 170, 120, 0]);
  const before = Uint8ClampedArray.from(img.data);
  negative(img.data, img.width, img.height, { strength: 100 });
  assert.deepEqual(Array.from(img.data), Array.from(before));
});

test("纯色图不崩，也不会被抹成一片死白", () => {
  const img = makeImage(8, 8, () => [128, 128, 128]);
  const res = negative(img.data, img.width, img.height, { strength: 100 });
  assert.equal(res.touched, true);
  for (let p = 0; p < img.data.length; p += 4) {
    assert.equal(img.data[p], 128, "端点相等应退回恒等表");
  }
});

test("偏色滑杆把红蓝往相反方向推", () => {
  const mk = () => fakeNegative();
  const warm = mk();
  const cool = mk();
  negative(warm.data, warm.width, warm.height, { strength: 100, balance: 100 });
  negative(cool.data, cool.width, cool.height, { strength: 100, balance: -100 });
  const mid = (12 * 32 + 8) * 4;
  assert.ok(warm.data[mid] > cool.data[mid], "balance 正值应更红");
  assert.ok(warm.data[mid + 2] < cool.data[mid + 2], "balance 正值应更少蓝");
});

test("对比参照：直接反相（255-v）会把橙色片基留成青色", () => {
  const img = fakeNegative();
  const naive = [0, 1, 2].map((c) => {
    let sum = 0;
    for (let p = c; p < img.data.length; p += 4) sum += 255 - img.data[p];
    return sum / (img.data.length / 4);
  });
  negative(img.data, img.width, img.height, { strength: 100 });
  const real = [0, 1, 2].map((c) => {
    let sum = 0;
    for (let p = c; p < img.data.length; p += 4) sum += img.data[p];
    return sum / (img.data.length / 4);
  });
  // 简单反相留下色罩（蓝比红亮 60 左右），本模块应把它压到 12 以内
  assert.ok(naive[2] - naive[0] > 40, `简单反相应留青色罩：${naive}`);
  assert.ok(Math.abs(real[0] - real[2]) < 12, `本模块应基本中性：${real}`);
});

test("同参数两次结果一致", () => {
  const a = fakeNegative();
  const b = fakeNegative();
  negative(a.data, a.width, a.height, { strength: 80, gamma: 120, contrast: 40, balance: 20 });
  negative(b.data, b.width, b.height, { strength: 80, gamma: 120, contrast: 40, balance: 20 });
  assert.deepEqual(Array.from(a.data), Array.from(b.data));
});

test("小图与坏数据不崩", () => {
  const one = makeImage(1, 1, () => [200, 160, 110]);
  const res = negative(one.data, 1, 1, { strength: 100 });
  assert.equal(res.touched, true);
  assert.equal(one.data[0], 200, "1×1 没有跨度，应恒等");
  const bad = negative(new Uint8ClampedArray(4), 10, 10, { strength: 100 });
  assert.equal(bad.touched, false);
  assert.equal(bad.stats, null);
  const zero = negative(new Uint8ClampedArray(0), 0, 0, { strength: 100 });
  assert.equal(zero.touched, false);
});

test("lutsFor 给出三条表与统计，面板靠它画曲线", () => {
  const img = fakeNegative();
  const { stats, luts } = lutsFor(img.data, img.width, img.height, { strength: 100 });
  assert.equal(luts.length, 3);
  assert.equal(stats.base.length, 3);
  for (const lut of luts) assert.equal(lut.length, 256);
});

test("gamma 夹在可见范围内", () => {
  assert.equal(normalize({ gamma: 0 }).gamma, GAMMA_MIN);
  assert.equal(normalize({ gamma: 999 }).gamma, GAMMA_MAX);
});

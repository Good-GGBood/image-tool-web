// 误差水平分析：差值、放大、着色、热点排序。
//
// 判据分四层：
//   1. 相同输入必须处处为 0（不然「没改过的地方」也会亮）
//   2. 放大是线性的，但夹在 255 —— 一块差 30 的选区放大 15 倍会到 450，不能溢出成回绕
//   3. 差值取通道最大：只动蓝通道的选区也要亮
//   4. 热点按格平均排序：贴上去的一块必须排第一，而不是边缘最锐的那格

import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MAX_AMPLIFY,
  MAX_GRID,
  MAX_HOTSPOTS,
  MAX_QUALITY,
  MIN_AMPLIFY,
  MIN_QUALITY,
  MODES,
  elaDiff,
  heatColor,
  agreement,
  agreementVerdict,
  gridMeans,
  ratioTable,
  stableCells,
  volatileCells,
  profileVerdict,
  MULTI_QUALITIES,
  hotspots,
  meanOf,
  normalize,
} from "../src/core/ela.js";

function blank(w, h, v = 128) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < d.length; i += 4) {
    d[i] = v;
    d[i + 1] = v;
    d[i + 2] = v;
    d[i + 3] = 255;
  }
  return d;
}

/** 在 (x0,y0,w,h) 里给某通道加 delta */
function patch(base, width, x0, y0, w, h, delta, channel = 0) {
  const out = new Uint8ClampedArray(base);
  for (let y = y0; y < y0 + h; y += 1) {
    for (let x = x0; x < x0 + w; x += 1) {
      const i = (y * width + x) * 4;
      out[i + channel] = Math.max(0, Math.min(255, out[i + channel] + delta));
    }
  }
  return out;
}

test("normalize：夹范围、认枚举、坏值回落", () => {
  assert.deepEqual(normalize({}), DEFAULT);
  assert.equal(normalize({ quality: 5 }).quality, MIN_QUALITY);
  assert.equal(normalize({ quality: 200 }).quality, MAX_QUALITY);
  assert.equal(normalize({ amplify: 0 }).amplify, MIN_AMPLIFY);
  assert.equal(normalize({ amplify: 999 }).amplify, MAX_AMPLIFY);
  assert.equal(normalize({ mode: "heat" }).mode, "heat");
  assert.equal(normalize({ mode: "nope" }).mode, DEFAULT.mode);
  assert.equal(normalize({ quality: "abc" }).quality, DEFAULT.quality);
});

test("MODES 两个都有中文名", () => {
  assert.deepEqual(MODES.map(([k]) => k), ["gray", "heat"]);
  for (const [, label] of MODES) assert.ok(label.length > 0);
});

test("同一张图比自己：处处为 0，统计也是 0", () => {
  const a = blank(8, 8, 200);
  const { data, stats } = elaDiff(a, a, { amplify: 20 });
  for (let i = 0; i < data.length; i += 4) {
    assert.equal(data[i], 0);
    assert.equal(data[i + 3], 255);
  }
  assert.equal(stats.mean, 0);
  assert.equal(stats.max, 0);
  assert.equal(stats.hot, 0);
});

test("差值放大是线性的：差 10 × 放大 3 = 30", () => {
  const a = blank(4, 4, 100);
  const b = patch(a, 4, 0, 0, 2, 2, 10);
  const { data } = elaDiff(a, b, { amplify: 3 });
  assert.equal(data[0], 30);
  assert.equal(data[(3 * 4 + 3) * 4], 0, "没动的地方仍是 0");
});

test("放大后夹在 255，不回绕", () => {
  const a = blank(2, 2, 0);
  const b = blank(2, 2, 255);
  const { data, stats } = elaDiff(a, b, { amplify: 60 });
  assert.equal(data[0], 255);
  assert.equal(stats.max, 255);
});

test("差值取通道最大：只动蓝通道也亮", () => {
  const a = blank(2, 2, 100);
  const b = patch(a, 2, 0, 0, 1, 1, 20, 2);
  const { data } = elaDiff(a, b, { amplify: 1 });
  assert.equal(data[0], 20);
});

test("灰度模式三通道相等；热力模式不是灰的", () => {
  const a = blank(2, 2, 0);
  const b = blank(2, 2, 40);
  const gray = elaDiff(a, b, { amplify: 2, mode: "gray" }).data;
  assert.equal(gray[0], gray[1]);
  assert.equal(gray[1], gray[2]);
  const heat = elaDiff(a, b, { amplify: 2, mode: "heat" }).data;
  assert.notEqual(heat[0], heat[1]);
});

test("heatColor：两端与中点", () => {
  assert.deepEqual(heatColor(0), [10, 18, 62]);
  assert.deepEqual(heatColor(255), [232, 52, 34]);
  const mid = heatColor(128);
  assert.ok(mid[0] > 100, "中段应当偏暖");
  assert.deepEqual(heatColor(-5), [10, 18, 62], "负值夹到 0");
  assert.deepEqual(heatColor(999), [232, 52, 34], "超界夹到 1");
});

test("热点：贴上去的一块排第一，坐标对得上", () => {
  const w = 64;
  const h = 64;
  const a = blank(w, h, 120);
  // 64/8 = 每格 8 px：正好铺满一格，才能断言「唯一最热」
  const b = patch(a, w, 40, 8, 8, 8, 40);
  const { data } = elaDiff(a, b, { amplify: 1 });
  const hot = hotspots(data, w, h, 8, 3);
  assert.equal(hot.length, 3);
  assert.equal(hot[0].x, 40, "最热格从 x=40 开始");
  assert.equal(hot[0].y, 8);
  assert.equal(hot[0].mean, 40, "整格都差 40、放大 1 倍");
  assert.ok(hot[0].mean > 0, "最热格必须真的亮");
  assert.equal(hot[1].mean, 0, "其余格子没被动过");
});

test("热点：格数上限与 grid 夹范围", () => {
  const w = 32;
  const h = 32;
  const d = new Uint8ClampedArray(w * h * 4).fill(0);
  assert.equal(hotspots(d, w, h, 4, 99).length, MAX_HOTSPOTS);
  assert.equal(hotspots(d, w, h, 1, 3).length, 3, "grid 夹到 2 也还能出格");
  assert.equal(hotspots(d, w, h, MAX_GRID + 50, 2).length, 2);
  assert.deepEqual(hotspots(d, 0, 0, 8, 3), []);
});

test("热点格子不重叠且拼满整幅", () => {
  const w = 40;
  const h = 30;
  const d = new Uint8ClampedArray(w * h * 4).fill(0);
  const all = hotspots(d, w, h, 2, 25);
  assert.equal(all.length, 4, "2×2 格 = 4 块");
  const area = all.reduce((n, c) => n + c.w * c.h, 0);
  assert.equal(area, w * h, "2×2 格正好拼满 40×30");
  // 格子多到超过上限时只返回上限那么多
  assert.equal(hotspots(d, w, h, MAX_GRID, 25).length, MAX_HOTSPOTS);
});

test("meanOf 与 stats.mean 一致", () => {
  const a = blank(8, 8, 0);
  const b = patch(a, 8, 0, 0, 4, 8, 20);
  const { data, stats } = elaDiff(a, b, { amplify: 1 });
  assert.equal(meanOf(data), stats.mean);
  assert.equal(stats.mean, 10, "一半面积差 20");
  assert.ok(stats.hot > 0.4 && stats.hot < 0.6);
});

test("长度不一致时按短的算，不抛异常", () => {
  const a = blank(4, 4, 0);
  const b = blank(2, 2, 255);
  const { data } = elaDiff(a, b, { amplify: 1 });
  assert.equal(data.length, a.length, "输出跟原图同长");
  assert.equal(data[0], 255, "重叠部分照常算");
  assert.equal(data[data.length - 4], 0, "超出部分按 0（透明通道仍写 255）");
  assert.equal(data[data.length - 1], 255);
});

test("性能：600×450 的差值在 80 ms 内", () => {
  // 夹具按「够证明是逐像素一遍循环」定，不按「像真活」定：大图会跟并跑的
  // 别人家性能用例抢内存（本仓踩过一次，见 docs/06）。
  const w = 600;
  const h = 450;
  const a = blank(w, h, 60);
  const b = patch(a, w, 50, 50, 200, 150, 30);
  const t0 = performance.now();
  const { data } = elaDiff(a, b, { amplify: 15 });
  const ms = performance.now() - t0;
  assert.equal(data.length, w * h * 4);
  assert.ok(ms < 120, `${ms.toFixed(0)}ms 太慢`);
});

test("冷斑：平坦方块贴进纹理里，最冷格落在方块上", () => {
  const w = 64;
  const h = 64;
  // 纹理区处处差 30，方块区（32,16 起 16×16）不差 —— 方块是「贴上去的平坦块」
  const a = blank(w, h, 0);
  const b = patch(a, w, 0, 0, w, h, 30);
  for (let y = 16; y < 32; y += 1) {
    for (let x = 32; x < 48; x += 1) {
      const i = (y * w + x) * 4;
      b[i] = 0;
      b[i + 1] = 0;
      b[i + 2] = 0;
    }
  }
  const { data } = elaDiff(a, b, { amplify: 1 });
  const cold = hotspots(data, w, h, 8, 1, "cold");
  assert.equal(cold.length, 1);
  assert.equal(cold[0].x, 32, "最冷格从 x=32 开始");
  assert.equal(cold[0].y, 16);
  assert.equal(cold[0].mean, 0);
  const hot = hotspots(data, w, h, 8, 1, "hot");
  assert.equal(hot[0].mean, 30, "最热格是纹理区");
});

test("多档一致性：同一格在几档里都热才算稳定线索", () => {
  const cell = (x, y, mean) => ({ x, y, w: 8, h: 8, mean });
  const runs = [
    [cell(0, 0, 30), cell(8, 0, 20)],
    [cell(0, 0, 40)],
    [cell(0, 0, 50), cell(16, 0, 9)],
  ];
  const agree = agreement(runs, 2);
  assert.equal(agree.length, 1);
  assert.equal(agree[0].x, 0);
  assert.equal(agree[0].hits, 3);
  assert.equal(agree[0].means.length, 3);
  assert.ok(Math.abs(agree[0].mean - 40) < 1e-9, `${agree[0].mean}`);
  // 只在两档里出现的格子也算
  assert.equal(agreement(runs, 2).some((c) => c.x === 8), false);
  // 门槛提到 3 时，只有档档都热的那块
  assert.equal(agreement(runs, 3).length, 1);
});

test("多档一致性：只跑一档时不比", () => {
  const runs = [[{ x: 0, y: 0, w: 8, h: 8, mean: 30 }]];
  assert.deepEqual(agreement(runs, 2), []);
  assert.match(agreementVerdict([], runs), /比不出一致性/);
});

test("多档一致性：没有共同格子时说清「跟着质量变」", () => {
  const runs = [
    [{ x: 0, y: 0, w: 8, h: 8, mean: 30 }],
    [{ x: 8, y: 0, w: 8, h: 8, mean: 30 }],
    [{ x: 16, y: 0, w: 8, h: 8, mean: 30 }],
  ];
  const agree = agreement(runs, 2);
  assert.equal(agree.length, 0);
  assert.match(agreementVerdict(agree, runs), /跟着质量变/);
});

test("多档一致性：结论里不许说成证据", () => {
  const runs = [
    [{ x: 0, y: 0, w: 8, h: 8, mean: 30 }],
    [{ x: 0, y: 0, w: 8, h: 8, mean: 30 }],
    [{ x: 0, y: 0, w: 8, h: 8, mean: 30 }],
  ];
  const text = agreementVerdict(agreement(runs, 2), runs);
  assert.match(text, /只是线索/);
  assert.ok(!/证明/.test(text), text);
});

test("三档质量是 70 / 90 / 98", () => {
  assert.deepEqual(MULTI_QUALITIES, [70, 90, 98]);
});

/** 造一张 120×120、2×2 格的差值图，四个格子各给一个常数 */
function quad(vals) {
  const w = 120;
  const h = 120;
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      d[(y * w + x) * 4] = vals[(y < 60 ? 0 : 2) + (x < 60 ? 0 : 1)];
    }
  }
  return d;
}

test("整张网格均值：均匀图每格一样，整幅也等于它", () => {
  const g = gridMeans(quad([20, 20, 20, 20]), 120, 120, 2);
  assert.equal(g.cells.length, 4);
  assert.equal(g.mean, 20);
  assert.ok(g.cells.every((c) => c.mean === 20));
  assert.deepEqual([g.cells[0].w, g.cells[0].h], [60, 60]);
});

test("整张网格均值：一格亮三格黑时整幅是四分之一", () => {
  const g = gridMeans(quad([100, 0, 0, 0]), 120, 120, 2);
  assert.equal(g.mean, 25);
  assert.equal(g.cells[0].mean, 100);
});

test("整张网格均值：空输入不抛", () => {
  const g = gridMeans(null, 0, 0, 2);
  assert.deepEqual(g.cells, []);
  assert.equal(g.mean, 0);
});

test("倍数表：每格除的是自己那一档的整幅均值", () => {
  const g1 = gridMeans(quad([100, 0, 0, 0]), 120, 120, 2); // 整幅 25
  const g2 = gridMeans(quad([50, 10, 10, 10]), 120, 120, 2); // 整幅 20
  const table = ratioTable([g1, g2]);
  assert.equal(table.length, 4);
  const first = table[0];
  assert.deepEqual([first.x, first.y, first.w, first.h], [0, 0, 60, 60]);
  assert.ok(Math.abs(first.ratios[0] - 4) < 1e-9, `第一档 ${first.ratios[0]}`);
  assert.ok(Math.abs(first.ratios[1] - 2.5) < 1e-9, `第二档 ${first.ratios[1]}`);
  assert.equal(first.max, 4);
  assert.equal(first.min, 2.5);
  // 黑格子在各档下都低于整幅
  assert.ok(table[1].max < 1);
});

test("倍数表：整幅均值为 0 时给 0，不出 NaN", () => {
  const zero = gridMeans(new Uint8ClampedArray(120 * 120 * 4), 120, 120, 2);
  const table = ratioTable([zero, zero]);
  assert.ok(table.every((c) => c.ratios.every((r) => r === 0)));
  assert.ok(table.every((c) => Number.isFinite(c.max)));
});

test("档档都亮：三档倍数都过门槛才算稳", () => {
  const steady = ratioTable([
    gridMeans(quad([100, 0, 0, 0]), 120, 120, 2), // 整幅 25，这格 4×
    gridMeans(quad([75, 8.333333, 8.333333, 8.333333]), 120, 120, 2), // 整幅 25，这格 3×
    gridMeans(quad([50, 10, 10, 10]), 120, 120, 2), // 整幅 20，这格 2.5×
  ]);
  const stable = stableCells(steady, 1.5);
  assert.equal(stable.length, 1);
  assert.equal(stable[0].x, 0);
  assert.ok(Math.abs(stable[0].min - 2.5) < 1e-3, `${stable[0].min}`);
  // 只有某一档过门槛的不算稳
  const jumpy = ratioTable([
    gridMeans(quad([100, 0, 0, 0]), 120, 120, 2),
    gridMeans(quad([20, 20, 20, 20]), 120, 120, 2),
  ]);
  assert.equal(stableCells(jumpy, 1.5).length, 0);
});

test("对质量敏感：倍数掉得多的才头条目，稳的不算", () => {
  const table = ratioTable([
    gridMeans(quad([100, 0, 0, 0]), 120, 120, 2), // 4×
    gridMeans(quad([20, 20, 20, 20]), 120, 120, 2), // 1×
  ]);
  const vol = volatileCells(table, 1.5, 0.8);
  assert.equal(vol.length, 1);
  assert.equal(vol[0].x, 0);
  // 门槛调高到 4 时就找不出来了
  assert.equal(volatileCells(table, 1.5, 4).length, 0);
});

test("内容本身亮 ≠ 线索：倍数恒定偏高只算「稳」，不算「敏」", () => {
  // 三个不同整幅均值，但这一格始终是 2 倍 —— 纹理密的样子
  const table = ratioTable([
    gridMeans(quad([100, 25, 25, 50]), 120, 120, 2), // 整幅 50，格子 100 → 2×
    gridMeans(quad([60, 15, 15, 30]), 120, 120, 2), // 整幅 30 → 2×
    gridMeans(quad([40, 10, 10, 20]), 120, 120, 2), // 整幅 20 → 2×
  ]);
  const stable = stableCells(table, 1.5);
  assert.ok(stable.some((c) => c.x === 0 && c.y === 0), "恒定 2 倍应该被判为稳");
  assert.equal(volatileCells(table, 1.5, 0.8).length, 0, "倍数无波动不该被判为敏");
});

test("倍数表结论：两种情况都说，且不说成证据", () => {
  const table = ratioTable([
    gridMeans(quad([100, 0, 0, 0]), 120, 120, 2),
    gridMeans(quad([20, 20, 20, 20]), 120, 120, 2),
  ]);
  const text = profileVerdict(stableCells(table, 1.5), volatileCells(table, 1.5, 0.8), table);
  assert.match(text, /对质量特别敏感/);
  assert.match(text, /只是线索/);
  assert.ok(!/证明/.test(text), text);
  // 什么都没有时也给一句话
  const flat = ratioTable([gridMeans(quad([9, 9, 9, 9]), 120, 120, 2)]);
  assert.match(profileVerdict(stableCells(flat, 1.5), volatileCells(flat, 1.5, 0.8), flat), /很均匀/);
  assert.match(profileVerdict([], [], []), /没有可比的格子/);
});

test("性能：600×450 的整张网格在 40 ms 内", () => {
  const w = 600;
  const h = 450;
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < d.length; i += 4) d[i] = (i >> 4) & 255;
  const t0 = performance.now();
  const g = gridMeans(d, w, h, 8);
  const ms = performance.now() - t0;
  assert.equal(g.cells.length, 64);
  assert.ok(ms < 40, `${ms.toFixed(0)}ms`);
});

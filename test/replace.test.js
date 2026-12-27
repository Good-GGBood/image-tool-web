import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  MAX_SOFTNESS,
  normalize,
  isIdentity,
  strengthAt,
  replaceColor,
  matchRatio,
  rgbToHex,
  hexToRgb,
} from "../src/core/replace.js";

/** 造一块 data：cols 给颜色数组，每个颜色复制 reps 次 */
function makeData(colors, reps = 1) {
  const out = new Uint8ClampedArray(colors.length * reps * 4);
  let i = 0;
  for (const c of colors) {
    for (let n = 0; n < reps; n += 1) {
      out[i] = c[0];
      out[i + 1] = c[1];
      out[i + 2] = c[2];
      out[i + 3] = c.length > 3 ? c[3] : 255;
      i += 4;
    }
  }
  return out;
}

const px = (data, index) => [data[index * 4], data[index * 4 + 1], data[index * 4 + 2], data[index * 4 + 3]];

test("没选源色就整条链跳过", () => {
  const data = makeData([[10, 20, 30]]);
  const before = [...data];
  assert.equal(replaceColor(data, 1, 1, DEFAULT), false);
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity(null), true);
  assert.deepEqual([...data], before);
});

test("参数缺失或乱写都回落到默认", () => {
  // 乱写要回落到 DEFAULT 而不是 0：容差落成 0 就变成"一个像素都选不中"
  const n = normalize({ from: "x", to: null, tolerance: NaN, softness: 999, shade: -3 });
  assert.equal(n.from, null);
  assert.deepEqual(n.to, DEFAULT.to);
  assert.equal(n.tolerance, DEFAULT.tolerance);
  assert.equal(n.softness, MAX_SOFTNESS, "超上限要夹到上限，不是回落");
  assert.equal(n.shade, 0, "负数夹到 0");
  assert.deepEqual(normalize(), DEFAULT);
});

test("纯色块整块换掉", () => {
  const data = makeData([[200, 40, 40]], 4);
  assert.equal(replaceColor(data, 4, 1, { from: [200, 40, 40], to: [40, 40, 200], tolerance: 5 }), true);
  for (let i = 0; i < 4; i += 1) {
    const [r, g, b] = px(data, i);
    assert.ok(b > 190, `第 ${i} 个像素蓝通道应被换掉，实际 ${b}`);
    assert.ok(r < 60, `第 ${i} 个像素红通道应降下来，实际 ${r}`);
  }
});

test("容差外的颜色一个字节都不动", () => {
  const data = makeData([[200, 40, 40], [40, 200, 40], [30, 30, 30]]);
  replaceColor(data, 3, 1, { from: [200, 40, 40], to: [40, 40, 200], tolerance: 5, softness: 0 });
  assert.deepEqual(px(data, 1), [40, 200, 40, 255]);
  assert.deepEqual(px(data, 2), [30, 30, 30, 255]);
});

test("容差是距离不是通道逐个比较", () => {
  // 源色 (200,40,40) vs (200,60,60)：单通道差 20，但 RGB 距离约 28.3
  // 容差 5% ≈ 距离 22 → 不够；容差 12% ≈ 距离 53 → 覆盖
  const narrow = makeData([[200, 60, 60]]);
  replaceColor(narrow, 1, 1, { from: [200, 40, 40], to: [0, 0, 0], tolerance: 5, softness: 0, shade: 0 });
  assert.deepEqual(px(narrow, 0), [200, 60, 60, 255], "单通道差 20 但距离 28，5% 容差选不中");

  const wide = makeData([[200, 60, 60]]);
  replaceColor(wide, 1, 1, { from: [200, 40, 40], to: [0, 0, 0], tolerance: 12, softness: 0, shade: 0 });
  assert.deepEqual(px(wide, 0), [0, 0, 0, 255], "容差 12% 约 53，覆盖距离 28");
});

test("过渡区按距离线性淡出，边界不出现硬台阶", () => {
  assert.equal(strengthAt(0, 20, 10), 1);

  const vals = [];
  for (let d = 0; d <= 442; d += 1) vals.push(strengthAt(d, 20, 10));
  // 过渡区宽度约 44（容差 20% 到 30% 的距离区间），每步最多降 1/44 ≈ 0.023
  for (let i = 1; i < vals.length; i += 1) {
    assert.ok(vals[i] <= vals[i - 1] + 1e-9, "强度必须单调不增");
    assert.ok(vals[i - 1] - vals[i] <= 0.03, `第 ${i} 步跨度过大：${vals[i - 1]} → ${vals[i]}`);
  }
  assert.equal(vals[vals.length - 1], 0, "距离拉到最远强度必须是 0");
});

test("保留明暗：亮一点的还是亮一点", () => {
  const data = makeData([[200, 40, 40], [240, 80, 80]]);
  replaceColor(data, 2, 1, { from: [200, 40, 40], to: [40, 40, 200], tolerance: 60, softness: 0, shade: 100 });
  const dark = px(data, 0);
  const light = px(data, 1);
  assert.ok(light[2] > dark[2], `亮块的蓝通道 ${light[2]} 应高于暗块的 ${dark[2]}`);
});

test("不保留明暗时两块换成同一个目标色", () => {
  const data = makeData([[200, 40, 40], [240, 80, 80]]);
  replaceColor(data, 2, 1, { from: [200, 40, 40], to: [40, 40, 200], tolerance: 60, softness: 0, shade: 0 });
  assert.deepEqual(px(data, 0), px(data, 1));
});

test("透明像素不参与也不被染色", () => {
  const data = makeData([[200, 40, 40, 0], [200, 40, 40, 255]]);
  replaceColor(data, 2, 1, { from: [200, 40, 40], to: [0, 200, 0], tolerance: 10 });
  assert.deepEqual(px(data, 0), [200, 40, 40, 0]);
  assert.equal(px(data, 1)[3], 255);
  assert.ok(px(data, 1)[1] > 150);
});

test("matchRatio 数的是被影响的比例", () => {
  const data = makeData([[200, 40, 40], [200, 40, 40], [40, 200, 40], [40, 200, 40]]);
  const ratio = matchRatio(data, 4, 1, { from: [200, 40, 40], tolerance: 5, softness: 0 });
  assert.ok(Math.abs(ratio - 0.5) < 1e-9, `应是 0.5，实际 ${ratio}`);
  assert.equal(matchRatio(data, 4, 1, DEFAULT), 0);
});

test("同参数跑两遍结果一样（幂等，不累积）", () => {
  const opts = { from: [200, 40, 40], to: [40, 40, 200], tolerance: 30, softness: 8, shade: 50 };
  const a = makeData([[200, 40, 40], [210, 50, 44], [120, 30, 30]]);
  const b = new Uint8ClampedArray(a);
  replaceColor(a, 3, 1, opts);
  replaceColor(a, 3, 1, opts);
  replaceColor(b, 3, 1, opts);
  assert.deepEqual([...a], [...b], "第二遍不该再改（换过去的颜色已远离源色）");
});

test("十六进制与 RGB 互转", () => {
  assert.equal(rgbToHex([255, 96, 64]), "#ff6040");
  assert.equal(rgbToHex([0, 0, 0]), "#000000");
  assert.deepEqual(hexToRgb("#ff6040"), [255, 96, 64]);
  assert.deepEqual(hexToRgb("0f0"), null);
  assert.deepEqual(hexToRgb(""), null);
  assert.deepEqual(hexToRgb(null), null);
});

test("1×1 与空数据都不炸", () => {
  const one = makeData([[9, 9, 9]]);
  assert.equal(replaceColor(one, 1, 1, { from: [9, 9, 9], to: [1, 2, 3], tolerance: 10 }), true);
  const empty = new Uint8ClampedArray(0);
  assert.equal(replaceColor(empty, 0, 0, { from: [9, 9, 9], to: [1, 2, 3], tolerance: 10 }), false);
  assert.equal(matchRatio(empty, 0, 0, { from: [9, 9, 9], tolerance: 10 }), 0);
});

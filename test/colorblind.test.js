import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT, MODES, colorblind, isIdentity, modeLabel, normalize, sampleColor } from "../src/core/colorblind.js";

const px = (mode, sev, r, g, b) => sampleColor(mode, sev, r, g, b);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

test("默认不动", () => {
  assert.equal(DEFAULT.mode, "normal");
  assert.equal(DEFAULT.severity, 100);
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity(null), true);
});

test("正常模式下颜色原样返回", () => {
  assert.deepEqual(px("normal", 100, 220, 40, 40), [220, 40, 40]);
  assert.deepEqual(px("protan", 0, 220, 40, 40), [220, 40, 40]);
});

test("强度 0 等于不动，模式仍算恒等", () => {
  const data = new Uint8ClampedArray([220, 40, 40, 255]);
  const r = colorblind(data, 1, 1, { mode: "deutan", severity: 0 });
  assert.equal(r.touched, false);
  assert.equal(data[0], 220);
  assert.equal(isIdentity({ mode: "deutan", severity: 0 }), true);
});

test("参数夹回与坏值回落", () => {
  assert.deepEqual(normalize({ mode: "deutan", severity: 500 }), { mode: "deutan", severity: 100 });
  assert.deepEqual(normalize({ mode: "deutan", severity: -20 }), { mode: "deutan", severity: 0 });
  assert.deepEqual(normalize({ mode: "nope" }), { mode: "normal", severity: 100 });
  assert.deepEqual(normalize(null), DEFAULT);
  // 空串与 null 算"没给"，不能变成 0（会把强度关掉）
  assert.equal(normalize({ severity: "" }).severity, DEFAULT.severity);
  assert.equal(normalize({ severity: null }).severity, DEFAULT.severity);
  assert.equal(normalize({ severity: "abc" }).severity, DEFAULT.severity);
});

test("五种模式都有中文名", () => {
  assert.equal(MODES.length, 5);
  for (const [key] of MODES) assert.ok(modeLabel(key).length > 0);
  assert.equal(modeLabel("protan"), "红盲");
  assert.equal(modeLabel("nope"), "正常");
});

test("中性灰在三种色盲下都不偏色", () => {
  // 这是判断矩阵算对没有的硬指标：替换行的系数和必须是 1
  for (const mode of ["protan", "deutan", "tritan"]) {
    for (const v of [0, 32, 64, 128, 200, 255]) {
      assert.deepEqual(px(mode, 100, v, v, v), [v, v, v], `${mode} ${v}`);
    }
  }
});

test("白与黑保持不变", () => {
  for (const mode of ["protan", "deutan", "tritan", "achroma"]) {
    assert.deepEqual(px(mode, 100, 255, 255, 255), [255, 255, 255], mode);
    assert.deepEqual(px(mode, 100, 0, 0, 0), [0, 0, 0], mode);
  }
});

test("红盲与绿盲都把红绿压到一起", () => {
  const red = [220, 40, 40];
  const green = [40, 180, 60];
  const before = dist(red, green);
  assert.ok(before > 200, `原始距离 ${before.toFixed(1)}`);

  // 红盲比绿盲更极端：红盲的 L 与 M 几乎重合，绿盲还剩一点
  const protan = dist(px("protan", 100, ...red), px("protan", 100, ...green));
  const deutan = dist(px("deutan", 100, ...red), px("deutan", 100, ...green));
  assert.ok(protan < 120, `红盲距离 ${protan.toFixed(1)}`);
  assert.ok(deutan < 120, `绿盲距离 ${deutan.toFixed(1)}`);
  assert.ok(protan < before / 2 && deutan < before / 2);
});

test("红绿盲下红与绿变成同一种土黄（这正是设计师要看到的）", () => {
  const a = px("protan", 100, 220, 40, 40);
  const b = px("protan", 100, 40, 180, 60);
  // 两者都变成偏黄的灰色，红绿分量几乎对齐
  assert.ok(Math.abs(a[0] - a[1]) < 6, JSON.stringify(a));
  assert.ok(Math.abs(b[0] - b[1]) < 6, JSON.stringify(b));
  assert.ok(a[2] < a[0] && b[2] < b[0], "蓝分量都最低");
});

test("蓝盲把黄与粉、黄与灰压到一起（这是蓝盲真正的混淆）", () => {
  // 蓝盲不是"蓝和青混"（青里本来就有绿，绿通道还分得开），
  // 是真把黄和粉/米色混成一团，也因为缺 S 而把颜色压得发红
  const yellow = [220, 200, 40];
  const pink = [220, 120, 200];
  const grey = [200, 200, 200];
  const ypBefore = dist(yellow, pink);
  const ypAfter = dist(px("tritan", 100, ...yellow), px("tritan", 100, ...pink));
  assert.ok(ypAfter < ypBefore * 0.55, `黄粉 ${ypBefore.toFixed(1)} → ${ypAfter.toFixed(1)}`);

  const ygBefore = dist(yellow, grey);
  const ygAfter = dist(px("tritan", 100, ...yellow), px("tritan", 100, ...grey));
  assert.ok(ygAfter < ygBefore * 0.4, `黄灰 ${ygBefore.toFixed(1)} → ${ygAfter.toFixed(1)}`);

  // 蓝盲不该像红绿盲那样把红绿抹平 —— 红绿差异基本保留
  const rg = dist(px("tritan", 100, 220, 40, 40), px("tritan", 100, 40, 180, 60));
  assert.ok(rg > 150, `红绿距离 ${rg.toFixed(1)}`);
});

test("全色盲只剩亮度，三通道相等且亮度不变", () => {
  const red = px("achroma", 100, 220, 40, 40);
  assert.equal(red[0], red[1]);
  assert.equal(red[1], red[2]);
  // 灰度值应比编码空间的亮度平均值更低（线性光权重下红是很暗的颜色）
  assert.ok(red[0] < 128, `红压成 ${red[0]}`);
  const white = px("achroma", 100, 255, 255, 255);
  assert.deepEqual(white, [255, 255, 255]);
});

test("全色盲半强度是从原色到灰的中间态，不是直接全灰", () => {
  const half = px("achroma", 50, 220, 40, 40);
  const full = px("achroma", 100, 220, 40, 40);
  assert.ok(half[0] > full[0], `半强度红通道 ${half[0]} 应大于全强度 ${full[0]}`);
  assert.ok(half[0] < 220);
  assert.notEqual(half[0], half[1]);
});

test("色弱（半强度）比全盲保留更多颜色差异", () => {
  const red = [220, 40, 40];
  const green = [40, 180, 60];
  const full = dist(px("deutan", 100, ...red), px("deutan", 100, ...green));
  const half = dist(px("deutan", 50, ...red), px("deutan", 50, ...green));
  const none = dist(red, green);
  assert.ok(full < half && half < none, `${full.toFixed(1)} < ${half.toFixed(1)} < ${none.toFixed(1)}`);
});

test("像素路径与单色路径结果一致", () => {
  const data = new Uint8ClampedArray([220, 40, 40, 255, 40, 180, 60, 255, 128, 128, 128, 255]);
  colorblind(data, 3, 1, { mode: "protan", severity: 100 });
  assert.deepEqual([data[0], data[1], data[2]], px("protan", 100, 220, 40, 40));
  assert.deepEqual([data[4], data[5], data[6]], px("protan", 100, 40, 180, 60));
  assert.deepEqual([data[8], data[9], data[10]], [128, 128, 128]);
});

test("全透明像素不参与，alpha 不变", () => {
  const data = new Uint8ClampedArray([220, 40, 40, 0, 220, 40, 40, 255]);
  colorblind(data, 2, 1, { mode: "deutan", severity: 100 });
  assert.deepEqual([data[0], data[1], data[2], data[3]], [220, 40, 40, 0]);
  assert.equal(data[7], 255);
});

test("统计明显变色的像素数", () => {
  const data = new Uint8ClampedArray([220, 40, 40, 255, 128, 128, 128, 255]);
  const r = colorblind(data, 2, 1, { mode: "protan", severity: 100 });
  assert.equal(r.total, 2);
  assert.equal(r.changed, 1, "灰像素不变，红像素变了");
  assert.equal(r.touched, true);
});

test("空图与零尺寸不崩", () => {
  const empty = new Uint8ClampedArray(0);
  assert.equal(colorblind(empty, 0, 0, { mode: "protan" }).touched, false);
  const data = new Uint8ClampedArray([1, 2, 3, 255]);
  assert.equal(colorblind(data, 1, 1, null).touched, false);
});

test("同一组参数每次都一样（没有随机）", () => {
  const a = new Uint8ClampedArray([180, 90, 30, 255]);
  const b = new Uint8ClampedArray([180, 90, 30, 255]);
  colorblind(a, 1, 1, { mode: "tritan", severity: 70 });
  colorblind(b, 1, 1, { mode: "tritan", severity: 70 });
  assert.deepEqual(Array.from(a), Array.from(b));
});

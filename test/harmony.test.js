import { test } from "node:test";
import assert from "node:assert/strict";

import { RULES, RULE_KEYS, harmony, toCssVars, toJson, toGradientStops } from "../src/core/harmony.js";
import { hexToOklch, formatHex, parseHex } from "../src/core/oklch.js";

const BASE = "#3b7bbf";

test("七条规则都在，key 不重复", () => {
  assert.equal(RULES.length, 7);
  assert.equal(new Set(RULE_KEYS).size, 7);
  assert.deepEqual(RULE_KEYS, ["complement", "analogous", "triad", "split", "tetrad", "square", "mono"]);
});

test("每条规则都出 5 个颜色，第一格是底色本身", () => {
  for (const key of RULE_KEYS) {
    const set = harmony(BASE, key);
    assert.equal(set.length, 5, key);
    for (const c of set) {
      assert.match(c.hex, /^#[\da-f]{6}$/, `${key} 出了个奇怪的色值 ${c.hex}`);
      assert.ok(c.role && typeof c.role === "string");
    }
    if (key === "mono") {
      // 单色第一格是最深的，不是底色 —— 明度顺序才是它的语义
      assert.equal(set[0].role, "最深");
    } else {
      assert.equal(set[0].hex, BASE, `${key} 的第一格应该是底色`);
      assert.equal(set[0].role, "主色");
    }
  }
});

test("色相偏移按规则走：互补是 180°，三角是 120°/240°", () => {
  // 互补只有两个色相，后面三格是底色的明暗变体（色相不动）
  const comp = harmony(BASE, "complement");
  assert.deepEqual(comp.map((c) => c.deltaH), [0, 180, 0, 0, 0]);

  const triad = harmony(BASE, "triad");
  assert.deepEqual(triad.map((c) => c.deltaH), [0, 120, 240, 0, 0]);

  // 邻近规则写的是 [-30, 0, 30]，出来的第一格必须是底色
  const analogous = harmony(BASE, "analogous");
  assert.equal(analogous[0].hex, BASE);
  assert.deepEqual(analogous.map((c) => c.deltaH), [0, -30, 30, 0, 0]);

  const split = harmony(BASE, "split");
  assert.deepEqual(split.map((c) => c.deltaH), [0, 150, 210, 0, 0]);

  const square = harmony(BASE, "square");
  assert.deepEqual(square.map((c) => c.deltaH), [0, 90, 180, 270, 0]);
});

test("补出来的格子确实换了明度，不是重复色", () => {
  const comp = harmony(BASE, "complement"); // 只有两个色相，要补三格
  const base = hexToOklch(BASE);
  const extra = comp.slice(2).map((c) => c.oklch.L);
  assert.equal(extra.length, 3);
  for (const L of extra) assert.ok(Math.abs(L - base.L) > 0.05, `补的格子明度 ${L} 离底色 ${base.L} 太近`);
  assert.equal(new Set(comp.map((c) => c.hex)).size >= 4, true, `五个颜色里不该有一堆重复：${comp.map((c) => c.hex)}`);
});

test("单色方案按明度从深到浅，彩度不爆色域", () => {
  const set = harmony("#c0392b", "mono");
  const levels = set.map((c) => c.oklch.L);
  assert.deepEqual([...levels].sort((a, b) => a - b), levels, "明度应该递增");
  for (const c of set) assert.ok(c.oklch.C >= 0 && c.oklch.C < 0.37);
});

test("浅色底也出得来人能看的调子（不全是白）", () => {
  const set = harmony("#f7f3e8", "triad");
  assert.equal(set[0].hex, "#f7f3e8");
  assert.ok(new Set(set.map((c) => c.hex)).size >= 4, "浅色底不该退化成一堆近似白");
  // 底色 L 已经 0.96，往上没空间了 —— 补格必须往深里走，且彼此拉开
  const fills = set.slice(3).map((c) => c.oklch.L);
  for (const L of fills) assert.ok(L < 0.96 - 0.1, `补格 L=${L.toFixed(3)} 还贴在底色附近`);
  const sorted = [...fills].sort((a, b) => a - b);
  for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i] - sorted[i - 1] > 0.06, "补格之间也该有距离");
});

test("深色底同理：至少推出一格明显更亮的，五格彼此拉开", () => {
  const base = hexToOklch("#101820");
  const set = harmony("#101820", "complement");
  const levels = set.map((c) => c.oklch.L);
  assert.ok(Math.max(...levels) > base.L + 0.3, `深底要推出一格亮色，最亮才 ${Math.max(...levels).toFixed(3)}`);
  // 近黑的底色彩度只有 0.02，推出来的"互补色"会是一个不同色相的同一个黑 ——
  // 给一个最低彩度，伙伴色才真的带颜色
  assert.ok(set[1].oklch.C >= 0.05, `互补色的彩度只有 ${set[1].oklch.C.toFixed(3)}，还是灰的`);
  assert.ok(new Set(set.map((c) => c.hex)).size >= 4);
});

test("极端底色不崩：纯黑、纯白、纯灰", () => {
  for (const base of ["#000000", "#ffffff", "#808080"]) {
    for (const key of RULE_KEYS) {
      const set = harmony(base, key);
      assert.equal(set.length, 5, `${base} / ${key}`);
      for (const c of set) assert.match(c.hex, /^#[\da-f]{6}$/);
    }
  }
});

test("不认识的规则退回第一条，而不是抛错", () => {
  const set = harmony(BASE, "没有这条");
  assert.deepEqual(set.map((c) => c.deltaH), harmony(BASE, "complement").map((c) => c.deltaH));
});

test("导出 CSS 变量与 JSON", () => {
  const set = harmony(BASE, "analogous");
  const css = toCssVars(set).split("\n");
  assert.equal(css.length, 5);
  assert.match(css[0], /^--brand-1: #[\da-f]{6};$/);
  assert.match(css[4], /^--brand-5: #[\da-f]{6};$/);
  assert.match(toCssVars(set, "accent"), /^--accent-1: #[\da-f]{6};/);

  const json = JSON.parse(toJson(set, { base: BASE, rule: "analogous" }));
  assert.equal(json.base, BASE);
  assert.equal(json.colors.length, 5);
  assert.equal(json.colors[0].hex, BASE);
  assert.equal(json.colors[1].deltaH, -30);
});

test("配色能当渐变映射的色带：按亮度排，两头压在 0 和 255", () => {
  const set = harmony(BASE, "triad");
  const stops = toGradientStops(set);
  assert.equal(stops.length, 5);
  assert.equal(stops[0][0], 0);
  assert.equal(stops[4][0], 255);
  for (let i = 1; i < stops.length; i++) assert.ok(stops[i][0] > stops[i - 1][0], "位置必须严格升序");
  // 暗 → 亮：每格的明度都得比前一格高
  const levels = stops.map(([, rgb]) => hexToOklch(formatHex(rgb)).L);
  for (let i = 1; i < levels.length; i++) assert.ok(levels[i] >= levels[i - 1], `第 ${i} 格比前一格更暗`);
  // 色标里的颜色必须真来自这一套
  const setHexes = new Set(set.map((c) => c.hex));
  for (const [, rgb] of stops) assert.ok(setHexes.has(formatHex(rgb)));
});

test("双色调只取最暗和最亮两格", () => {
  const set = harmony("#c0392b", "split");
  const duo = toGradientStops(set, "duo");
  assert.equal(duo.length, 2);
  assert.deepEqual(duo.map(([p]) => p), [0, 255]);
  const darkest = [...set].sort((a, b) => a.oklch.L - b.oklch.L)[0];
  assert.deepEqual(duo[0][1], parseHex(darkest.hex), "第一格应该是最暗的那个色");
});

test("颜色不够两个时给空色标，不前功尽弃地乱补", () => {
  assert.deepEqual(toGradientStops([], "all"), []);
  assert.deepEqual(toGradientStops(null, "duo"), []);
  assert.deepEqual(toGradientStops([{ hex: "#fff", oklch: { L: 1 } }]), []);
});

// 功能区图标：每个按钮都必须真的有一张图。
//
// 这条用例是为了钉住两类历史手误：
//   1. app.js 里写了 `icon: "x"` 但图标表里没有 x（按钮会静默变成没图标的方块）；
//   2. 图标值里漏了 <svg> 外壳（只留一段 <path>，塞进按钮里什么也画不出来）。
// 拆成按分区懒加载之后，这两类错更不容易被眼睛发现 —— 切过去才看得见。

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import HOME from "../src/studio/icons/home.js";
import EDIT from "../src/studio/icons/edit.js";
import LAYOUT from "../src/studio/icons/layout.js";

const APP = readFileSync(fileURLToPath(new URL("../src/studio/app.js", import.meta.url)), "utf8");
const SETS = { home: HOME, edit: EDIT, layout: LAYOUT };

/** app.js 里每个功能区的按钮定义（按 tab 切开，取 icon: "名字"） */
function tabIcons() {
  const out = {};
  for (const part of APP.split(/\n {2}\{\n {4}key: "/).slice(1)) {
    const key = part.split('"')[0];
    out[key] = [...part.matchAll(/icon: "(\w+)"/g)].map((m) => m[1]);
  }
  return out;
}

const SHAPE = /<(path|circle|rect|line|polyline|polygon|ellipse)\b/;

test("三个功能区的图标表都在，加起来覆盖所有按钮", () => {
  const tabs = tabIcons();
  assert.deepEqual(Object.keys(tabs).sort(), ["edit", "home", "layout"]);
  const refs = Object.values(tabs).flat();
  assert.equal(refs.length, 228);
  assert.equal(new Set(refs).size, 228, "每个按钮一个专属图标，不该有重名");
  const total = Object.values(SETS).reduce((n, m) => n + Object.keys(m).length, 0);
  assert.equal(total, 228);
});

test("每个 icon 引用都能在自己的分区里找到", () => {
  for (const [key, names] of Object.entries(tabIcons())) {
    const set = SETS[key];
    const missing = names.filter((n) => !set[n]);
    assert.deepEqual(missing, [], `${key} 分区缺图标：${missing.join(", ")}`);
  }
});

test("每张图标都是完整的 <svg>，里面有图形", () => {
  for (const [key, set] of Object.entries(SETS)) {
    for (const [name, svg] of Object.entries(set)) {
      assert.match(svg, /^<svg viewBox="0 0 24 24"/, `${key}.${name} 缺 svg 外壳`);
      assert.match(svg, /<\/svg>$/, `${key}.${name} 没有收尾`);
      assert.match(svg, SHAPE, `${key}.${name} 里没有任何图形节点`);
    }
  }
});

test("主包带 11 个常用图标和 8 个跨分区快捷图标，完整分区按需加载", async () => {
  const mod = await import("../src/studio/icons/index.js");
  assert.equal(Object.keys(mod.ICONS).length, 11);
  assert.equal(Object.keys(mod.SHORTCUTS).length, 8);
  for (const [name, svg] of Object.entries(mod.SHORTCUTS)) assert.equal(svg, EDIT[name] || LAYOUT[name]);
  assert.equal(mod.hasIcons("home"), true);
  assert.equal(mod.hasIcons("edit"), false);
  const edit = await mod.loadIcons("edit");
  assert.equal(Object.keys(edit).length, 175);
  assert.equal(mod.hasIcons("edit"), true);
  assert.equal(await mod.loadIcons("edit"), edit, "同一个分区只拉一次");
  const layout = await mod.loadIcons("layout");
  assert.equal(Object.keys(layout).length, 42);
});

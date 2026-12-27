import { test } from "node:test";
import assert from "node:assert/strict";

import { VERSION, toRecipe, parseRecipe, describeRecipe } from "../src/core/recipe.js";

const DOC = { name: "a.png", type: "image/png", width: 1200, height: 800, size: 966000 };

test("存档带上版本、时间和图片来源", () => {
  const r = toRecipe({ state: { crop: {} } }, DOC, 1700000000000);
  assert.equal(r.v, VERSION);
  assert.equal(r.at, 1700000000000);
  assert.deepEqual(r.doc, DOC);
  assert.deepEqual(r.state, { state: { crop: {} } });
});

test("doc 缺字段时给出兜底值，尺寸取整", () => {
  const r = toRecipe(null, { name: undefined, width: 12.6, height: "40" }, 5);
  assert.equal(r.doc.name, "image");
  assert.equal(r.doc.type, "image/png");
  assert.equal(r.doc.width, 13);
  assert.equal(r.doc.height, 40);
  assert.equal(r.doc.size, 0);
});

test("读回来是同一份（round-trip）", () => {
  const r = toRecipe({ state: { crop: { x: 1 } }, regions: [] }, DOC, 7);
  const got = parseRecipe(JSON.parse(JSON.stringify(r)));
  assert.equal(got.ok, true);
  assert.deepEqual(got.recipe, r);
});

test("坏存档一律拒收，给出原因", () => {
  assert.deepEqual(parseRecipe(null), { ok: false, reason: "empty" });
  assert.deepEqual(parseRecipe(42), { ok: false, reason: "empty" });
  assert.deepEqual(parseRecipe({}), { ok: false, reason: "no-version" });
  assert.deepEqual(parseRecipe({ v: 99, state: {}, doc: { name: "x" }, at: 1 }), { ok: false, reason: "version" });
  assert.deepEqual(parseRecipe({ v: VERSION, doc: { name: "x" }, at: 1 }), { ok: false, reason: "no-state" });
  assert.deepEqual(parseRecipe({ v: VERSION, state: {}, at: 1 }), { ok: false, reason: "no-doc" });
  assert.deepEqual(parseRecipe({ v: VERSION, state: {}, doc: { name: "x" } }), { ok: false, reason: "no-time" });
});

test("摘要给人看：文件名 + 尺寸", () => {
  assert.equal(describeRecipe(toRecipe({}, DOC, 1)), "a.png · 1200 × 800");
});

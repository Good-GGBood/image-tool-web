import test from "node:test";
import assert from "node:assert/strict";
import { energyOf, seamPlan, applyPlan, seamResize } from "../src/core/seam.js";

/** 造一张纯色图 */
function solid(w, h, [r, g, b]) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < d.length; i += 4) {
    d[i] = r;
    d[i + 1] = g;
    d[i + 2] = b;
    d[i + 3] = 255;
  }
  return d;
}

/** 在白底上画一块深色竖条 */
function barWith(w, h, x0, x1) {
  const d = solid(w, h, [250, 250, 250]);
  for (let y = 0; y < h; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const p = (y * w + x) * 4;
      d[p] = 20;
      d[p + 1] = 20;
      d[p + 2] = 20;
    }
  }
  return d;
}

function lumAt(data, w, x, y) {
  const p = (y * w + x) * 4;
  return (data[p] + data[p + 1] + data[p + 2]) / 3;
}

test("纯色图的能量是 0（没有边可删）", () => {
  const e = energyOf(solid(6, 4, [120, 120, 120]), 6, 4);
  assert.equal(e.length, 24);
  for (const v of e) assert.ok(v < 1e-6, `能量应该是 0，得到 ${v}`);
});

test("竖直边上的能量最高，平坦处接近 0", () => {
  const w = 10;
  const h = 6;
  const d = barWith(w, h, 4, 6);
  const e = energyOf(d, w, h);
  // 黑条占 x=4、5，中心差分让 3..6 这四列都吃到边
  assert.ok(e[3] > 100, `左边能量 ${e[3]} 应该很高`);
  assert.ok(e[6] > 100, `右边能量 ${e[6]} 应该很高`);
  assert.ok(e[0] < 1, `角上平坦处 ${e[0]} 应该很低`);
  assert.ok(e[9] < 1, `右侧空白处 ${e[9]} 应该很低`);
  assert.ok(e[1 * w + 1] < 1, `离边远的地方 ${e[1 * w + 1]} 应该很低`);
});

test("seamPlan 在小图上找缝，行数等于小图高度，列号落在小图宽度内", () => {
  const w = 400;
  const h = 300;
  const d = barWith(w, h, 180, 220);
  const plan = seamPlan(d, w, h, 320);
  assert.ok(plan.workWidth <= w && plan.workWidth >= 1);
  assert.ok(plan.workHeight >= 1);
  const want = Math.max(1, Math.min(plan.workWidth, Math.round((320 / w) * plan.workWidth)));
  assert.equal(plan.seams.length, plan.workWidth - want);
  for (const seam of plan.seams) {
    assert.equal(seam.length, plan.workHeight);
    for (const x of seam) assert.ok(x >= 0 && x < plan.workWidth, `列号越界：${x}`);
  }
});

test("applyPlan 把原图缩到目标宽度，行数不变，尺寸对得上", () => {
  const w = 120;
  const h = 80;
  const d = barWith(w, h, 50, 70);
  const plan = seamPlan(d, w, h, 90);
  const r = applyPlan(d, w, h, plan);
  assert.equal(r.height, h);
  assert.equal(r.width, w - plan.seams.length);
  assert.equal(r.data.length, r.width * h * 4);
  assert.ok(r.width <= 91 && r.width >= 89, `目标 90，实际 ${r.width}`);
});

test("applyPlan 保住主体：抽完之后深色块还在中间", () => {
  const w = 160;
  const h = 100;
  const d = barWith(w, h, 70, 90);
  const plan = seamPlan(d, w, h, 110);
  const r = applyPlan(d, w, h, plan);
  const row = 50;
  let dark = 0;
  for (let x = 0; x < r.width; x += 1) {
    if (lumAt(r.data, r.width, x, row) < 60) dark += 1;
  }
  assert.ok(dark >= 18, `20 列宽的黑条至少该剩 18 列，实际 ${dark}`);
});

test("plan 为空时 applyPlan 原样拷贝", () => {
  const w = 6;
  const h = 4;
  const d = solid(w, h, [12, 34, 56]);
  const r = applyPlan(d, w, h, { seams: [], workWidth: 6, workHeight: 4 });
  assert.equal(r.width, 6);
  assert.equal(r.height, 4);
  assert.deepEqual([...r.data], [...d]);
});

test("applyPlan 出来的宽度精确等于目标宽度", () => {
  const w = 300;
  const h = 200;
  const d = barWith(w, h, 120, 160);
  for (const target of [250, 200, 170, 100]) {
    const plan = seamPlan(d, w, h, target);
    const r = applyPlan(d, w, h, plan);
    assert.equal(r.width, target, `目标 ${target}，实际 ${r.width}`);
    assert.equal(r.data.length, r.width * h * 4);
  }
});

test("缝不会把同一列删两遍：每一行删掉的列数正好等于总条数摊下来的量", () => {
  const w = 90;
  const h = 40;
  const d = solid(w, h, [200, 200, 200]);
  const plan = seamPlan(d, w, h, 60);
  const r = applyPlan(d, w, h, plan);
  assert.equal(r.width, 60);
  // 纯色图上删哪列都一样，只要宽度对、内容对
  for (let i = 0; i < r.data.length; i += 4) {
    assert.equal(r.data[i], 200);
    assert.equal(r.data[i + 3], 255);
  }
});

test("seamResize 同时缩宽高，两个方向都到位", () => {
  const w = 200;
  const h = 160;
  const d = barWith(w, h, 90, 110);
  const r = seamResize(d, w, h, 160, 120);
  assert.equal(r.width, 160);
  assert.equal(r.height, 120);
  assert.equal(r.data.length, 160 * 120 * 4);
  assert.equal(r.plans, 2);
});

test("seamResize 只缩宽时不碰高", () => {
  const d = barWith(120, 80, 40, 60);
  const r = seamResize(d, 120, 80, 100, 80);
  assert.equal(r.width, 100);
  assert.equal(r.height, 80);
  assert.equal(r.plans, 1);
});

test("seamResize 目标比原图大时原样返回", () => {
  const d = barWith(50, 40, 10, 20);
  const r = seamResize(d, 50, 40, 80, 60);
  assert.equal(r.width, 50);
  assert.equal(r.height, 40);
  assert.equal(r.plans, 0);
});

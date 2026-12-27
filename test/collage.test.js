// 撕纸拼贴：夹值、切条、撕口首尾对齐、绘制调用了哪些接口。
// 绘制部分用桩 ctx，不引入真实画布。

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  PAPERS,
  collageSize,
  tearPieces,
  paintCollage,
} from "../src/core/collage.js";

function stubCtx() {
  const calls = [];
  const state = { alpha: 1, fillStyle: null, shadowBlur: 0, shadowColor: null, shadowOffsetY: 0 };
  const ctx = {
    calls,
    state,
    save() { calls.push(["save"]); },
    restore() { calls.push(["restore"]); },
    beginPath() { calls.push(["beginPath"]); },
    closePath() { calls.push(["closePath"]); },
    moveTo(x, y) { calls.push(["moveTo", +x.toFixed(3), +y.toFixed(3)]); },
    lineTo(x, y) { calls.push(["lineTo", +x.toFixed(3), +y.toFixed(3)]); },
    rect() { calls.push(["rect"]); },
    fill() { calls.push(["fill", state.fillStyle]); },
    clip() { calls.push(["clip"]); },
    translate(x, y) { calls.push(["translate", x, y]); },
    rotate(a) { calls.push(["rotate", a]); },
    fillRect() { calls.push(["fillRect", state.fillStyle]); },
    drawImage(...a) { calls.push(["drawImage", ...a]); },
  };
  for (const k of ["globalAlpha", "fillStyle", "shadowColor", "shadowBlur", "shadowOffsetY"]) {
    Object.defineProperty(ctx, k, {
      get: () => state[k],
      set: (v) => { state[k] = v; },
    });
  }
  return ctx;
}

test("默认值：牛皮纸、三条、有胶带", () => {
  assert.equal(DEFAULT.paper, "kraft");
  assert.equal(DEFAULT.pieces, 3);
  assert.equal(DEFAULT.tape, true);
  assert.equal(PAPERS.length, 4);
  assert.ok(PAPERS.every((p) => Array.isArray(p[2]) && p[2].length === 3));
});

test("输出尺寸 = 原图 + 两侧纸边", () => {
  const s = collageSize(1000, 600, { margin: 6 });
  assert.equal(s.margin, 36); // 短边 600 的 6%
  assert.equal(s.width, 1072);
  assert.equal(s.height, 672);
});

test("纸边为 0 时尺寸不变", () => {
  const s = collageSize(400, 300, { margin: 0 });
  assert.deepEqual([s.width, s.height, s.margin], [400, 300, 0]);
});

test("切条数按 pieces 走，最多 8 条最少 1 条", () => {
  assert.equal(tearPieces(600, 400, 648, 448, { pieces: 1 }).pieces.length, 1);
  assert.equal(tearPieces(600, 400, 648, 448, { pieces: 5 }).pieces.length, 5);
  assert.equal(tearPieces(600, 400, 648, 448, { pieces: 99 }).pieces.length, 8);
  assert.equal(tearPieces(600, 400, 648, 448, { pieces: -3 }).pieces.length, 1);
});

test("各条的源区域首尾相接，正好铺满整幅", () => {
  const { pieces } = tearPieces(600, 400, 648, 448, { pieces: 4 });
  assert.equal(pieces[0].sx, 0);
  for (let i = 1; i < pieces.length; i += 1) {
    assert.equal(pieces[i].sx, pieces[i - 1].sx + pieces[i - 1].sw, `第 ${i} 条没接上`);
  }
  const last = pieces[pieces.length - 1];
  assert.equal(last.sx + last.sw, 600);
});

test("同一个 seed 撕两次一模一样，换 seed 就不同", () => {
  const a = tearPieces(600, 400, 648, 448, { seed: 7 }).pieces;
  const b = tearPieces(600, 400, 648, 448, { seed: 7 }).pieces;
  const c = tearPieces(600, 400, 648, 448, { seed: 8 }).pieces;
  assert.deepEqual([...a[0].edge], [...b[0].edge]);
  assert.notDeepEqual([...a[0].edge], [...c[0].edge]);
});

test("撕口两端严格落在 0，中间才抖", () => {
  const { pieces } = tearPieces(600, 400, 648, 448, { tear: 4 });
  for (const p of pieces) {
    assert.equal(p.edge[0], 0);
    assert.equal(p.edge[p.edge.length - 1], 0);
    const mid = [...p.edge].slice(1, -1);
    assert.ok(mid.some((v) => Math.abs(v) > 0.2), "中间的撕口应该有抖动");
    assert.ok(mid.every((v) => Math.abs(v) <= 1), "抖动幅度不该超过 1");
  }
});

test("撕口粗糙度按短边换算，tear=0 时完全不抖", () => {
  const flat = tearPieces(600, 400, 648, 448, { tear: 0 });
  assert.equal(flat.rough, 0);
  const r = tearPieces(600, 400, 648, 448, { tear: 5 });
  assert.ok(Math.abs(r.rough - (448 * 5 * 5.5) / 1000) < 0.001, `粗糙度 ${r.rough}`);
});

test("每条错开与歪斜都受 spread/tilt 约束", () => {
  const { pieces } = tearPieces(600, 400, 648, 448, { spread: 0, tilt: 0 });
  for (const p of pieces) {
    assert.ok(Math.abs(p.dy) < 1e-9, "spread=0 时不该错开");
    assert.ok(Math.abs(p.rot) < 1e-12);
  }
  const moved = tearPieces(600, 400, 648, 448, { spread: 100, tilt: 12, seed: 3 }).pieces;
  assert.ok(moved.some((p) => Math.abs(p.dy) > 1));
  const maxRot = (12 * Math.PI) / 180;
  assert.ok(moved.every((p) => Math.abs(p.rot) <= maxRot + 1e-9));
});

test("绘制：先铺纸底，再逐条 clip 贴图，最后贴胶带", () => {
  const ctx = stubCtx();
  const src = { width: 600, height: 400 };
  paintCollage(ctx, src, 600, 400, 648, 448, { pieces: 2 });
  const names = ctx.calls.map((c) => c[0]);
  assert.equal(names[0], "save");
  assert.equal(names[1], "fillRect"); // 纸底
  const draws = ctx.calls.filter((c) => c[0] === "drawImage");
  assert.equal(draws.length, 2, "两条应该贴两次");
  const clips = ctx.calls.filter((c) => c[0] === "clip").length;
  assert.equal(clips, 2);
  assert.equal(names[names.length - 1], "restore");
  // save/restore 必须配平
  assert.equal(names.filter((n) => n === "save").length, names.filter((n) => n === "restore").length);
});

test("贴图的目标位置就是这条的落点，尺寸不变形", () => {
  const ctx = stubCtx();
  paintCollage(ctx, { width: 600, height: 400 }, 600, 400, 648, 448, { pieces: 3, tilt: 0, spread: 0, shadow: 0 });
  const { pieces } = tearPieces(600, 400, 648, 448, { pieces: 3, tilt: 0, spread: 0 });
  const draws = ctx.calls.filter((c) => c[0] === "drawImage");
  for (let i = 0; i < pieces.length; i += 1) {
    const [, , sx, sy, sw, sh, dx, dy, dw, dh] = draws[i];
    assert.equal(sx, pieces[i].sx);
    assert.equal(sw, pieces[i].sw);
    assert.equal(dw, pieces[i].sw, "宽不能被拉伸");
    assert.equal(dh, pieces[i].sh, "高不能被拉伸");
    assert.ok(Math.abs(dx - pieces[i].dx) < 0.01);
  }
});

test("关掉胶带就没有那几次纯色填充", () => {
  const withTape = stubCtx();
  const without = stubCtx();
  paintCollage(withTape, { width: 10, height: 10 }, 600, 400, 648, 448, { pieces: 2, tape: true, shadow: 0 });
  paintCollage(without, { width: 10, height: 10 }, 600, 400, 648, 448, { pieces: 2, tape: false, shadow: 0 });
  const a = withTape.calls.filter((c) => c[0] === "fillRect").length;
  const b = without.calls.filter((c) => c[0] === "fillRect").length;
  assert.equal(a - b, 4, "胶带有四条");
});

test("阴影为 0 时不设 shadowBlur，省一次整块填充", () => {
  const ctx = stubCtx();
  paintCollage(ctx, { width: 10, height: 10 }, 600, 400, 648, 448, { shadow: 0, pieces: 3 });
  assert.equal(ctx.state.shadowBlur, 0);
  const fills = ctx.calls.filter((c) => c[0] === "fill").length;
  assert.equal(fills, 0, "没有阴影就不该有纯黑垫底");
});

test("未知纸色退回牛皮纸", () => {
  const ctx = stubCtx();
  paintCollage(ctx, { width: 10, height: 10 }, 100, 100, 120, 120, { paper: "不存在", pieces: 1 });
  const bottom = ctx.calls[1];
  assert.equal(bottom[0], "fillRect");
  assert.equal(bottom[1], "rgb(198,176,140)");
});

test("1×1 的小图不崩", () => {
  const ctx = stubCtx();
  paintCollage(ctx, { width: 1, height: 1 }, 1, 1, 3, 3, {});
  assert.ok(ctx.calls.length > 5);
});

import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  MAX_SECTORS,
  MIN_SECTORS,
  MAX_ZOOM,
  drawKaleidoscope,
  isIdentity,
  kaleidoSize,
  normalize,
  sectorAngle,
} from "../src/core/kaleidoscope.js";

/** 记录调用的假 2D 上下文 */
function stubCtx() {
  const log = [];
  const state = { gco: "source-over", alpha: 1 };
  const ctx = {
    log,
    state,
    _stack: [],
    set globalCompositeOperation(v) { state.gco = v; log.push(["gco", v]); },
    get globalCompositeOperation() { return state.gco; },
    set globalAlpha(v) { state.alpha = v; log.push(["alpha", v]); },
    get globalAlpha() { return state.alpha; },
    setTransform: (...a) => log.push(["setTransform", ...a]),
    clearRect: (...a) => log.push(["clearRect", ...a]),
    save: () => log.push(["save"]),
    restore: () => log.push(["restore"]),
    translate: (...a) => log.push(["translate", ...a]),
    rotate: (...a) => log.push(["rotate", ...a]),
    scale: (...a) => log.push(["scale", ...a]),
    beginPath: () => log.push(["beginPath"]),
    moveTo: (...a) => log.push(["moveTo", ...a]),
    arc: (...a) => log.push(["arc", ...a]),
    closePath: () => log.push(["closePath"]),
    clip: () => log.push(["clip"]),
    drawImage: (...a) => log.push(["drawImage", ...a]),
  };
  return ctx;
}

const src = { width: 800, height: 600 };

test("默认是关的，不生成万花筒", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity(undefined), true);
  assert.equal(normalize().sectors, 0);
});

test("一个扇区等于没做（整圈同一块），按关闭处理", () => {
  assert.equal(normalize({ sectors: 1 }).sectors, 0);
  assert.equal(isIdentity({ sectors: 1 }), true);
});

test("扇区数夹在上下限内并取整", () => {
  assert.equal(normalize({ sectors: 99 }).sectors, MAX_SECTORS);
  assert.equal(normalize({ sectors: -5 }).sectors, 0);
  assert.equal(normalize({ sectors: 7.6 }).sectors, 8);
  assert.equal(normalize({ sectors: 2 }).sectors, MIN_SECTORS);
});

test("放大倍数与角度都夹回范围，角度归一化到 0–360", () => {
  const o = normalize({ sectors: 6, zoom: 99, rotate: -90 });
  assert.equal(o.zoom, MAX_ZOOM);
  assert.equal(o.rotate, 270);
  assert.equal(normalize({ sectors: 6, rotate: 400 }).rotate, 40);
  assert.equal(normalize({ sectors: 6, zoom: 0 }).zoom, 0.2);
});

test("乱写的字段回落到默认，不产生 NaN", () => {
  const o = normalize({ sectors: "x", zoom: null, rotate: undefined, mirror: "yes" });
  assert.equal(o.sectors, 0);
  assert.equal(o.zoom, DEFAULT.zoom);
  assert.equal(o.rotate, DEFAULT.rotate);
  assert.equal(o.mirror, true);
  assert.equal(normalize({ sectors: 4, mirror: false }).mirror, false);
});

test("输出是正方形，边长取短边", () => {
  assert.deepEqual(kaleidoSize(800, 600, { sectors: 6 }), { width: 600, height: 600, side: 600 });
  assert.deepEqual(kaleidoSize(300, 900, { sectors: 6 }), { width: 300, height: 300, side: 300 });
  // 关闭时保留原尺寸
  assert.deepEqual(kaleidoSize(800, 600, {}), { width: 800, height: 600, side: 600 });
  assert.deepEqual(kaleidoSize(0, 0, { sectors: 6 }), { width: 1, height: 1, side: 1 });
});

test("扇区角度等于整圈除以扇区数", () => {
  assert.equal(sectorAngle({ sectors: 4 }), Math.PI / 2);
  assert.equal(sectorAngle({ sectors: 8 }), Math.PI / 4);
  assert.equal(sectorAngle({}), 0);
});

test("每个扇区都先裁剪再画，画完 restore 回来", () => {
  const ctx = stubCtx();
  drawKaleidoscope(ctx, src, 600, 600, { sectors: 6 });
  const saves = ctx.log.filter((e) => e[0] === "save").length;
  const restores = ctx.log.filter((e) => e[0] === "restore").length;
  const clips = ctx.log.filter((e) => e[0] === "clip").length;
  const draws = ctx.log.filter((e) => e[0] === "drawImage").length;
  assert.equal(saves, 6);
  assert.equal(restores, 6);
  assert.equal(clips, 6, "每个扇区都要 clip 一次，否则后画的整张图盖住前面的");
  assert.equal(draws, 6);
});

test("隔一个扇区翻一次面，接缝才连得上", () => {
  const ctx = stubCtx();
  drawKaleidoscope(ctx, src, 600, 600, { sectors: 6, mirror: true });
  const scales = ctx.log.filter((e) => e[0] === "scale");
  assert.equal(scales.length, 3, "6 个扇区里第 1/3/5 个翻面");
  for (const s of scales) assert.deepEqual(s.slice(1), [1, -1]);
});

test("关掉镜像就一次也不翻面", () => {
  const ctx = stubCtx();
  drawKaleidoscope(ctx, src, 600, 600, { sectors: 6, mirror: false });
  assert.equal(ctx.log.filter((e) => e[0] === "scale").length, 0);
  assert.equal(ctx.log.filter((e) => e[0] === "clip").length, 6);
});

test("扇区裁剪半径取半对角线，角上不会留空档", () => {
  const ctx = stubCtx();
  drawKaleidoscope(ctx, src, 600, 600, { sectors: 4 });
  const arc = ctx.log.find((e) => e[0] === "arc");
  assert.equal(arc[1], 0);
  assert.equal(arc[2], 0);
  assert.ok(Math.abs(arc[3] - 300 * Math.SQRT2) < 1e-9, `半径应为 300√2，实际 ${arc[3]}`);
});

test("源图被放大到短边半宽恰好等于半径（zoom=1）", () => {
  const ctx = stubCtx();
  drawKaleidoscope(ctx, src, 600, 600, { sectors: 4, zoom: 1 });
  const d = ctx.log.find((e) => e[0] === "drawImage");
  const [, , x, y, w, h] = d;
  // 600 边长 → 半径 300√2 ≈ 424.26；源图短边 600 要撑到 848.53 → 比例 1.41421
  const k = (300 * Math.SQRT2 * 2) / 600;
  assert.ok(Math.abs(w - 800 * k) < 1e-9, `宽应为 ${800 * k}，实际 ${w}`);
  assert.ok(Math.abs(h - 600 * k) < 1e-9, `高应为 ${600 * k}，实际 ${h}`);
  assert.ok(Math.abs(x + (800 * k) / 2) < 1e-9, "水平居中");
  assert.ok(Math.abs(y + (600 * k) / 2) < 1e-9, "垂直居中");
});

test("zoom 放大看局部，小于 1 看全景", () => {
  const ctxA = stubCtx();
  drawKaleidoscope(ctxA, src, 600, 600, { sectors: 4, zoom: 2 });
  const wa = ctxA.log.find((e) => e[0] === "drawImage")[4];
  const ctxB = stubCtx();
  drawKaleidoscope(ctxB, src, 600, 600, { sectors: 4, zoom: 0.5 });
  const wb = ctxB.log.find((e) => e[0] === "drawImage")[4];
  assert.equal(wa, wb * 4);
});

test("关掉时只画一张整图，不裁剪也不转", () => {
  const ctx = stubCtx();
  drawKaleidoscope(ctx, src, 600, 600, { sectors: 0 });
  assert.equal(ctx.log.filter((e) => e[0] === "clip").length, 0);
  assert.equal(ctx.log.filter((e) => e[0] === "rotate").length, 0);
  const draws = ctx.log.filter((e) => e[0] === "drawImage");
  assert.equal(draws.length, 1);
  assert.deepEqual(draws[0].slice(1), [src, 0, 0, 600, 600]);
});

test("每次开画先复位变换与合成模式，收尾也复位", () => {
  const ctx = stubCtx();
  ctx.globalCompositeOperation = "multiply";
  ctx.globalAlpha = 0.3;
  ctx.log.length = 0; // 上面两行也是 setter，会自己进日志
  drawKaleidoscope(ctx, src, 600, 600, { sectors: 5 });
  // 顺序是 setTransform → gco → alpha → clearRect
  assert.deepEqual(ctx.log[0], ["setTransform", 1, 0, 0, 1, 0, 0]);
  assert.deepEqual(ctx.log[1], ["gco", "source-over"]);
  assert.deepEqual(ctx.log[2], ["alpha", 1]);
  assert.ok(ctx.log.some((e) => e[0] === "alpha" && e[1] === 1));
  const sets = ctx.log.filter((e) => e[0] === "setTransform");
  assert.equal(sets.length, 2);
  assert.deepEqual(sets.at(-1).slice(1), [1, 0, 0, 1, 0, 0]);
});

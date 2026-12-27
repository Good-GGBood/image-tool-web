import test from "node:test";
import assert from "node:assert/strict";

// 桩画布：只记下调用，不真的画。
// 模糊底会经 encode.js 的 makeCanvas 造一串中间画布，所以所有桩共用一个调用日志。
function makeLog() {
  return [];
}

function stubCtx(log) {
  return {
    imageSmoothingEnabled: false,
    imageSmoothingQuality: "low",
    fillStyle: "",
    fillRect: (...a) => log.push(["fillRect", ...a]),
    drawImage: (...a) => log.push(["drawImage", ...a]),
  };
}

function stubCanvas(width, height, log) {
  return { width, height, getContext: () => stubCtx(log) };
}

globalThis.OffscreenCanvas = class {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.log = globalThis.__log;
  }
  getContext() {
    return stubCtx(this.log);
  }
};

const { RATIOS, DEFAULT, fillSize, paintFill, fillCanvas } = await import("../src/core/fill.js");

function run(sw, sh, tw, th, opts) {
  const log = makeLog();
  globalThis.__log = log;
  paintFill(stubCtx(log), {}, sw, sh, tw, th, opts);
  return log;
}

test("fillSize 保持面积不变，只换长宽比", () => {
  const s = fillSize(400, 300, "1:1");
  assert.equal(s.width, s.height);
  // 400*300 = 120000，正方形边长 sqrt(120000) ≈ 346
  assert.equal(s.width, 346);
});

test("fillSize 竖图换 16:9", () => {
  const s = fillSize(1080, 1920, "16:9");
  assert.equal(s.width / s.height > 1.7, true);
  assert.equal(s.width / s.height < 1.8, true);
});

test("fillSize 对 source 与未知比例原样返回", () => {
  assert.deepEqual(fillSize(400, 300, "source"), { width: 400, height: 300 });
  assert.deepEqual(fillSize(400, 300, "nope"), { width: 400, height: 300 });
});

test("纯色底：先铺整块，再把前景 contain 居中", () => {
  const log = makeLog();
  globalThis.__log = log;
  const ctx = stubCtx(log);
  paintFill(ctx, {}, 400, 300, 400, 400, { bg: "color", color: "#ff0000", pad: 0 });

  const fills = log.filter((c) => c[0] === "fillRect");
  assert.deepEqual(fills, [["fillRect", 0, 0, 400, 400]]);
  assert.equal(ctx.fillStyle, "#ff0000");

  const draws = log.filter((c) => c[0] === "drawImage");
  assert.equal(draws.length, 1);
  // 400×300 放进 400×400：宽度撑满，高度按比例 300
  assert.deepEqual(draws[0].slice(6), [0, 50, 400, 300]);
});

test("pad 让前景缩进，且不越界", () => {
  const log = run(400, 300, 400, 400, { bg: "color", pad: 0.1 });
  const [, , , , , , dx, dy, dw, dh] = log.find((c) => c[0] === "drawImage");
  // 可用区 320×320，400×300 等比放进去 → 320×240 居中
  assert.deepEqual([dw, dh], [320, 240]);
  assert.deepEqual([dx, dy], [40, 80]);
});

test("pad 超过 0.4 被夹住，不会算出负尺寸", () => {
  const log = run(100, 100, 100, 100, { bg: "color", pad: 5 });
  const [, , , , , , , dw, dh] = log.find((c) => c[0] === "drawImage");
  assert.equal(dw >= 1, true);
  assert.equal(dh >= 1, true);
});

test("模糊底：先缩到很小再逐级放回，不止画一次", () => {
  const log = run(400, 300, 400, 400, { bg: "blur", blur: 24 });
  const draws = log.filter((c) => c[0] === "drawImage");
  // 第一笔是源图 → 缩略图，中间若干笔逐级放大，最后一笔是前景
  assert.equal(draws.length >= 4, true);
  // 最后一定是前景：400×300 落在 400×400 中间
  assert.deepEqual(draws[draws.length - 1].slice(6), [0, 50, 400, 300]);
});

test("blur 越大，缩略图越小", () => {
  const a = run(400, 300, 400, 400, { bg: "blur", blur: 8 });
  const b = run(400, 300, 400, 400, { bg: "blur", blur: 64 });
  const firstA = a.find((c) => c[0] === "drawImage");
  const firstB = b.find((c) => c[0] === "drawImage");
  // drawImage(source, sx,sy,sw,sh, dx,dy,dw,dh) → dw 在索引 8
  assert.equal(firstB[8] < firstA[8], true);
});

test("fillCanvas 用目标尺寸造画布并画一遍", () => {
  const log = makeLog();
  globalThis.__log = log;
  const out = fillCanvas(stubCanvas(400, 300, log), { ratio: "1:1", bg: "color", color: "#fff" });
  assert.equal(out.width, 346);
  assert.equal(out.height, 346);
  const draws = log.filter((c) => c[0] === "drawImage");
  assert.equal(draws.length, 1);
});

test("RATIOS 与 DEFAULT 字段完整", () => {
  assert.deepEqual(RATIOS.map((r) => r.key), ["source", "1:1", "4:5", "9:16", "16:9"]);
  assert.deepEqual(Object.keys(DEFAULT).sort(), ["bg", "blur", "color", "pad", "ratio"]);
});

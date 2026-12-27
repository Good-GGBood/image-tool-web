import test from "node:test";
import assert from "node:assert/strict";

// 桩：把所有绘制调用按顺序记下来，用来断言"画了什么、在哪画"。
function stubCtx(log) {
  return {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 0,
    shadowColor: "",
    shadowBlur: 0,
    shadowOffsetY: 0,
    save: () => log.push(["save"]),
    restore: () => log.push(["restore"]),
    beginPath: () => log.push(["beginPath"]),
    closePath: () => log.push(["closePath"]),
    rect: (...a) => log.push(["rect", ...a]),
    moveTo: (...a) => log.push(["moveTo", ...a]),
    arcTo: (...a) => log.push(["arcTo", ...a]),
    clip: () => log.push(["clip"]),
    fill: () => log.push(["fill"]),
    stroke: () => log.push(["stroke"]),
    fillRect: (...a) => log.push(["fillRect", ...a]),
    drawImage: (...a) => log.push(["drawImage", ...a]),
    createLinearGradient: () => ({ addColorStop: () => {} }),
  };
}

const { DEFAULT, BACKS, framedSize, paintFrame } = await import("../src/core/frame.js");

function run(sw, sh, outW, outH, opts) {
  const log = [];
  paintFrame(stubCtx(log), { tag: "src" }, sw, sh, outW, outH, opts);
  return log;
}

test("输出尺寸等于原图加上两侧边距", () => {
  // 短边 200 × 7% ≈ 14 像素
  const a = framedSize(400, 200, { pad: 7 });
  assert.equal(a.pad, 14);
  assert.equal(a.width, 428);
  assert.equal(a.height, 228);
});

test("边距为 0 时输出尺寸与原图相同", () => {
  assert.deepEqual(framedSize(400, 200, { pad: 0 }), { width: 400, height: 200, pad: 0 });
});

test("边距与圆角都夹在合法范围里", () => {
  // 边距上限 25%、圆角上限 50%
  assert.equal(framedSize(100, 100, { pad: 999 }).pad, 25);
  assert.equal(framedSize(100, 100, { pad: -5 }).pad, 0);
});

test("透明底不铺背景，纯色底铺满整张", () => {
  const none = run(200, 100, 200, 100, { back: "none", pad: 0 });
  assert.equal(none.filter((c) => c[0] === "fillRect").length, 0);

  // 200×100 短边是 100，7% 得到 7 像素边距 → 214×114
  const solid = run(200, 100, 214, 114, { back: "color", color: "#123456", pad: 7 });
  const fills = solid.filter((c) => c[0] === "fillRect");
  assert.equal(fills.length, 1);
  assert.deepEqual(fills[0].slice(1), [0, 0, 214, 114]);
});

test("是否画阴影由边距决定：没有边距就没地方落阴影", () => {
  const withPad = run(200, 100, 214, 114, { pad: 7, shadow: 30 });
  assert.ok(withPad.some((c) => c[0] === "fill"));

  const noPad = run(200, 100, 200, 100, { pad: 0, shadow: 30 });
  // 只剩 clip 后的 drawImage，没有阴影那次 fill
  assert.equal(noPad.filter((c) => c[0] === "fill").length, 0);
});

test("图片按边距缩进画布里，不是铺满整张", () => {
  const log = run(200, 100, 214, 114, { pad: 7, back: "none", shadow: 0, stroke: 0 });
  const draw = log.find((c) => c[0] === "drawImage");
  // 短边 100 × 7% = 7 像素边距，输出 214×114 → 图占 200×100，从 (7,7) 开始
  assert.deepEqual(draw.slice(2), [7, 7, 200, 100]);
});

test("圆角为 0 走直角路径", () => {
  const log = run(200, 100, 200, 100, { pad: 0, radius: 0, shadow: 0, stroke: 0 });
  assert.ok(log.some((c) => c[0] === "rect"));
  assert.equal(log.filter((c) => c[0] === "arcTo").length, 0);
});

test("圆角大于 0 时用四段 arcTo", () => {
  const log = run(200, 100, 200, 100, { pad: 0, radius: 4, shadow: 0, stroke: 0 });
  assert.equal(log.filter((c) => c[0] === "arcTo").length, 4);
});

test("描边宽度为 0 时不描边", () => {
  const log = run(200, 100, 214, 114, { pad: 7, stroke: 0 });
  assert.equal(log.filter((c) => c[0] === "stroke").length, 0);
});

test("预览缩放：几何量跟着 outW 一起缩，观感不变", () => {
  // 同样的输入，输出宽度减半 → 边距与圆角也减半
  const full = run(200, 100, 214, 114, { pad: 7, radius: 4, shadow: 0, stroke: 0, back: "none" });
  const half = run(200, 100, 107, 57, { pad: 7, radius: 4, shadow: 0, stroke: 0, back: "none" });
  const a = full.find((c) => c[0] === "drawImage");
  const b = half.find((c) => c[0] === "drawImage");
  assert.ok(Math.abs(a[3] / 2 - b[3]) < 0.01);
  assert.ok(Math.abs(a[4] / 2 - b[4]) < 0.01);
  assert.ok(Math.abs(a[2] / 2 - b[2]) < 0.01);
});

test("默认值可枚举，背景选项含透明", () => {
  assert.ok(DEFAULT.pad > 0);
  assert.deepEqual(
    BACKS.map(([k]) => k),
    ["none", "color", "gradient"],
  );
});

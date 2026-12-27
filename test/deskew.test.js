import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  MAX_ANGLE,
  clampAngle,
  fitRatio,
  deskewSize,
  deskewPlan,
  drawDeskew,
} from "../src/core/deskew.js";

const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;

/** 记录调用的假 ctx，够断言"画到哪、多大、转多少"就行。 */
function stubCtx() {
  const calls = [];
  return {
    calls,
    setTransform: (...a) => calls.push(["setTransform", ...a]),
    clearRect: (...a) => calls.push(["clearRect", ...a]),
    fillRect: (...a) => calls.push(["fillRect", ...a]),
    translate: (...a) => calls.push(["translate", ...a]),
    rotate: (...a) => calls.push(["rotate", ...a]),
    drawImage: (...a) => calls.push(["drawImage", ...a]),
    set fillStyle(v) {
      calls.push(["fillStyle", v]);
    },
    imageSmoothingQuality: "low",
  };
}

test("默认是不动：0° 且裁切打开", () => {
  assert.equal(DEFAULT.angle, 0);
  assert.equal(DEFAULT.crop, true);
  assert.equal(fitRatio(800, 600, 0), 1);
  assert.deepEqual(deskewSize(800, 600, 0, true), { width: 800, height: 600 });
});

test("角度夹在 ±45° 之内，数字以外的输入当 0", () => {
  assert.equal(clampAngle(90), MAX_ANGLE);
  assert.equal(clampAngle(-90), -MAX_ANGLE);
  assert.equal(clampAngle("12.5"), 12.5);
  assert.equal(clampAngle("abc"), 0);
  assert.equal(clampAngle(undefined), 0);
  assert.equal(clampAngle(Number.NaN), 0);
});

test("fitRatio 用真实宽高：方形对称，长方不对称", () => {
  // 45° 时方形 k = 1/(cos45+sin45) = 0.7071
  assert.ok(near(fitRatio(500, 500, 45), 1 / Math.SQRT2, 1e-4));
  // 横图转 45° 受高度限制，k 比方形更小
  assert.ok(fitRatio(1600, 400, 45) < fitRatio(500, 500, 45));
  // 竖图反过来
  assert.ok(fitRatio(400, 1600, 45) < fitRatio(500, 500, 45));
  // 转多少度，两个方向都对称（正负同值）
  assert.ok(near(fitRatio(800, 600, 12), fitRatio(800, 600, -12), 1e-9));
  // 角度越大留得越少
  assert.ok(fitRatio(800, 600, 5) > fitRatio(800, 600, 15));
});

test("deskewSize 关掉裁切就原尺寸，开着就缩到内接矩形", () => {
  assert.deepEqual(deskewSize(800, 600, 20, false), { width: 800, height: 600 });
  const a = deskewSize(800, 600, 20, true);
  assert.ok(a.width < 800 && a.height < 600);
  // 长宽比保持不变
  assert.ok(Math.abs(a.width / a.height - 800 / 600) < 0.01);
  // 再怎么转也不会缩成 0
  const tiny = deskewSize(3, 3, 45, true);
  assert.ok(tiny.width >= 1 && tiny.height >= 1);
});

test("deskewPlan 把角度夹好，尺寸跟 deskewSize 一致", () => {
  const plan = deskewPlan(800, 600, { angle: 100, crop: true });
  assert.equal(plan.angle, 45);
  assert.deepEqual({ width: plan.width, height: plan.height }, deskewSize(800, 600, 45, true));
  const off = deskewPlan(800, 600, {});
  assert.equal(off.angle, 0);
  assert.equal(off.crop, true);
});

test("drawDeskew 先清空再铺底色，然后绕中心旋转画图", () => {
  const ctx = stubCtx();
  drawDeskew(ctx, { width: 400, height: 300 }, 400, 300, 10, { width: 380, height: 285, fill: "#fff" });
  const names = ctx.calls.map((c) => c[0]);
  assert.deepEqual(names.slice(0, 5), ["setTransform", "clearRect", "fillStyle", "fillRect", "translate"]);
  assert.deepEqual(ctx.calls[1], ["clearRect", 0, 0, 380, 285]);
  assert.deepEqual(ctx.calls[2], ["fillStyle", "#fff"]);
  assert.deepEqual(ctx.calls[3], ["fillRect", 0, 0, 380, 285]);
  assert.deepEqual(ctx.calls[4], ["translate", 190, 142.5]);
  const rot = ctx.calls.find((c) => c[0] === "rotate");
  assert.ok(near(rot[1], (10 * Math.PI) / 180));
  // 最后必须把变换还原，否则后续绘制全歪
  assert.deepEqual(ctx.calls.at(-1), ["setTransform", 1, 0, 0, 1, 0, 0]);
  assert.equal(ctx.imageSmoothingQuality, "high");
});

test("drawDeskew 不传 fill 就不铺底色（留透明）", () => {
  const ctx = stubCtx();
  drawDeskew(ctx, { width: 100, height: 100 }, 100, 100, 0);
  const names = ctx.calls.map((c) => c[0]);
  assert.ok(!names.includes("fillRect"));
  assert.ok(!names.includes("fillStyle"));
});

test("drawDeskew 把源图缩放到输出画布内接矩形大小", () => {
  const ctx = stubCtx();
  // 输出 707×707 承接 1000×1000 的源图（45° 内接）
  drawDeskew(ctx, { width: 1000, height: 1000 }, 1000, 1000, 45, { width: 707, height: 707, fill: null });
  const draw = ctx.calls.find((c) => c[0] === "drawImage");
  assert.equal(draw.length, 6); // 名字 + src + x,y,w,h
  assert.ok(near(draw[2], -353.5, 0.5));
  assert.ok(near(draw[3], -353.5, 0.5));
  assert.ok(near(draw[4], 707, 0.5));
  assert.ok(near(draw[5], 707, 0.5));
});

import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  MAX_BLUR,
  normalize,
  isIdentity,
  reflectionSize,
  drawReflection,
} from "../src/core/reflection.js";

/** 记录调用的假 ctx：够断言"画到哪、多大、翻转了多少"就行。 */
function stubCtx({ blur = 0 } = {}) {
  const calls = [];
  const state = { gco: "source-over", alpha: 1 };
  const grad = { stops: [], addColorStop: (at, color) => grad.stops.push([at, color]) };
  return {
    calls,
    grad,
    save: () => calls.push(["save"]),
    restore: () => calls.push(["restore"]),
    setTransform: (...a) => calls.push(["setTransform", ...a]),
    clearRect: (...a) => calls.push(["clearRect", ...a]),
    fillRect: (...a) => calls.push(["fillRect", ...a]),
    beginPath: () => calls.push(["beginPath"]),
    rect: (...a) => calls.push(["rect", ...a]),
    clip: () => calls.push(["clip"]),
    translate: (...a) => calls.push(["translate", ...a]),
    scale: (...a) => calls.push(["scale", ...a]),
    drawImage: (...a) => calls.push(["drawImage", ...a]),
    createLinearGradient: (...a) => {
      calls.push(["createLinearGradient", ...a]);
      return grad;
    },
    getImageData: (x, y, w, h) => {
      const data = new Uint8ClampedArray(w * h * 4).fill(128);
      return { data, width: w, height: h };
    },
    putImageData: (...a) => calls.push(["putImageData", ...a]),
    set globalCompositeOperation(v) {
      state.gco = v;
      calls.push(["gco", v]);
    },
    get globalCompositeOperation() {
      return state.gco;
    },
    set globalAlpha(v) {
      state.alpha = v;
    },
    get globalAlpha() {
      return state.alpha;
    },
    set fillStyle(v) {
      calls.push(["fillStyle", typeof v === "string" ? v : "gradient"]);
    },
  };
}

test("默认不生成倒影", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.deepEqual(reflectionSize(800, 600, DEFAULT), { width: 800, height: 600, gapPx: 0, reflH: 0 });
});

test("参数都夹在范围内，乱写的当默认", () => {
  const o = normalize({ ratio: 5, gap: -1, fade: 9, blur: 99 });
  assert.equal(o.ratio, 1);
  assert.equal(o.gap, 0);
  assert.equal(o.fade, 1);
  assert.equal(o.blur, MAX_BLUR);
  const bad = normalize({ ratio: "x", gap: null, fade: undefined, blur: NaN });
  assert.deepEqual(bad, DEFAULT);
});

test("输出高度 = 原图 + 空隙 + 倒影，宽度不变", () => {
  const s = reflectionSize(400, 300, { ratio: 0.5, gap: 0.1, fade: 0.8, blur: 0 });
  assert.equal(s.width, 400);
  assert.equal(s.gapPx, 30);
  assert.equal(s.reflH, 150);
  assert.equal(s.height, 300 + 30 + 150);
});

test("倒影比原图还高时只取源图那么高，不会读出界", () => {
  const s = reflectionSize(100, 50, { ratio: 1, gap: 0, fade: 0.5, blur: 0 });
  assert.equal(s.reflH, 50);
  const ctx = stubCtx();
  drawReflection(ctx, { width: 100, height: 50 }, 100, 50, { ratio: 1, gap: 0, fade: 0.5, blur: 0 });
  const draws = ctx.calls.filter((c) => c[0] === "drawImage");
  assert.equal(draws.length, 2);
  // 第二次是倒影：源高只能等于原图高
  assert.equal(draws[1][5], 50); // drawImage 九参数里第 5 个是源高
});

test("倒影先画在下方、翻着画", () => {
  const ctx = stubCtx();
  drawReflection(ctx, {}, 200, 100, { ratio: 0.5, gap: 0.05, fade: 0.8, blur: 0 });
  const t = ctx.calls.find((c) => c[0] === "translate");
  const sc = ctx.calls.find((c) => c[0] === "scale");
  // 空隙 5、倒影高 50，所以平移落在 100+5+50 = 155
  assert.deepEqual(t.slice(1), [0, 155]);
  assert.deepEqual(sc.slice(1), [1, -1]);
});

test("渐隐从实到全透明，fade=0 时整段都是实的", () => {
  const ctx = stubCtx();
  drawReflection(ctx, {}, 100, 100, { ratio: 0.5, gap: 0, fade: 0, blur: 0 });
  assert.deepEqual(ctx.grad.stops, [
    [0, "rgba(0,0,0,1)"],
    [1, "rgba(0,0,0,1)"],
  ]);

  const ctx2 = stubCtx();
  drawReflection(ctx2, {}, 100, 100, { ratio: 0.5, gap: 0, fade: 0.6, blur: 0 });
  // 顶部到 40% 处仍然是实的
  assert.deepEqual(ctx2.grad.stops[1], [0.4, "rgba(0,0,0,1)"]);
});

test("渐隐用 destination-in 并且只作用在倒影那一块", () => {
  const ctx = stubCtx();
  drawReflection(ctx, {}, 120, 80, { ratio: 0.5, gap: 0.1, fade: 0.8, blur: 0 });
  const gcos = ctx.calls.filter((c) => c[0] === "gco").map((c) => c[1]);
  assert.ok(gcos.includes("destination-in"));
  const rect = ctx.calls.find((c) => c[0] === "rect");
  assert.deepEqual(rect.slice(1), [0, 88, 120, 40]); // 80 + 8 空隙，高 40
  // 收尾必须回到 source-over，否则后续绘制会把整张图当遮罩挖掉
  assert.equal(gcos[gcos.length - 1], "source-over");
});

test("模糊只糊倒影，不碰上面的原图，也不改 alpha", () => {
  const ctx = stubCtx();
  drawReflection(ctx, {}, 40, 40, { ratio: 0.5, gap: 0, fade: 0.5, blur: 3 });
  const get = ctx.calls.find((c) => c[0] === "putImageData");
  assert.ok(get, "应该把模糊后的像素写回去");
  assert.deepEqual(get.slice(2), [0, 40]); // 只写倒影区（原图高 40，从 y=40 起）
});

test("ratio 为 0 时只画原图，不建渐变也不裁剪", () => {
  const ctx = stubCtx();
  drawReflection(ctx, {}, 50, 50, { ratio: 0, gap: 0.1, fade: 1, blur: 5 });
  assert.equal(ctx.calls.filter((c) => c[0] === "drawImage").length, 1);
  assert.equal(ctx.calls.filter((c) => c[0] === "clip").length, 0);
  assert.equal(ctx.calls.filter((c) => c[0] === "createLinearGradient").length, 0);
});

test("1×1 输入不除零、不产生 0 宽画布", () => {
  const s = reflectionSize(1, 1, { ratio: 0.5, gap: 0.5, fade: 0.5, blur: 0 });
  assert.ok(s.width >= 1 && s.height >= 1);
});

test("每次开画都先复位变换与合成方式", () => {
  const ctx = stubCtx();
  drawReflection(ctx, {}, 10, 10, { ratio: 0.5, gap: 0, fade: 0.5, blur: 0 });
  assert.deepEqual(ctx.calls[0], ["setTransform", 1, 0, 0, 1, 0, 0]);
  assert.deepEqual(ctx.calls[1], ["gco", "source-over"]);
});

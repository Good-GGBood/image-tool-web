import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MAX_RADIUS,
  MAX_STROKES,
  MIN_RADIUS,
  MODES,
  buildOffsets,
  clampStroke,
  isIdentity,
  liquify,
  normalize,
} from "../src/core/liquify.js";

const W = 60;
const H = 60;

/** 左黑右白 + 上半绿下半蓝的分块图，任何方向的形变都测得出。 */
function makeImage(w = W, h = H) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      d[p] = x < w / 2 ? 0 : 255;
      d[p + 1] = 128;
      d[p + 2] = y < h / 2 ? 0 : 255;
      d[p + 3] = 255;
    }
  }
  return d;
}

function pixel(d, w, x, y) {
  const p = (y * w + x) * 4;
  return [d[p], d[p + 1], d[p + 2], d[p + 3]];
}

/** 某一行里第一个"红通道过半"的列号 —— 也就是黑白分界的位置。 */
function splitAt(d, w, row) {
  for (let x = 0; x < w; x++) if (d[(row * w + x) * 4] > 128) return x;
  return -1;
}

function brightArea(d) {
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] > 128) n++;
  return n;
}

test("液化：空笔画时恒等", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity(undefined), true);
  assert.equal(isIdentity({ strokes: [] }), true);
  assert.equal(isIdentity({ strokes: [{ x0: 0.5, y0: 0.5 }] }), false);
});

test("液化：没有笔画时一个像素都不动", () => {
  const d = makeImage();
  const before = new Uint8ClampedArray(d);
  const out = liquify(d, W, H, { strokes: [] });
  assert.equal(out.moved, 0);
  assert.equal(out.strokes, 0);
  assert.deepEqual([...d], [...before]);
});

test("液化：笔画参数夹回范围，坏字段回落", () => {
  const s = clampStroke({ x0: -9, y0: 9, x1: 99, y1: -99, r: 9, strength: 900, mode: "nope" });
  assert.equal(s.x0, -0.5);
  assert.equal(s.y0, 1.5);
  assert.equal(s.x1, 1.5);
  assert.equal(s.y1, -0.5);
  assert.equal(s.r, MAX_RADIUS);
  assert.equal(s.strength, 100);
  assert.equal(s.mode, "push");
  assert.equal(clampStroke(null), null);
  assert.equal(clampStroke("x"), null);
});

test("液化：半径下限夹得住，缺字段用默认半径", () => {
  const s = clampStroke({ r: 0 });
  assert.equal(s.r, MIN_RADIUS);
  const t = clampStroke({});
  assert.ok(t.r > MIN_RADIUS && t.r < MAX_RADIUS);
  assert.equal(t.strength, 50);
});

test("液化：四种模式都在表里", () => {
  assert.deepEqual(MODES.map((m) => m[0]), ["push", "bloat", "pinch", "twirl"]);
  assert.deepEqual(MODES.map((m) => m[1]), ["推挤", "膨胀", "收缩", "漩涡"]);
});

test("液化：力量为 0 的笔画在归一化时被丢掉", () => {
  const o = normalize({ strokes: [{ x0: 0.5, y0: 0.5, strength: 0 }, { x0: 0.2, y0: 0.2, strength: 30 }] });
  assert.equal(o.strokes.length, 1);
  assert.equal(o.strokes[0].strength, 30);
});

test("液化：笔画超出上限只留最新的", () => {
  const list = [];
  for (let i = 0; i < MAX_STROKES + 5; i++) {
    list.push({ x0: 0.1 + i * 0.001, y0: 0.5, x1: 0.1 + i * 0.001, y1: 0.5, strength: 40 });
  }
  const o = normalize({ strokes: list });
  assert.equal(o.strokes.length, MAX_STROKES);
  assert.equal(o.strokes[0].x0, list[5].x0);
});

test("液化：推挤把画面往拖动方向推", () => {
  const d = makeImage();
  const before = splitAt(d, W, 30);
  const out = liquify(d, W, H, {
    strokes: [{ x0: 0.3, y0: 0.5, x1: 0.6, y1: 0.5, r: 0.15, strength: 90, mode: "push" }],
  });
  assert.ok(out.moved > 100, `应该挪动不少像素，实际 ${out.moved}`);
  const after = splitAt(d, W, 30);
  assert.ok(after > before + 2, `分界线东移说明画面被往右推了：${before} -> ${after}`);
});

test("液化：推挤的位移取的是负号（场记的是取样位置）", () => {
  const f = buildOffsets(
    [{ x0: 0.3, y0: 0.5, x1: 0.6, y1: 0.5, r: 0.15, strength: 100, mode: "push" }],
    W,
    H,
  );
  const x = Math.round(0.45 * (W - 1));
  const o = (30 * W + x) * 2;
  assert.ok(f[o] < -1, `往右推的笔画，取样点该在左边，实际 dx=${f[o].toFixed(2)}`);
  assert.ok(Math.abs(f[o + 1]) < 0.01, "纯水平笔画不该有竖直位移");
});

test("液化：膨胀让亮块变大，收缩让它变小", () => {
  const block = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4;
      const inB = x >= 24 && x < 36 && y >= 24 && y < 36;
      block[p] = inB ? 255 : 0;
      block[p + 1] = inB ? 255 : 0;
      block[p + 2] = inB ? 255 : 0;
      block[p + 3] = 255;
    }
  }
  const base = brightArea(block);
  const grow = new Uint8ClampedArray(block);
  liquify(grow, W, H, { strokes: [{ x0: 0.5, y0: 0.5, x1: 0.5, y1: 0.5, r: 0.3, strength: 100, mode: "bloat" }] });
  const shrink = new Uint8ClampedArray(block);
  liquify(shrink, W, H, { strokes: [{ x0: 0.5, y0: 0.5, x1: 0.5, y1: 0.5, r: 0.3, strength: 100, mode: "pinch" }] });
  assert.ok(brightArea(grow) > base * 1.3, `膨胀该变大：${base} -> ${brightArea(grow)}`);
  assert.ok(brightArea(shrink) < base * 0.7, `收缩该变小：${base} -> ${brightArea(shrink)}`);
});

test("液化：漩涡让位移垂直于半径", () => {
  const f = buildOffsets(
    [{ x0: 0.5, y0: 0.5, x1: 0.5, y1: 0.5, r: 0.4, strength: 100, mode: "twirl" }],
    W,
    H,
  );
  // 笔心正右方一点：位移该是竖直的，不该有水平分量
  const cx = (W - 1) / 2 + 8;
  const cy = (H - 1) / 2;
  const o = ((Math.round(cy) * W) + Math.round(cx)) * 2;
  assert.ok(Math.abs(f[o]) < Math.abs(f[o + 1]) * 0.4, `正右方的位移该主要是竖直的：${f[o].toFixed(2)} / ${f[o + 1].toFixed(2)}`);
});

test("液化：笔刷范围外一个像素都不动", () => {
  const d = makeImage();
  const before = new Uint8ClampedArray(d);
  liquify(d, W, H, { strokes: [{ x0: 0.8, y0: 0.8, x1: 0.85, y1: 0.8, r: 0.06, strength: 100, mode: "push" }] });
  // 左上角离笔心很远，必须原样
  for (let y = 0; y < 6; y++) {
    for (let x = 0; x < 6; x++) {
      const p = (y * W + x) * 4;
      assert.deepEqual([...d.slice(p, p + 4)], [...before.slice(p, p + 4)], `(${x},${y}) 不该被动`);
    }
  }
});

test("液化：边缘夹取，不会在画面边上撕出空洞", () => {
  const d = makeImage();
  liquify(d, W, H, { strokes: [{ x0: 0.02, y0: 0.5, x1: 0.4, y1: 0.5, r: 0.2, strength: 100, mode: "push" }] });
  for (let y = 0; y < H; y++) {
    assert.equal(d[(y * W) * 4 + 3], 255, `第 ${y} 行最左列的 alpha 该仍是 255`);
  }
});

test("液化：alpha 不会被改掉", () => {
  const d = makeImage();
  for (let i = 3; i < d.length; i += 4) d[i] = 200;
  liquify(d, W, H, { strokes: [{ x0: 0.5, y0: 0.5, x1: 0.55, y1: 0.5, r: 0.2, strength: 100 }] });
  for (let i = 3; i < d.length; i += 4) assert.equal(d[i], 200);
});

test("液化：同一组笔画跑两次结果逐字节一致", () => {
  const opts = { strokes: [{ x0: 0.2, y0: 0.3, x1: 0.6, y1: 0.7, r: 0.18, strength: 70, mode: "twirl" }] };
  const a = makeImage();
  const b = makeImage();
  liquify(a, W, H, opts);
  liquify(b, W, H, opts);
  assert.deepEqual([...a], [...b]);
});

test("液化：多笔叠加时后面那笔在已变形的基础上继续推", () => {
  const one = makeImage();
  liquify(one, W, H, { strokes: [{ x0: 0.3, y0: 0.5, x1: 0.5, y1: 0.5, r: 0.15, strength: 90 }] });
  const two = makeImage();
  const out = liquify(two, W, H, {
    strokes: [
      { x0: 0.3, y0: 0.5, x1: 0.5, y1: 0.5, r: 0.15, strength: 90 },
      { x0: 0.5, y0: 0.5, x1: 0.7, y1: 0.5, r: 0.15, strength: 90 },
    ],
  });
  assert.equal(out.strokes, 2);
  assert.notDeepEqual([...one], [...two]);
  assert.ok(splitAt(two, W, 30) > splitAt(one, W, 30), "两笔该比一笔推得更远");
});

test("液化：零尺寸与 1×1 不崩", () => {
  assert.equal(liquify(new Uint8ClampedArray(0), 0, 0, { strokes: [{ x0: 0.5, y0: 0.5, strength: 50 }] }).moved, 0);
  assert.equal(liquify(new Uint8ClampedArray(4), 1, 1, { strokes: [{ x0: 0.5, y0: 0.5, strength: 50 }] }).moved, 0);
  const tiny = new Uint8ClampedArray([10, 20, 30, 255]);
  assert.equal(liquify(tiny, 1, 1, { strokes: [{ x0: 0.5, y0: 0.5, strength: 100 }] }).moved, 0);
});

test("液化：2×2 也能跑，且不做插值越界", () => {
  const d = new Uint8ClampedArray([0, 0, 0, 255, 255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255]);
  const out = liquify(d, 2, 2, { strokes: [{ x0: 0.5, y0: 0.5, x1: 0.6, y1: 0.5, r: 0.5, strength: 100 }] });
  assert.ok(out.moved >= 0);
  for (const v of d) assert.ok(v >= 0 && v <= 255);
});

test("液化：位移场按短边换算，横图竖图推出去的是同一块地方", () => {
  const wide = buildOffsets([{ x0: 0.5, y0: 0.5, x1: 0.5, y1: 0.5, r: 0.2, strength: 100, mode: "bloat" }], 200, 100);
  const tall = buildOffsets([{ x0: 0.5, y0: 0.5, x1: 0.5, y1: 0.5, r: 0.2, strength: 100, mode: "bloat" }], 100, 200);
  // 两张图短边都是 100，笔心左右各一格处的位移量该相等
  const wx = Math.round(0.5 * 199) + 5;
  const wy = Math.round(0.5 * 99);
  const dxWide = Math.abs(wide[(wy * 200 + wx) * 2]);
  const tx = Math.round(0.5 * 99) + 5;
  const ty = Math.round(0.5 * 199);
  const dxTall = Math.abs(tall[(ty * 100 + tx) * 2]);
  assert.ok(Math.abs(dxWide - dxTall) < 0.6, `横向 ${dxWide.toFixed(2)} 与纵向 ${dxTall.toFixed(2)} 该接近`);
});

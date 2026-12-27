import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  MAX_STROKES,
  MIN_RADIUS,
  MAX_RADIUS,
  MODES,
  isIdentity,
  modeOf,
  normalize,
  holePlane,
  pushPull,
  stretchFill,
  inpaint,
} from "../src/core/inpaint.js";

// 一张 width×height 的图，回调里给每个像素一个颜色
function make(width, height, fn) {
  const d = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a = 255] = fn(x, y);
      const p = (y * width + x) * 4;
      d[p] = r;
      d[p + 1] = g;
      d[p + 2] = b;
      d[p + 3] = a;
    }
  }
  return d;
}

const at = (d, w, x, y) => {
  const p = (y * w + x) * 4;
  return [d[p], d[p + 1], d[p + 2], d[p + 3]];
};

test("默认状态不动像素", () => {
  const d = make(8, 8, () => [10, 20, 30]);
  const before = Uint8ClampedArray.from(d);
  assert.equal(isIdentity(DEFAULT), true);
  const r = inpaint(d, 8, 8, DEFAULT);
  assert.equal(r.touched, 0);
  assert.deepEqual(Array.from(d), Array.from(before));
});

test("没有笔画时恒等", () => {
  const d = make(8, 8, () => [0, 0, 0]);
  assert.equal(inpaint(d, 8, 8, { strokes: [] }).touched, 0);
  assert.equal(inpaint(d, 8, 8, { strokes: [], mode: "smooth", blend: 100 }).touched, 0);
});

test("参数夹回与坏值回落", () => {
  const n = normalize({ strokes: [{ x0: 0.5, y0: 0.5, x1: 0.5, y1: 0.5, r: 5 }], blend: 500, mode: "nope" });
  assert.equal(n.blend, 100);
  assert.equal(n.mode, "smooth");
  assert.ok(n.strokes[0].r <= MAX_RADIUS);
  assert.equal(normalize(null).blend, 100);
  assert.equal(normalize({ blend: "" }).blend, 100);
  assert.equal(normalize({ blend: NaN }).blend, 100);
});

test("小半径被夹到下限", () => {
  const n = normalize({ strokes: [{ x0: 0.5, y0: 0.5, x1: 0.5, y1: 0.5, r: 0 }] });
  assert.ok(n.strokes[0].r >= MIN_RADIUS);
});

test("模式表与 modeOf", () => {
  assert.equal(MODES.length, 2);
  assert.deepEqual(modeOf("smooth"), { key: "smooth", label: "平滑补" });
  assert.equal(modeOf("nope"), null);
});

test("超上限只留最新", () => {
  const strokes = Array.from({ length: MAX_STROKES + 5 }, (_, i) => ({ x0: 0.1, y0: 0.1, x1: 0.1 + i * 1e-4, y1: 0.1, r: 0.05 }));
  const n = normalize({ strokes });
  assert.equal(n.strokes.length, MAX_STROKES);
  assert.ok(Math.abs(n.strokes[n.strokes.length - 1].x1 - (0.1 + (MAX_STROKES + 4) * 1e-4)) < 1e-9);
});

test("holePlane 按 128 切分", () => {
  const m = new Uint8Array([0, 127, 128, 255]);
  assert.deepEqual(Array.from(holePlane(m)), [0, 0, 1, 1]);
});

test("平滑补把纯色背景上的红点抹掉", () => {
  const d = make(40, 40, (x, y) => (x > 18 && x < 22 && y > 18 && y < 22 ? [220, 30, 30] : [80, 120, 160]));
  const r = inpaint(d, 40, 40, { strokes: [{ x0: 0.5, y0: 0.5, x1: 0.5, y1: 0.5, r: 0.14 }], mode: "smooth", blend: 100 });
  assert.ok(r.touched > 0);
  const [rr, gg, bb] = at(d, 40, 20, 20);
  assert.ok(Math.abs(rr - 80) < 12, `红通道应回到背景 80，实际 ${rr}`);
  assert.ok(Math.abs(gg - 120) < 12, `绿通道应回到背景 120，实际 ${gg}`);
  assert.ok(Math.abs(bb - 160) < 12, `蓝通道应回到背景 160，实际 ${bb}`);
});

test("拉丝补沿行插值，竖线被抹平", () => {
  const d = make(40, 20, (x) => (x >= 18 && x <= 21 ? [255, 255, 255] : [40, 60, 80]));
  inpaint(d, 40, 20, { strokes: [{ x0: 0.5, y0: 0.1, x1: 0.5, y1: 0.9, r: 0.08 }], mode: "stretch", blend: 100 });
  const [r, g, b] = at(d, 40, 20, 10);
  assert.ok(r < 80, `白色竖线应被拉丝补掉，实际 ${r}`);
  assert.ok(Math.abs(g - 60) < 25, `应接近两侧的 60，实际 ${g}`);
  assert.ok(Math.abs(b - 80) < 25, `应接近两侧的 80，实际 ${b}`);
});

test("拉丝补不碰孔洞外的像素", () => {
  const d = make(30, 12, (x) => (x > 12 && x < 16 ? [250, 10, 10] : [30, 90, 150]));
  inpaint(d, 30, 12, { strokes: [{ x0: 0.47, y0: 0.5, x1: 0.47, y1: 0.5, r: 0.1 }], mode: "stretch", blend: 100 });
  assert.deepEqual(at(d, 30, 0, 5), [30, 90, 150, 255]);
  assert.deepEqual(at(d, 30, 29, 5), [30, 90, 150, 255]);
});

test("混合不到 100% 时只补一部分", () => {
  const make1 = () => make(24, 24, (x, y) => (x > 10 && x < 14 && y > 10 && y < 14 ? [240, 20, 20] : [100, 100, 100]));
  const full = make1();
  const half = make1();
  inpaint(full, 24, 24, { strokes: [{ x0: 0.5, y0: 0.5, x1: 0.5, y1: 0.5, r: 0.16 }], blend: 100 });
  inpaint(half, 24, 24, { strokes: [{ x0: 0.5, y0: 0.5, x1: 0.5, y1: 0.5, r: 0.16 }], blend: 50 });
  const f = at(full, 24, 12, 12)[0];
  const h = at(half, 24, 12, 12)[0];
  assert.ok(f < h, `满强度补得更干净（${f} < ${h}）`);
  assert.ok(h < 240, `半强度也该动一点（${h} < 240）`);
});

test("透明像素不参与、alpha 不被改", () => {
  const d = make(20, 20, (x, y) => (x > 8 && x < 12 && y > 8 && y < 12 ? [0, 0, 0, 0] : [200, 200, 200]));
  inpaint(d, 20, 20, { strokes: [{ x0: 0.5, y0: 0.5, x1: 0.5, y1: 0.5, r: 0.2 }], mode: "smooth" });
  assert.equal(at(d, 20, 10, 10)[3], 0);
});

test("两次跑逐字节一致", () => {
  const gen = () => make(30, 30, (x, y) => (x > 12 && x < 18 && y > 12 && y < 18 ? [230, 40, 40] : [60, 70, 80]));
  const a = gen();
  const b = gen();
  const opts = { strokes: [{ x0: 0.5, y0: 0.5, x1: 0.5, y1: 0.5, r: 0.18 }], mode: "smooth", blend: 100 };
  inpaint(a, 30, 30, opts);
  inpaint(b, 30, 30, opts);
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("零尺寸与 1×1 不崩", () => {
  const d = new Uint8ClampedArray(4);
  assert.equal(inpaint(d, 1, 1, { strokes: [{ x0: 0.5, y0: 0.5, x1: 0.5, y1: 0.5, r: 0.3 }] }).touched, 1);
  assert.equal(inpaint(new Uint8ClampedArray(0), 0, 0, { strokes: [] }).touched, 0);
});

test("pushPull 在整幅都是孔洞时不死循环", () => {
  const d = make(16, 16, () => [50, 80, 110]);
  const hole = new Uint8Array(16 * 16).fill(1);
  const filled = pushPull(d, 16, 16, hole);
  assert.equal(filled.length, 16 * 16 * 3);
  // 一个已知像素都没有时颜色是 0，但要保证不越界、不 NaN
  for (let i = 0; i < filled.length; i += 1) assert.ok(Number.isFinite(filled[i]));
});

test("stretchFill 整行都是孔洞时不崩且保留原色", () => {
  const d = make(10, 10, () => [12, 34, 56]);
  const hole = new Uint8Array(10 * 10).fill(1);
  const filled = stretchFill(d, 10, 10, hole);
  assert.ok(Number.isFinite(filled[0]));
});

test("拉丝补只看同一行，不串到别的行", () => {
  const d = make(20, 6, (x, y) => (y < 3 ? [200, 0, 0] : [0, 0, 200]));
  // 上半幅中间开个洞，补出来的应该是红的
  inpaint(d, 20, 6, { strokes: [{ x0: 0.5, y0: 0.17, x1: 0.5, y1: 0.17, r: 0.12 }], mode: "stretch", blend: 100 });
  const [r, , b] = at(d, 20, 10, 1);
  assert.ok(r > 150 && b < 60, `上半幅应补成红色，实际 r=${r} b=${b}`);
});

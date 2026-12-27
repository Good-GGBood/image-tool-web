import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  KINDS,
  PRESETS,
  MIN_COLS,
  MAX_COLS,
  normalize,
  presetOf,
  isIdentity,
  gridOf,
  gapPx,
  layout,
  jigsaw,
} from "../src/core/jigsaw.js";

const W = 400;
const H = 300;

function flat(w = W, h = H, rgb = [128, 128, 128]) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    d[i * 4] = rgb[0];
    d[i * 4 + 1] = rgb[1];
    d[i * 4 + 2] = rgb[2];
    d[i * 4 + 3] = 255;
  }
  return d;
}

/** 左亮右暗的横条：每块一个亮度，块之间能区分开。 */
function bands(w = W, h = H) {
  const d = flat(w, h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const v = Math.round(20 + (215 * x) / (w - 1));
      const i = (y * w + x) * 4;
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
    }
  }
  return d;
}

const at = (d, w, x, y) => d[(y * w + x) * 4];
const diffPixels = (a, b) => {
  let n = 0;
  for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) n += 1;
  return n;
};

function edgeOf(piece, name) {
  const [a, b] = piece.ranges[name];
  const out = [];
  for (let i = a; i < b; i += 1) out.push([piece.poly[i * 2], piece.poly[i * 2 + 1]]);
  return out;
}

function distToPolyline(px, py, pts) {
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i += 1) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[i + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const l2 = dx * dx + dy * dy;
    let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
    if (d < best) best = d;
  }
  return best;
}

const cache = new Map();
function run(key, make, opts, w = W, h = H) {
  if (!cache.has(key)) {
    const img = make(w, h);
    const before = Uint8ClampedArray.from(img);
    const res = jigsaw(img, w, h, opts);
    cache.set(key, { img, before, res });
  }
  return cache.get(key);
}

test("KINDS / PRESETS / DEFAULT 的形状", () => {
  assert.equal(KINDS.length, 3);
  assert.deepEqual(KINDS.map((k) => k[0]), ["light", "dark", "none"]);
  assert.equal(PRESETS.length, 4);
  assert.equal(new Set(PRESETS.map((p) => p.key)).size, 4);
  for (const p of PRESETS) {
    assert.ok(p.amount > 0 && p.amount <= 100);
    assert.ok(p.cols >= MIN_COLS && p.cols <= MAX_COLS);
    assert.ok(KINDS.some(([k]) => k === p.paper || k === "light"));
  }
  assert.equal(DEFAULT.amount, 0);
  assert.equal(DEFAULT.cols, 5);
});

test("默认是恒等：amount 0 时一个字节都不动", () => {
  const img = bands();
  const before = Uint8ClampedArray.from(img);
  const r = jigsaw(img, W, H, DEFAULT);
  assert.equal(diffPixels(img, before), 0);
  assert.equal(r.touched, 0);
  assert.equal(r.pieces, 0);
});

test("isIdentity 只看 amount", () => {
  assert.ok(isIdentity({}));
  assert.ok(isIdentity({ amount: 0 }));
  assert.ok(!isIdentity({ amount: 1 }));
  assert.ok(!isIdentity({ amount: 100, gap: 0 }));
});

test("normalize：越界夹住、空值回默认", () => {
  const n = normalize({ amount: 999, cols: 1, gap: -5, explode: 500, tilt: -1, shade: 999, bevel: 999, paper: "x", seed: -3 });
  assert.equal(n.amount, 100);
  assert.equal(n.cols, MIN_COLS);
  assert.equal(n.gap, 0);
  assert.equal(n.explode, 100);
  assert.equal(n.tilt, 0);
  assert.equal(n.shade, 100);
  assert.equal(n.bevel, 100);
  assert.equal(n.paper, "light");
  assert.equal(n.seed, 0);
  assert.deepEqual(normalize(undefined), DEFAULT);
  assert.equal(normalize({ cols: 99 }).cols, MAX_COLS);
});

test("presetOf：四档都给完整参数，而且不是同一个对象", () => {
  for (const p of PRESETS) {
    const got = presetOf(p.key);
    assert.equal(got.cols, p.cols);
    assert.equal(got.key, undefined);
    got.cols = 1;
    assert.notEqual(p.cols, 1);
  }
  assert.deepEqual(presetOf("nope"), {});
});

test("切几行几列：列数给定、行数按比例折算", () => {
  assert.deepEqual(gridOf(400, 300, 5), { cols: 5, rows: 4 });
  assert.deepEqual(gridOf(400, 400, 4), { cols: 4, rows: 4 });
  assert.deepEqual(gridOf(800, 200, 4), { cols: 4, rows: 2 }, "扁图至少 2 行");
  assert.deepEqual(gridOf(0, 0, 3), { cols: 3, rows: 3 }, "没尺寸就退回正方形");
  assert.equal(gridOf(400, 300, 99).cols, MAX_COLS);
});

test("锯缝宽度：跟块的大小走，跟分辨率无关", () => {
  assert.equal(gapPx(30, 0, 80, 75), 0, "强度 0 就没有缝");
  assert.ok(gapPx(30, 100, 80, 75) > 0);
  const small = gapPx(50, 100, 80, 80);
  const big = gapPx(50, 100, 160, 160);
  assert.ok(Math.abs(big / small - 2) < 0.05, `大块缝该宽一倍：${small} → ${big}`);
  assert.ok(gapPx(100, 100, 100, 100) > gapPx(10, 100, 100, 100));
});

test("layout：块数 = 行 × 列，每块四条边都在", () => {
  const lay = layout(W, H, { ...DEFAULT, amount: 100 });
  assert.equal(lay.rows, 4);
  assert.equal(lay.cols, 5);
  assert.equal(lay.pieces.length, 20);
  for (const p of lay.pieces) {
    for (const name of ["TOP", "RIGHT", "BOTTOM", "LEFT"]) {
      const [a, b] = p.ranges[name];
      assert.ok(b > a, `${name} 边没有点`);
    }
    assert.ok(p.poly.length > 40, "轮廓点太少");
    assert.equal(p.poly.length, p.normals.length);
  }
});

test("凸凹互补：右边和邻块的左边是同一条曲线", () => {
  const lay = layout(W, H, { ...DEFAULT, amount: 100 });
  let worst = 0;
  for (let r = 0; r < lay.rows; r += 1) {
    for (let c = 0; c + 1 < lay.cols; c += 1) {
      const A = lay.pieces[r * lay.cols + c];
      const B = lay.pieces[r * lay.cols + c + 1];
      const right = edgeOf(A, "RIGHT");
      const left = edgeOf(B, "LEFT");
      const midY = (r + 0.5) * lay.pieceH;
      for (const [x, y] of right) {
        const d = distToPolyline(x, 2 * midY - y, left);
        if (d > worst) worst = d;
      }
    }
  }
  assert.ok(worst < 1e-6, `左右边界最大偏差 ${worst}`);
});

test("凸凹互补：下边和邻块的上边是同一条曲线", () => {
  const lay = layout(W, H, { ...DEFAULT, amount: 100 });
  let worst = 0;
  for (let r = 0; r + 1 < lay.rows; r += 1) {
    for (let c = 0; c < lay.cols; c += 1) {
      const A = lay.pieces[r * lay.cols + c];
      const B = lay.pieces[(r + 1) * lay.cols + c];
      const bottom = edgeOf(A, "BOTTOM");
      const top = edgeOf(B, "TOP");
      const midX = (c + 0.5) * lay.pieceW;
      for (const [x, y] of bottom) {
        const d = distToPolyline(2 * midX - x, y, top);
        if (d > worst) worst = d;
      }
    }
  }
  assert.ok(worst < 1e-6, `上下边界最大偏差 ${worst}`);
});

test("最外圈是直边：一条边只有一个点", () => {
  const lay = layout(W, H, { ...DEFAULT, amount: 100 });
  for (let c = 0; c < lay.cols; c += 1) {
    assert.equal(edgeOf(lay.pieces[c], "TOP").length, 1, "第一行上边该是直的");
    const last = lay.pieces[(lay.rows - 1) * lay.cols + c];
    assert.equal(edgeOf(last, "BOTTOM").length, 1, "最后一行下边该是直的");
  }
  for (let r = 0; r < lay.rows; r += 1) {
    assert.equal(edgeOf(lay.pieces[r * lay.cols], "LEFT").length, 1, "第一列左边该是直的");
    const last = lay.pieces[r * lay.cols + lay.cols - 1];
    assert.equal(edgeOf(last, "RIGHT").length, 1, "最后一列右边该是直的");
  }
});

test("凸头伸出去正好是边长的 20%", () => {
  const lay = layout(W, H, { ...DEFAULT, amount: 100 });
  let checked = 0;
  for (const p of lay.pieces) {
    for (const name of ["RIGHT", "LEFT"]) {
      const pts = edgeOf(p, name);
      if (pts.length === 1) continue;
      const edgeX = name === "RIGHT" ? (p.col + 1) * lay.pieceW : p.col * lay.pieceW;
      let peak = 0;
      for (const [x] of pts) peak = Math.max(peak, Math.abs(x - edgeX));
      const want = 0.2 * lay.pieceH;
      assert.ok(Math.abs(peak - want) < 0.02 * want + 0.01, `${name} 凸头 ${peak}，该是 ${want}`);
      checked += 1;
    }
  }
  assert.ok(checked > 4, "该检查到好几条凸头边");
});

test("同一组参数永远同一副拼图；换 seed 才是另一副", () => {
  const a = layout(W, H, { ...DEFAULT, amount: 100, seed: 7 });
  const b = layout(W, H, { ...DEFAULT, amount: 100, seed: 7 });
  const c = layout(W, H, { ...DEFAULT, amount: 100, seed: 8 });
  assert.deepEqual(Array.from(a.pieces[6].poly), Array.from(b.pieces[6].poly));
  let differs = 0;
  for (let i = 0; i < a.pieces.length; i += 1) {
    const pa = Array.from(a.pieces[i].poly);
    const pc = Array.from(c.pieces[i].poly);
    if (pa.some((v, k) => Math.abs(v - pc[k]) > 1e-9)) differs += 1;
  }
  assert.ok(differs > a.pieces.length / 2, `换 seed 只有 ${differs} 块变了`);
});

test("缝和倒角都关掉时，切完跟原图逐像素一样", () => {
  const img = bands();
  const before = Uint8ClampedArray.from(img);
  const r = jigsaw(img, W, H, { ...DEFAULT, amount: 100, gap: 0, bevel: 0, shade: 0 });
  assert.equal(r.covered, W * H, "每个像素都该归某一块");
  assert.equal(diffPixels(img, before), 0, "没有缝没有倒角就不该改像素");
});

test("有缝就露出底：缝越多，底的像素越多", () => {
  const thin = run("gap10", bands, { ...DEFAULT, amount: 100, gap: 10, bevel: 0, shade: 0 });
  const wide = run("gap60", bands, { ...DEFAULT, amount: 100, gap: 60, bevel: 0, shade: 0 });
  assert.ok(thin.res.gap < wide.res.gap);
  assert.ok(wide.res.covered < thin.res.covered, `缝宽了盖住的该更少：${thin.res.covered} → ${wide.res.covered}`);
  assert.ok(wide.res.covered < W * H * 0.95);
});

test("深底和透明缝：底可以换成深色或者干脆挖空", () => {
  const dark = run("dark", bands, { ...DEFAULT, amount: 100, gap: 70, bevel: 0, shade: 0, paper: "dark" });
  let darkPix = 0;
  for (let i = 0; i < W * H; i += 1) if (dark.img[i * 4] < 40) darkPix += 1;
  assert.ok(darkPix > 1000, `深底像素只有 ${darkPix}`);

  const none = bands();
  jigsaw(none, W, H, { ...DEFAULT, amount: 100, gap: 70, bevel: 0, shade: 0, paper: "none" });
  let clear = 0;
  for (let i = 0; i < W * H; i += 1) if (none[i * 4 + 3] === 0) clear += 1;
  assert.ok(clear > 1000, `透明像素只有 ${clear}`);
});

test("炸开之后空出来的地方是底，不是把画面拉过去", () => {
  const tight = run("ex0", bands, { ...DEFAULT, amount: 100, gap: 20, bevel: 0, shade: 0, explode: 0 });
  const loose = run("ex70", bands, { ...DEFAULT, amount: 100, gap: 20, bevel: 0, shade: 0, explode: 70 });
  assert.ok(loose.res.covered < tight.res.covered, `炸开后盖住的该更少：${tight.res.covered} → ${loose.res.covered}`);
});

test("歪一点：每块的轮廓真的转了", () => {
  const straight = layout(W, H, { ...DEFAULT, amount: 100, tilt: 0 });
  const tilted = layout(W, H, { ...DEFAULT, amount: 100, tilt: 100 });
  const a = straight.pieces[6];
  const b = tilted.pieces[6];
  let moved = 0;
  for (let i = 0; i < a.poly.length; i += 1) if (Math.abs(a.poly[i] - b.poly[i]) > 0.5) moved += 1;
  assert.ok(moved > a.poly.length / 4, `只有 ${moved} 个坐标动了`);
  assert.ok(Math.abs(b.cos - 1) > 1e-4, "转角该不是 0");
});

test("每块的明暗不一样，但不是乱来", () => {
  const lay = layout(W, H, { ...DEFAULT, amount: 100, shade: 100 });
  const shades = lay.pieces.map((p) => p.shade);
  assert.ok(Math.max(...shades) - Math.min(...shades) > 0.05, "明暗该有差别");
  assert.ok(Math.min(...shades) > 0.7 && Math.max(...shades) < 1.3, `明暗该在 0.7–1.3 之间：${Math.min(...shades)} ~ ${Math.max(...shades)}`);
  const none = layout(W, H, { ...DEFAULT, amount: 100, shade: 0 });
  assert.ok(none.pieces.every((p) => Math.abs(p.shade - 1) < 1e-9), "强度 0 时明暗该全是 1");
});

test("倒角：块边缘那一圈比原图更亮或更暗", () => {
  const img = flat(W, H, [128, 128, 128]);
  const before = Uint8ClampedArray.from(img);
  jigsaw(img, W, H, { ...DEFAULT, amount: 100, gap: 0, bevel: 100, shade: 0 });
  let brighter = 0;
  let darker = 0;
  for (let i = 0; i < W * H; i += 1) {
    const v = img[i * 4];
    if (v > before[i * 4] + 4) brighter += 1;
    if (v < before[i * 4] - 4) darker += 1;
  }
  assert.ok(brighter > 200, `朝光那侧该更亮：${brighter}`);
  assert.ok(darker > 200, `背光那侧该更暗：${darker}`);
  // 块中心离边最远，那儿必须一点没动
  const lay = layout(W, H, { ...DEFAULT, amount: 100, gap: 0, bevel: 100, shade: 0 });
  let centerChanged = 0;
  for (const p of lay.pieces) {
    const x = Math.round(p.cx);
    const y = Math.round(p.cy);
    if (Math.abs(at(img, W, x, y) - 128) > 0) centerChanged += 1;
  }
  assert.equal(centerChanged, 0, `块中心不该被倒角碰到：${centerChanged} 块`);
  assert.ok(brighter + darker < W * H * 0.3, `倒角只该在边上那一圈：${brighter + darker}`);
});

test("透明像素不动", () => {
  const img = flat(W, H, [90, 90, 90]);
  for (let i = 0; i < W * H; i += 1) img[i * 4 + 3] = 0;
  const before = Uint8ClampedArray.from(img);
  const r = jigsaw(img, W, H, { ...DEFAULT, amount: 100 });
  assert.equal(diffPixels(img, before), 0);
  assert.equal(r.touched, 0);
});

test("小图不崩：1×1、2×2、一块的拼图", () => {
  for (const [w, h] of [[1, 1], [2, 2], [3, 7], [16, 9]]) {
    const img = flat(w, h, [70, 80, 90]);
    const r = jigsaw(img, w, h, { ...DEFAULT, amount: 100 });
    assert.ok(r.pieces >= 4);
    assert.ok(Number.isFinite(r.covered));
  }
  const one = layout(W, H, { ...DEFAULT, amount: 100, cols: MIN_COLS });
  assert.equal(one.pieces.length, one.rows * one.cols);
});

test("坏输入不崩，返回零", () => {
  assert.equal(jigsaw(null, 10, 10, { amount: 100 }).touched, 0);
  assert.equal(jigsaw(flat(10, 10), 0, 10, { amount: 100 }).touched, 0);
  assert.equal(jigsaw(new Uint8ClampedArray(10), 10, 10, { amount: 100 }).touched, 0);
});

test("两次跑出来的像素完全一样", () => {
  const opts = { ...DEFAULT, amount: 100, cols: 6, explode: 40, tilt: 40 };
  const a = bands();
  const b = bands();
  jigsaw(a, W, H, opts);
  jigsaw(b, W, H, opts);
  assert.equal(diffPixels(a, b), 0);
});

test("1200×900 两秒钟量级内跑完", () => {
  const w = 1200;
  const h = 900;
  const img = flat(w, h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const v = Math.round(255 * (0.5 + 0.5 * Math.sin(x / 50) * Math.cos(y / 60)));
      img[i] = v;
      img[i + 1] = v;
      img[i + 2] = v;
    }
  }
  const t0 = Date.now();
  jigsaw(img, w, h, { ...DEFAULT, amount: 100, cols: 8 });
  const ms = Date.now() - t0;
  assert.ok(ms < 2000, `拼图跑了 ${ms} ms`);
});

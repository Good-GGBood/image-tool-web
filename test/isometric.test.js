import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  MAX_DEPTH,
  MAX_PAD,
  MAX_SHADE,
  MAX_SHADOW,
  MAX_SQUASH,
  MIN_DEPTH,
  MIN_PAD,
  MIN_SQUASH,
  PRESETS,
  faceQuad,
  geometry,
  isIdentity,
  isometric,
  normalize,
  presetOf,
} from "../src/core/isometric.js";

const NEUTRAL = { angle: 0, squash: 100, depth: 0, shadow: 0, pad: 0 };

function image(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b, a = 255] = fn(x, y);
      const j = (y * w + x) * 4;
      d[j] = r;
      d[j + 1] = g;
      d[j + 2] = b;
      d[j + 3] = a;
    }
  }
  return d;
}

function at(d, w, x, y) {
  const j = (y * w + x) * 4;
  return [d[j], d[j + 1], d[j + 2], d[j + 3]];
}

function luma(px) {
  return px[0] * 0.299 + px[1] * 0.587 + px[2] * 0.114;
}

const FLAT = () => [230, 120, 60];

test("常量自洽：预设齐全、区间方向正确", () => {
  assert.equal(PRESETS.length, 5);
  assert.deepEqual(
    PRESETS.map((p) => p.key),
    ["none", "desk", "card", "flat", "dramatic"],
  );
  assert.ok(MIN_SQUASH < MAX_SQUASH);
  assert.ok(MIN_DEPTH < MAX_DEPTH);
  assert.ok(MIN_PAD < MAX_PAD);
  assert.equal(MIN_DEPTH, 0);
});

test("不转、不压、不加厚、不投影时就是恒等", () => {
  assert.equal(isIdentity(NEUTRAL), true);
  assert.equal(isIdentity(PRESETS[0]), true);
  assert.equal(isIdentity(DEFAULT), false);
  assert.equal(isIdentity(), false);
  // 只要动了一项就不算恒等
  assert.equal(isIdentity({ ...NEUTRAL, angle: 1 }), false);
  assert.equal(isIdentity({ ...NEUTRAL, squash: 99 }), false);
  assert.equal(isIdentity({ ...NEUTRAL, depth: 1 }), false);
  assert.equal(isIdentity({ ...NEUTRAL, shadow: 1 }), false);
  assert.equal(isIdentity({ ...NEUTRAL, pad: 1 }), false);
});

test("normalize 夹值、空值回落默认、坏输入不崩", () => {
  const n = normalize({ angle: 200, squash: 0, depth: 999, shade: -5, shadow: 300, pad: -1 });
  assert.equal(n.angle, 89);
  assert.equal(n.squash, 10);
  assert.equal(n.depth, 40);
  assert.equal(n.shade, 0);
  assert.equal(n.shadow, 100);
  assert.equal(n.pad, 0);
  assert.deepEqual(normalize({}), DEFAULT);
  assert.deepEqual(normalize(null), DEFAULT);
  assert.deepEqual(normalize(undefined), DEFAULT);
  assert.deepEqual(normalize({ angle: "abc", depth: "" }), DEFAULT);
});

test("presetOf 未知键回落默认，五个预设都能取到", () => {
  for (const p of PRESETS) assert.equal(presetOf(p.key).key, p.key);
  assert.deepEqual(presetOf("nope"), DEFAULT);
  assert.deepEqual(presetOf(), DEFAULT);
});

test("恒等参数下逐字节相同，画布尺寸也不变", () => {
  const w = 64;
  const h = 40;
  const src = image(w, h, (x, y) => [(x * 4) % 256, (y * 6) % 256, 90]);
  const r = isometric(src, w, h, NEUTRAL);
  assert.equal(r.width, w);
  assert.equal(r.height, h);
  assert.deepEqual(Array.from(r.data), Array.from(src));
});

test("转 45° 之后四个角确实在菱形位置上", () => {
  const w = 200;
  const h = 120;
  const { quad, face } = faceQuad(w, h, DEFAULT);
  assert.equal(quad.length, 4);
  // 顶面宽度 ≈ (w + h) * cos45 ≈ 226，高度 ≈ (w + h) * sin45 * 0.58 ≈ 131
  assert.ok(face.width > 200 && face.width < 240, `顶面宽 ${face.width}`);
  assert.ok(face.height > 110 && face.height < 150, `顶面高 ${face.height}`);
  // 左上角应该落在右上、右下之间 —— 转过的图形，最高点是某个中间角
  const ys = quad.map((p) => p.y);
  assert.ok(Math.min(...ys) >= 0);
  assert.ok(Math.max(...ys) <= face.y + face.height + 1);
});

test("压扁只压纵向：横向跨度不变，纵向按比例缩", () => {
  const w = 160;
  const h = 160;
  const wide = geometry(w, h, { ...NEUTRAL, angle: 0, squash: 100 });
  const squashed = geometry(w, h, { ...NEUTRAL, angle: 0, squash: 50 });
  assert.equal(wide.face.width, squashed.face.width);
  assert.ok(squashed.face.height < wide.face.height * 0.6, `${squashed.face.height} vs ${wide.face.height}`);
});

test("留白是从短边折算的：同一组参数，大小图留白同比例", () => {
  const small = geometry(100, 100, { ...NEUTRAL, pad: 10 });
  const big = geometry(1000, 1000, { ...NEUTRAL, pad: 10 });
  assert.equal(small.pad, 10);
  assert.equal(big.pad, 100);
});

test("加厚会多出一条边：画布变高，底部出现更暗的一圈", () => {
  const w = 160;
  const h = 100;
  const src = image(w, h, FLAT);
  const flat = isometric(src, w, h, { ...DEFAULT, depth: 0, shadow: 0, pad: 8 });
  const thick = isometric(src, w, h, { ...DEFAULT, depth: 14, shadow: 0, pad: 8 });
  assert.ok(thick.height > flat.height, `${thick.height} 应高于 ${flat.height}`);

  // 侧面：在顶面下方 depth 以内、被顶面遮不住的那些点应当更暗
  let darker = 0;
  let same = 0;
  for (let y = 0; y < thick.height; y++) {
    for (let x = 0; x < thick.width; x++) {
      const j = (y * thick.width + x) * 4;
      if (thick.data[j + 3] === 0) continue;
      const fj = (y * flat.width + x) * 4;
      const faceAlpha = flat.data[fj + 3];
      if (faceAlpha > 0) continue; // 顶面盖住的区域不比
      const a = luma(at(thick.data, thick.width, x, y));
      const b = luma([230, 120, 60]);
      if (a < b - 8) darker++;
      else if (Math.abs(a - b) < 3) same++;
    }
  }
  assert.ok(darker > 200, `应有一圈更暗的侧面，实得 ${darker}`);
});

test("侧面的暗度受「侧面深浅」控制，拉满也不会黑成剪影", () => {
  const w = 120;
  const h = 80;
  const src = image(w, h, FLAT);
  const sideLuma = (shade) => {
    const r = isometric(src, w, h, { ...DEFAULT, depth: 16, shadow: 0, pad: 6, shade });
    // 沿顶面下沿往下找第一条不透明、且比正面暗的行
    const face = geometry(w, h, { ...DEFAULT, depth: 16, shadow: 0, pad: 6 }).face;
    const y = Math.round(face.y + face.height * 0.5 + 16);
    let best = 255;
    for (let x = 0; x < r.width; x++) {
      const px = at(r.data, r.width, x, y);
      if (px[3] === 0) continue;
      const l = luma(px);
      if (l > 4 && l < best) best = l;
    }
    return best;
  };
  const light = sideLuma(0);
  const heavy = sideLuma(MAX_SHADE);
  assert.ok(heavy < light, `加深之后侧面应更暗：${heavy} vs ${light}`);
  // 底线：拉满也只压到约 28%，不会变成全黑
  assert.ok(heavy > luma([230, 120, 60]) * 0.2, `侧面不该黑成剪影：${heavy}`);
});

test("投影只画在不透明区域外，不会盖住顶面", () => {
  const w = 140;
  const h = 90;
  const src = image(w, h, FLAT);
  const withShadow = isometric(src, w, h, { ...DEFAULT, depth: 0, shadow: 80, pad: 10 });
  const noShadow = isometric(src, w, h, { ...DEFAULT, depth: 0, shadow: 0, pad: 10 });
  assert.equal(withShadow.width, noShadow.width);
  let shadowPx = 0;
  let brokeFace = 0;
  for (let y = 0; y < withShadow.height; y++) {
    for (let x = 0; x < withShadow.width; x++) {
      const j = (y * withShadow.width + x) * 4;
      const a = withShadow.data[j + 3];
      const ja = (y * noShadow.width + x) * 4;
      const faceA = noShadow.data[ja + 3];
      if (faceA === 0 && a > 0) shadowPx++;
      if (faceA > 0 && a !== 255) brokeFace++;
    }
  }
  assert.ok(shadowPx > 100, `应画出一片投影，实得 ${shadowPx}`);
  assert.equal(brokeFace, 0, "顶面不该被投影改掉透明度");
});

test("源图透明的地方不画：不透明像素只出现在有画的那半边", () => {
  const w = 80;
  const h = 60;
  const src = image(w, h, (x) => (x < 40 ? [200, 100, 50, 0] : [60, 140, 200, 255]));
  const r = isometric(src, w, h, { ...DEFAULT, depth: 0, shadow: 0, pad: 4 });
  let filled = 0;
  let partial = 0;
  for (let i = 3; i < r.data.length; i += 4) {
    const a = r.data[i];
    if (a > 0) filled++;
    // 双线性在边界上会插出半透明（那是抗锯齿，该有），但只能出现在边上
    if (a > 0 && a < 255) partial++;
  }
  assert.ok(filled > 0, "右半边应该画出来了");
  assert.ok(filled < r.width * r.height * 0.75, "左半边是空的，不该铺满");
  assert.ok(partial < filled * 0.06, `半透明只能在边界上，实得 ${partial}/${filled}`);
});

test("坏输入不崩：空缓冲、零尺寸、null 参数", () => {
  const src = image(20, 20, FLAT);
  assert.equal(isometric(null, 20, 20, DEFAULT).touched, false);
  assert.equal(isometric(src, 0, 0, DEFAULT).touched, false);
  assert.equal(isometric(src, 20, 20, null).touched, true);
  assert.equal(isometric(src, 20, 20, undefined).touched, true);
  const tiny = isometric(image(1, 1, FLAT), 1, 1, DEFAULT);
  assert.ok(tiny.width >= 1 && tiny.height >= 1);
});

test("同参两跑完全一致", () => {
  const a = image(100, 70, (x, y) => [x * 2, y * 3, 128]);
  const b = image(100, 70, (x, y) => [x * 2, y * 3, 128]);
  const o = { ...DEFAULT };
  const ra = isometric(a, 100, 70, o);
  const rb = isometric(b, 100, 70, o);
  assert.equal(ra.width, rb.width);
  assert.deepEqual(Array.from(ra.data), Array.from(rb.data));
});

test("换角度就换一套画面", () => {
  const src = image(100, 70, (x, y) => [(x * 2) % 256, (y * 3) % 256, 128]);
  const a = isometric(image(100, 70, (x, y) => [(x * 2) % 256, (y * 3) % 256, 128]), 100, 70, {
    ...DEFAULT,
    angle: 30,
  });
  const b = isometric(src, 100, 70, { ...DEFAULT, angle: 60 });
  assert.notEqual(a.width, b.width);
});

test("几何：画布装得下顶面 + 侧面 + 留白", () => {
  const g = geometry(300, 200, { ...DEFAULT, depth: 10, pad: 5 });
  assert.ok(g.width >= g.face.width, "画布不比顶面窄");
  assert.ok(g.height >= g.face.height + g.depth, "画布高度装得下顶面加侧面");
  assert.ok(g.face.x >= 0 && g.face.y >= 0);
});

test("低矮扁平的图也能转：不会因为长宽比例极端就截角", () => {
  const g = geometry(400, 40, DEFAULT);
  const q = faceQuad(400, 40, DEFAULT).quad;
  for (const p of q) {
    assert.ok(p.x >= -1 && p.x <= g.width + 1, `x ${p.x} 超出画布 ${g.width}`);
    assert.ok(p.y >= -1 && p.y <= g.height + 1, `y ${p.y} 超出画布 ${g.height}`);
  }
});

// 阈值从 1 秒放到 2 秒：这条用例单跑 0.45 秒，但全套并行跑满载时实测 1.8 秒 ——
// 1 秒卡的是机器当时的负载，不是代码。留 2 秒只防「慢得离谱」，不让它随机把基线打红。
test("1200×900 两秒钟量级内跑完", () => {
  const w = 1200;
  const h = 900;
  const src = image(w, h, (x, y) => [40 + (x / w) * 180, 70 + (y / h) * 150, 110]);
  const t0 = Date.now();
  const r = isometric(src, w, h, DEFAULT);
  const ms = Date.now() - t0;
  assert.equal(r.touched, true);
  assert.ok(ms < 2000, `1200×900 用了 ${ms}ms`);
});

test("五个预设都能跑，只有「不立」是恒等", () => {
  for (const p of PRESETS) {
    const src = image(120, 90, FLAT);
    const r = isometric(src, 120, 90, p);
    if (p.key === "none") {
      assert.equal(isIdentity(p), true);
      assert.equal(r.width, 120);
    } else {
      assert.equal(r.touched, true, `${p.key} 应该画点东西`);
      assert.ok(r.width > 0 && r.height > 0);
    }
  }
});

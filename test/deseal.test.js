import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MIN_TRANSMIT,
  BINS,
  normalize,
  isIdentity,
  hueSpanOf,
  satMinOf,
  sealWeight,
  detect,
  deseal,
} from "../src/core/deseal.js";

const W = 120;
const H = 80;

function image(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const v = fn(x, y);
      if (Array.isArray(v)) {
        d[i] = v[0];
        d[i + 1] = v[1];
        d[i + 2] = v[2];
        d[i + 3] = v.length > 3 ? v[3] : 255;
      } else {
        d[i] = v;
        d[i + 1] = v;
        d[i + 2] = v;
        d[i + 3] = 255;
      }
    }
  }
  return d;
}

/** 一张纸：米白 236，中间两行黑字 */
function paper(w = W, h = H, tone = 236) {
  return image(w, h, (x, y) => {
    const line = (y >= 28 && y < 34) || (y >= 48 && y < 54);
    const glyph = line && x % 19 < 11;
    return glyph ? [40, 40, 40] : [tone, tone, tone - 2];
  });
}

/** 盖一颗章：圆内乘以透过率，红通道几乎不动 */
function stamp(d, w, h, cx, cy, rad, tint = 0.52) {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy > rad * rad) continue;
      const i = (y * w + x) * 4;
      d[i] = d[i] * 0.98 + 4;
      d[i + 1] = d[i + 1] * tint;
      d[i + 2] = d[i + 2] * tint;
    }
  }
  return d;
}

const px = (d, w, x, y) => {
  const i = (y * w + x) * 4;
  return [d[i], d[i + 1], d[i + 2], d[i + 3]];
};

const redness = (d, w, x, y) => {
  const p = px(d, w, x, y);
  return p[0] - (p[1] + p[2]) / 2;
};

test("normalize 把每个参数夹进自己的范围", () => {
  const o = normalize({ amount: 200, tolerance: -40, lift: 500, keep: -9 });
  assert.deepEqual(o, { amount: 100, tolerance: 0, lift: 100, keep: 0 });
});

test("normalize 对空串与 null 回落到默认值", () => {
  const o = normalize({ amount: null, tolerance: "", lift: undefined });
  assert.equal(o.amount, DEFAULT.amount);
  assert.equal(o.tolerance, DEFAULT.tolerance);
  assert.equal(o.lift, DEFAULT.lift);
});

test("normalize 不传参等于默认值", () => {
  assert.deepEqual(normalize(), normalize(DEFAULT));
  assert.deepEqual(normalize(null), normalize(DEFAULT));
});

test("isIdentity 只在强度为 0 时为真", () => {
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity({ amount: 0.4 }), true);
  assert.equal(isIdentity({ amount: 1 }), false);
  assert.equal(isIdentity({ amount: 100 }), false);
});

test("宽容度越大，认作红章的色相范围越宽", () => {
  const a = hueSpanOf(0);
  const b = hueSpanOf(50);
  const c = hueSpanOf(100);
  assert.ok(a < b && b < c);
  assert.ok(Math.abs(a - 10) < 1e-6);
  assert.ok(Math.abs(c - 44) < 1e-6);
});

test("宽容度越大，越淡的章也认", () => {
  assert.ok(satMinOf(0) > satMinOf(60));
  assert.ok(Math.abs(satMinOf(0) - 0.34) < 1e-6);
  assert.ok(Math.abs(satMinOf(100) - 0.12) < 1e-6);
});

test("纯红认得出来，纯灰、纯蓝认不出来", () => {
  const span = hueSpanOf(45);
  const satMin = satMinOf(45);
  assert.ok(sealWeight(200, 40, 40, span, satMin) > 0.9);
  assert.equal(sealWeight(128, 128, 128, span, satMin), 0);
  assert.equal(sealWeight(40, 60, 200, span, satMin), 0);
});

test("偏橙与偏紫的印泥也认，绿色认不出", () => {
  const span = hueSpanOf(60);
  const satMin = satMinOf(60);
  assert.ok(sealWeight(200, 110, 40, span, satMin) > 0.2, "偏橙");
  assert.ok(sealWeight(190, 70, 130, span, satMin) > 0.2, "偏紫");
  assert.equal(sealWeight(60, 190, 70, span, satMin), 0, "绿色");
});

test("强度为 0 时一个像素都不动", () => {
  const d = stamp(paper(), W, H, 60, 40, 26);
  const before = d.slice(0);
  const r = deseal(d, W, H, { amount: 0 });
  assert.equal(r.touched, 0);
  assert.deepEqual(Array.from(d), Array.from(before));
});

test("detect 量出的透过率与实际相符", () => {
  const d = stamp(paper(), W, H, 60, 40, 26, 0.5);
  const info = detect(d, W, H, { amount: 100 });
  assert.ok(info.seen > 1000, `seen=${info.seen}`);
  assert.ok(info.ratio > 0.05);
  assert.ok(info.transmit > 0.4 && info.transmit < 0.65, `transmit=${info.transmit}`);
});

test("干净的白纸量不出章", () => {
  const d = paper();
  const info = detect(d, W, H, { amount: 100 });
  assert.equal(info.seen, 0);
  assert.equal(info.ratio, 0);
});

test("章的红色被抹掉，纸恢复成纸", () => {
  const clean = paper();
  const d = stamp(paper(), W, H, 60, 40, 26, 0.52);
  const before = redness(d, W, 60, 20);
  assert.ok(before > 60, `盖章后该很红，实测 ${before}`);
  deseal(d, W, H, { amount: 100 });
  const after = redness(d, W, 60, 20);
  assert.ok(after < 6, `去章后该是中性色，实测 ${after}`);
  // 章下原本是纸的地方，绿通道应该回到接近干净的纸
  assert.ok(Math.abs(d[(20 * W + 60) * 4 + 1] - clean[(20 * W + 60) * 4 + 1]) < 6);
});

test("章下的字不会被一起抹掉", () => {
  const d = stamp(paper(), W, H, 60, 40, 26, 0.52);
  // 章压在第二行字上（y=28..33），找一个字的位置
  let glyph = null;
  for (let x = 40; x < 80 && !glyph; x++) {
    const i = (30 * W + x) * 4;
    if (d[i] < 90 && d[i + 1] < 90) glyph = x;
  }
  assert.ok(glyph !== null, "章下面应该有字");
  const before = px(d, W, glyph, 30);
  deseal(d, W, H, { amount: 100 });
  const after = px(d, W, glyph, 30);
  assert.ok(after[1] < 120, `字该还是暗的，实测 ${after[1]}`);
  assert.ok(after[1] >= before[1] - 2, "字的暗部不该被压得更黑");
});

test("章外的像素一个都不动", () => {
  const d = stamp(paper(), W, H, 60, 40, 24, 0.5);
  const before = d.slice(0);
  deseal(d, W, H, { amount: 100 });
  let moved = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = x - 60;
      const dy = y - 40;
      if (dx * dx + dy * dy <= 30 * 30) continue;
      const i = (y * W + x) * 4;
      if (d[i] !== before[i] || d[i + 1] !== before[i + 1] || d[i + 2] !== before[i + 2]) moved++;
    }
  }
  assert.equal(moved, 0);
});

test("红苹果那种大面积红不会被误判成章以外的东西", () => {
  // 整幅纯红：它确实「像章」，工具会把它抹平 —— 这是已知边界，这里只验证行为一致
  const d = image(40, 40, () => [200, 40, 40]);
  const r = deseal(d, 40, 40, { amount: 100 });
  assert.ok(r.touched > 0);
  assert.ok(redness(d, 40, 20, 20) < 8);
});

test("蓝色、绿色、灰色一律不动", () => {
  const cases = [
    [40, 60, 200],
    [60, 190, 70],
    [128, 128, 128],
    [240, 240, 240],
  ];
  for (const [r, g, b] of cases) {
    const d = image(30, 30, () => [r, g, b]);
    const before = d.slice(0);
    const out = deseal(d, 30, 30, { amount: 100 });
    assert.equal(out.touched, 0, `[${r},${g},${b}] 不该被动`);
    assert.deepEqual(Array.from(d), Array.from(before));
  }
});

test("透明像素原样保留，alpha 一个都不改", () => {
  const d = stamp(paper(), W, H, 60, 40, 26, 0.5);
  for (let i = 3; i < d.length; i += 4) d[i] = i % 8 === 3 ? 0 : 255;
  const before = d.slice(0);
  deseal(d, W, H, { amount: 100 });
  for (let i = 3; i < d.length; i += 4) assert.equal(d[i], before[i]);
  for (let i = 0; i < d.length; i += 4) {
    if (before[i + 3] !== 0) continue;
    assert.equal(d[i], before[i], "透明像素不该被写");
    assert.equal(d[i + 1], before[i + 1]);
    assert.equal(d[i + 2], before[i + 2]);
  }
});

test("强度是比例：五成强度只补一半", () => {
  const full = stamp(paper(), W, H, 60, 40, 26, 0.5);
  const half = full.slice(0);
  deseal(full, W, H, { amount: 100 });
  deseal(half, W, H, { amount: 50 });
  const rFull = redness(full, W, 60, 20);
  const rHalf = redness(half, W, 60, 20);
  assert.ok(rFull < rHalf, `全量 ${rFull} 应该比半量 ${rHalf} 更中性`);
  assert.ok(rHalf < 80, "半量也该有变化");
});

test("保留强度越大，动得越少", () => {
  const a = stamp(paper(), W, H, 60, 40, 26, 0.5);
  const b = a.slice(0);
  deseal(a, W, H, { amount: 100, keep: 0 });
  deseal(b, W, H, { amount: 100, keep: 100 });
  assert.ok(redness(a, W, 60, 20) < redness(b, W, 60, 20));
});

test("补光强度越大，章下的纸越亮", () => {
  const a = stamp(paper(), W, H, 60, 40, 26, 0.5);
  const b = a.slice(0);
  deseal(a, W, H, { amount: 100, lift: 0 });
  deseal(b, W, H, { amount: 100, lift: 100 });
  const la = px(a, W, 60, 20)[1];
  const lb = px(b, W, 60, 20)[1];
  assert.ok(lb > la + 10, `lift 100 该更亮：${la} → ${lb}`);
});

test("透过率有下限，不会被极厚的章推成无穷大", () => {
  const d = image(40, 40, (x, y) => (x < 20 ? [230, 230, 230] : [210, 10, 10]));
  const info = detect(d, 40, 40, { amount: 100 });
  assert.ok(info.transmit >= MIN_TRANSMIT);
});

test("同参数跑两次结果一致", () => {
  const a = stamp(paper(), W, H, 60, 40, 26, 0.5);
  const b = a.slice(0);
  deseal(a, W, H, { amount: 80, lift: 60 });
  deseal(b, W, H, { amount: 80, lift: 60 });
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("空图、一像素图不崩", () => {
  assert.equal(deseal(new Uint8ClampedArray(0), 0, 0, { amount: 100 }).touched, 0);
  const one = new Uint8ClampedArray([200, 40, 40, 255]);
  const r = deseal(one, 1, 1, { amount: 100 });
  assert.ok(r.touched >= 0);
});

test("返回值带上透过率与覆盖比例", () => {
  const d = stamp(paper(), W, H, 60, 40, 26, 0.5);
  const r = deseal(d, W, H, { amount: 100 });
  assert.ok(typeof r.touched === "number");
  assert.ok(r.transmit > 0 && r.transmit <= 1);
  assert.ok(r.ratio > 0);
});

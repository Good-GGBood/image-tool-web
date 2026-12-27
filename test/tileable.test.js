import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MAX_BAND,
  normalize,
  isIdentity,
  bandPx,
  seamScore,
  tileable,
} from "../src/core/tileable.js";

/** 双方向渐变：左右两端差得远，上下两端也差得远，正好拿来量接缝。 */
function ramp(w, h) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      d[i] = x * 5;
      d[i + 1] = y * 8;
      d[i + 2] = 128;
      d[i + 3] = 255;
    }
  }
  return d;
}

function at(d, w, x, y) {
  const i = (y * w + x) * 4;
  return [d[i], d[i + 1], d[i + 2], d[i + 3]];
}

test("tileable: 默认参数不生效", () => {
  assert.equal(DEFAULT.strength, 0);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity(undefined), true);
  assert.equal(isIdentity({ strength: 0.4 }), true);
  assert.equal(isIdentity({ strength: 60 }), false);
  assert.equal(isIdentity({ strength: 60, band: 0 }), true);
});

test("tileable: 参数夹值、空串与 null 回落", () => {
  assert.deepEqual(normalize({ band: 100, strength: 300 }), { band: MAX_BAND, strength: 100 });
  assert.deepEqual(normalize({ band: -20, strength: -5 }), { band: 0, strength: 0 });
  assert.deepEqual(normalize({ band: "", strength: null }), { band: DEFAULT.band, strength: 0 });
  assert.deepEqual(normalize(null), { band: DEFAULT.band, strength: 0 });
  assert.deepEqual(normalize({ band: "40", strength: "25" }), { band: 40, strength: 25 });
});

test("tileable: 过渡带按短边算，最少 2 像素、最宽 45%", () => {
  assert.equal(bandPx(400, 300, { band: 18 }), 54);
  assert.equal(bandPx(400, 300, { band: 100 }), 135);
  assert.equal(bandPx(400, 300, { band: 0 }), 2);
  assert.equal(bandPx(300, 400, { band: 18 }), 54);
});

test("tileable: 接缝量得出来", () => {
  const w = 40;
  const h = 30;
  const d = ramp(w, h);
  const before = seamScore(d, w, h);
  assert.ok(before > 50, `渐变图两端应该差得远，实测 ${before}`);
  const flat = new Uint8ClampedArray(w * h * 4).fill(200);
  assert.equal(seamScore(flat, w, h), 0);
});

test("tileable: 处理后左右与上下边界严格相等", () => {
  const w = 60;
  const h = 40;
  const d = ramp(w, h);
  const res = tileable(d, w, h, { band: 20, strength: 100 });
  assert.equal(res.touched, true);
  assert.ok(res.px > 0);
  for (let y = 0; y < h; y++) {
    assert.deepEqual(at(d, w, 0, y), at(d, w, w - 1, y));
  }
  for (let x = 0; x < w; x++) {
    assert.deepEqual(at(d, w, x, 0), at(d, w, x, h - 1));
  }
  assert.ok(res.seam < 0.5, `接缝该被抹平，实测 ${res.seam}`);
});

test("tileable: 画面中间不动", () => {
  const w = 60;
  const h = 40;
  const src = ramp(w, h);
  const d = new Uint8ClampedArray(src);
  tileable(d, w, h, { band: 20, strength: 100 });
  assert.deepEqual(at(d, w, 30, 20), at(src, w, 30, 20));
  assert.deepEqual(at(d, w, 25, 12), at(src, w, 25, 12));
});

test("tileable: 强度一半只抹掉一半", () => {
  const w = 60;
  const h = 40;
  const full = ramp(w, h);
  const half = new Uint8ClampedArray(full);
  const a = tileable(full, w, h, { band: 20, strength: 100 });
  const b = tileable(half, w, h, { band: 20, strength: 50 });
  assert.ok(b.seam > a.seam, `半强度该留下更多接缝：${b.seam} vs ${a.seam}`);
  assert.ok(b.seam < seamScore(ramp(w, h), w, h), "半强度仍该比原图好");
});

test("tileable: 透明度不动、颜色通道就地写回", () => {
  const w = 20;
  const h = 20;
  const d = ramp(w, h);
  for (let i = 3; i < d.length; i += 4) d[i] = 77;
  tileable(d, w, h, { band: 30, strength: 100 });
  for (let i = 3; i < d.length; i += 4) assert.equal(d[i], 77);
});

test("tileable: 1×1、2×2、数据不足都安全返回", () => {
  const small = new Uint8ClampedArray(2 * 2 * 4).fill(9);
  const r1 = tileable(small, 2, 2, { band: 20, strength: 100 });
  assert.equal(r1.touched, false);
  const tiny = new Uint8ClampedArray(4);
  const r2 = tileable(tiny, 1, 1, { strength: 100 });
  assert.equal(r2.touched, false);
  const r3 = tileable(new Uint8ClampedArray(0), 0, 0, { strength: 100 });
  assert.equal(r3.touched, false);
});

test("tileable: 3×3 这么小的图也不崩", () => {
  const w = 3;
  const h = 3;
  const d = ramp(w, h);
  const res = tileable(d, w, h, { band: 30, strength: 100 });
  assert.equal(res.touched, true);
  assert.deepEqual(at(d, w, 0, 0), at(d, w, w - 1, 0));
});

test("tileable: 同样的参数跑两次结果一致", () => {
  const w = 30;
  const h = 24;
  const a = ramp(w, h);
  const b = ramp(w, h);
  tileable(a, w, h, { band: 25, strength: 80 });
  tileable(b, w, h, { band: 25, strength: 80 });
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("tileable: 拼成 2×2 之后跨块也接得上", () => {
  const w = 24;
  const h = 18;
  const d = ramp(w, h);
  tileable(d, w, h, { band: 25, strength: 100 });
  // 把处理过的图当贴图铺两块：右块的第一列应当等于左块的最后一列
  for (let y = 0; y < h; y++) {
    assert.deepEqual(at(d, w, w - 1, y), at(d, w, 0, y));
  }
});

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  MIN_RADIUS,
  MAX_RADIUS,
  HALO_SPAN,
  TINT_RGB,
  normalize,
  isIdentity,
  radiusOf,
  tintOf,
  lumaOf,
  highlightMask,
  halation,
} from "../src/core/halation.js";

function make(w, h, cb) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const px = cb(x, y);
      d[p] = px[0];
      d[p + 1] = px[1];
      d[p + 2] = px[2];
      d[p + 3] = px[3] === undefined ? 255 : px[3];
    }
  }
  return d;
}

const at = (d, w, x, y, c = 0) => d[(y * w + x) * 4 + c];

/** 一块 60×60 的纯白方块落在 200×200 的暗底正中 */
function whiteSpot(size = 200, spot = 60, bg = 24) {
  const from = (size - spot) >> 1;
  const to = from + spot;
  return make(size, size, (x, y) =>
    x >= from && x < to && y >= from && y < to ? [255, 255, 255] : [bg, bg, bg]
  );
}

test("normalize 夹值并回落空串", () => {
  const o = normalize({ strength: 300, threshold: -5, radius: 9999, tint: -20, halo: 300 });
  assert.equal(o.strength, 100);
  assert.equal(o.threshold, 0);
  assert.equal(o.radius, MAX_RADIUS);
  assert.equal(o.tint, 0);
  assert.equal(o.halo, 100);
});

test("normalize 对 null / undefined / 空串回落到 DEFAULT", () => {
  for (const v of [null, undefined, "", "abc"]) {
    const o = normalize({ strength: v, threshold: v, radius: v, tint: v, halo: v });
    assert.equal(o.strength, DEFAULT.strength);
    assert.equal(o.threshold, DEFAULT.threshold);
    assert.equal(o.radius, DEFAULT.radius);
    assert.equal(o.tint, DEFAULT.tint);
    assert.equal(o.halo, DEFAULT.halo);
  }
  assert.deepEqual(normalize(), normalize(DEFAULT));
});

test("默认强度为 0，否则每张导出图都会自己发光", () => {
  assert.equal(DEFAULT.strength, 0);
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity({ ...DEFAULT, strength: 1 }), false);
});

test("radiusOf 按短边折算并按 400 定标", () => {
  assert.equal(radiusOf(34, 400, 300), 26); // 300 * 34 / 400 = 25.5 → 26
  assert.equal(radiusOf(34, 800, 600), 51);
  assert.equal(radiusOf(34, 600, 800), 51);
  // 长边不影响
  assert.equal(radiusOf(34, 400, 4000), radiusOf(34, 400, 400));
  // 下限至少 1 像素，上限不超过 MAX_RADIUS 定标
  assert.equal(radiusOf(MIN_RADIUS, 10, 10), 1);
  assert.ok(radiusOf(MAX_RADIUS, 10000, 10000) === Math.round(10000 * MAX_RADIUS / 400));
});

test("tintOf 在 0 处是中性白、100 处是纯红橙", () => {
  assert.deepEqual(tintOf(0), [1, 1, 1]);
  const full = tintOf(100);
  assert.equal(full[0], 1);
  assert.ok(Math.abs(full[1] - TINT_RGB[1]) < 1e-9);
  assert.ok(Math.abs(full[2] - TINT_RGB[2]) < 1e-9);
  // 中间值单调
  const half = tintOf(50);
  assert.ok(half[1] < 1 && half[1] > TINT_RGB[1]);
  assert.ok(half[2] < 1 && half[2] > TINT_RGB[2]);
});

test("lumaOf 用 Rec.709 权重，且与通道顺序无关地取到同样的灰", () => {
  assert.ok(Math.abs(lumaOf(255, 255, 255) - 1) < 1e-9);
  assert.equal(lumaOf(0, 0, 0), 0);
  assert.ok(Math.abs(lumaOf(255, 0, 0) - 0.2126) < 1e-6);
  assert.ok(Math.abs(lumaOf(0, 255, 0) - 0.7152) < 1e-6);
  assert.ok(Math.abs(lumaOf(0, 0, 255) - 0.0722) < 1e-6);
});

test("highlightMask 只给亮过阈值的地方权重", () => {
  const d = make(3, 1, (x) => (x === 0 ? [0, 0, 0] : x === 1 ? [128, 128, 128] : [255, 255, 255]));
  const m = highlightMask(d, 3, 1, 72);
  assert.equal(m[0], 0);
  assert.equal(m[1], 0); // 128/255 ≈ 0.50 < 0.72
  assert.ok(m[2] > 0.9);
});

test("highlightMask 阈值越高覆盖越少", () => {
  const d = make(4, 1, (x) => {
    const v = [40, 120, 200, 250][x];
    return [v, v, v];
  });
  const low = highlightMask(d, 4, 1, 20);
  const high = highlightMask(d, 4, 1, 80);
  const sum = (a) => a.reduce((s, v) => s + (v > 0 ? 1 : 0), 0);
  assert.ok(sum(low) >= sum(high));
  assert.equal(sum(high), 1); // 只有 250 那格还亮过 0.8
});

test("highlightMask 不动透明像素", () => {
  const d = new Uint8ClampedArray([255, 255, 255, 0]);
  const m = highlightMask(d, 1, 1, 50);
  assert.equal(m[0], 0);
});

test("强度 0 时一个像素都不动", () => {
  const d = whiteSpot();
  const before = d.slice(0);
  const r = halation(d, 200, 200, { ...DEFAULT, strength: 0 });
  assert.equal(r.touched, 0);
  assert.deepEqual(d, before);
});

test("白色方块周围会渗出一圈光，方块本身也会更红", () => {
  const d = whiteSpot();
  // 方块右边紧邻的一列（x = 131，方块到 130）
  const before = at(d, 200, 134, 100, 0);
  halation(d, 200, 200, { strength: 80, threshold: 60, radius: 40, tint: 100, halo: 45 });
  const afterR = at(d, 200, 134, 100, 0);
  const afterG = at(d, 200, 134, 100, 1);
  const afterB = at(d, 200, 134, 100, 2);
  assert.ok(afterR > before + 8, `expectRise ${before} -> ${afterR}`);
  // 染色偏红：红涨得比蓝多
  assert.ok(afterR - before > afterB - before, `R${afterR} B${afterB}`);
  assert.ok(afterG - before < afterR - before);
});

test("离得越远光渗越淡（两层叠加仍是单调的）", () => {
  const d = whiteSpot();
  halation(d, 200, 200, { strength: 100, threshold: 55, radius: 30, tint: 80, halo: 45 });
  const near = at(d, 200, 136, 100, 0);
  const mid = at(d, 200, 152, 100, 0);
  const far = at(d, 200, 190, 100, 0);
  assert.ok(near > mid, `${near} > ${mid}`);
  assert.ok(mid >= far, `${mid} >= ${far}`);
});

test("暗部不会因为染色发紫：纯黑背景远处的通道差不超过几级", () => {
  const d = whiteSpot(200, 20, 0); // 极小的白点 + 纯黑底
  halation(d, 200, 200, { strength: 100, threshold: 70, radius: 20, tint: 100, halo: 100 });
  const far = 20; // 远处角落
  const r = at(d, 200, 5, 5, 0);
  const b = at(d, 200, 5, 5, 2);
  assert.ok(r <= far + 2, `far corner r=${r}`);
  assert.ok(r - b <= 3, `r-b=${r - b}`);
});

test("对纯黑白图效果为满：白处红涨到爆、远处黑不变", () => {
  const from = 60;
  const to = 120;
  const d = make(400, 20, (x) => (x >= from && x < to ? [255, 255, 255] : [0, 0, 0]));
  halation(d, 400, 20, { strength: 100, threshold: 50, radius: 40, tint: 100, halo: 50 });
  const white = at(d, 400, 90, 10, 0);
  const bleed = at(d, 400, to + 4, 10, 0);
  const black = at(d, 400, 380, 10, 0);
  assert.equal(white, 255);
  assert.ok(bleed > 0, `紧邻处应有渗出 bleed=${bleed}`);
  assert.equal(black, 0);
});

test("tint=0 时三通道等量加光（等于中性柔光）", () => {
  const d = whiteSpot();
  halation(d, 200, 200, { strength: 80, threshold: 60, radius: 30, tint: 0, halo: 40 });
  const r = at(d, 200, 134, 100, 0);
  const g = at(d, 200, 134, 100, 1);
  const b = at(d, 200, 134, 100, 2);
  assert.ok(Math.abs(r - g) <= 1, `r=${r} g=${g}`);
  assert.ok(Math.abs(r - b) <= 1, `r=${r} b=${b}`);
});

test("halo 越大，远处越亮、近远比越小（光摊得更开）", () => {
  const tightImg = whiteSpot();
  const wideImg = whiteSpot();
  halation(tightImg, 200, 200, { strength: 100, threshold: 60, radius: 24, tint: 60, halo: 0 });
  halation(wideImg, 200, 200, { strength: 100, threshold: 60, radius: 24, tint: 60, halo: 100 });
  const nearT = at(tightImg, 200, 133, 100, 0);
  const nearW = at(wideImg, 200, 133, 100, 0);
  const farT = at(tightImg, 200, 152, 100, 0);
  const farW = at(wideImg, 200, 152, 100, 0);
  // 宽晕把光摊出去，稍远处一定更亮
  assert.ok(farW > farT, `far ${farW} > ${farT}`);
  // 窄晕更集中：近处相对远处的比值更大
  assert.ok(nearT / Math.max(1, farT) > nearW / Math.max(1, farW), `ratio ${nearT}/${farT} vs ${nearW}/${farW}`);
  // 很远的地方两者都不动（光渗是有范围的，不是整幅蒙纱）
  assert.ok(at(tightImg, 200, 195, 100, 0) < 30, "tight 远处不该变");
});

test("HALO_SPAN 大于 1：宽晕必须真的比紧环摊得开", () => {
  assert.ok(HALO_SPAN > 2);
});

test("alpha = 0 的像素原样保留", () => {
  const d = new Uint8ClampedArray([200, 150, 120, 0]);
  halation(d, 1, 1, { strength: 100, threshold: 10, radius: 40 });
  assert.deepEqual([...d], [200, 150, 120, 0]);
});

test("两次同参数跑出完全一致的结果", () => {
  const a = whiteSpot();
  const b = whiteSpot();
  const o = { strength: 70, threshold: 62, radius: 33, tint: 55, halo: 38 };
  halation(a, 200, 200, o);
  halation(b, 200, 200, o);
  assert.deepEqual(a, b);
});

test("坏数据 / 0×0 / 1×1 不崩", () => {
  assert.equal(halation(null, 10, 10, { strength: 50 }).touched, 0);
  assert.equal(halation(new Uint8ClampedArray(0), 0, 0, { strength: 50 }).touched, 0);
  const one = new Uint8ClampedArray([255, 255, 255, 255]);
  const r = halation(one, 1, 1, { strength: 100, threshold: 10, radius: 40 });
  assert.ok(r.touched >= 0);
  assert.equal(one[0], 255);
});

test("reached 是广度指标：强度越大覆盖越广", () => {
  const a = whiteSpot();
  const b = whiteSpot();
  const low = halation(a, 200, 200, { strength: 25, threshold: 62, radius: 40, tint: 60, halo: 45 });
  const high = halation(b, 200, 200, { strength: 100, threshold: 62, radius: 40, tint: 60, halo: 45 });
  assert.ok(high.reached >= low.reached);
  assert.ok(high.touched > low.touched);
});

test("返回值里带着折算后的半径", () => {
  const d = whiteSpot();
  const r = halation(d, 200, 200, { strength: 60, radius: 40 });
  assert.equal(r.radius, radiusOf(40, 200, 200));
});

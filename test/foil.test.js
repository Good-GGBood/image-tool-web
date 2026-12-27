import test from "node:test";
import assert from "node:assert/strict";

import {
  METALS,
  DEFAULT,
  MAX_SHEEN,
  MAX_BRUSH,
  MAX_DETAIL,
  rampAt,
  normalize,
  isIdentity,
  presetOf,
  foil,
} from "../src/core/foil.js";

function image(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const p = fn(x, y, i);
      d[i * 4] = p[0];
      d[i * 4 + 1] = p[1];
      d[i * 4 + 2] = p[2];
      d[i * 4 + 3] = p.length > 3 ? p[3] : 255;
    }
  }
  return d;
}

function at(d, w, x, y) {
  const j = (y * w + x) * 4;
  return [d[j], d[j + 1], d[j + 2], d[j + 3]];
}

function luma(p) {
  return p[0] * 0.299 + p[1] * 0.587 + p[2] * 0.114;
}

function saturation(p) {
  const mx = Math.max(p[0], p[1], p[2]);
  const mn = Math.min(p[0], p[1], p[2]);
  return mx === 0 ? 0 : (mx - mn) / mx;
}

function deviation(d) {
  const n = d.length / 4;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
  const mean = sum / n;
  let acc = 0;
  for (let i = 0; i < d.length; i += 4) {
    const v = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114 - mean;
    acc += v * v;
  }
  return Math.sqrt(acc / n);
}

const W = 64;
const H = 48;
const flat = (v) => image(W, H, () => [v, v, v]);
const ramp = () =>
  image(W, H, (x) => {
    const v = Math.round((x / (W - 1)) * 255);
    return [v, v, v];
  });
const GOLD = METALS[0];

test("五种箔色，每档五个停靠点、三个分量", () => {
  assert.equal(METALS.length, 5);
  assert.deepEqual(
    METALS.map((m) => m.key),
    ["gold", "silver", "copper", "rose", "black"],
  );
  for (const m of METALS) {
    assert.equal(typeof m.label, "string");
    assert.equal(m.stops.length, 5);
    for (const s of m.stops) assert.equal(s.length, 3);
  }
});

test("常量自洽：默认值落在合法区间内", () => {
  assert.equal(DEFAULT.amount, 0);
  assert.equal(DEFAULT.metal, "gold");
  assert.ok(DEFAULT.sheen <= MAX_SHEEN);
  assert.ok(DEFAULT.brush <= MAX_BRUSH);
  assert.ok(DEFAULT.detail <= MAX_DETAIL);
  assert.ok(DEFAULT.angle >= 0 && DEFAULT.angle <= 359);
});

test("默认参数等于没做，不传参也一样", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity(), true);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity({ amount: 0.4 }), true);
  assert.equal(isIdentity({ amount: 1 }), false);
  assert.equal(isIdentity({ amount: 100 }), false);
});

test("normalize 夹值、未知箔色回落黄金、种子取绝对值", () => {
  const o = normalize({ amount: 500, sheen: -5, brush: 900, detail: -1, angle: 480, metal: "nope", seed: -7 });
  assert.equal(o.amount, 100);
  assert.equal(o.sheen, 0);
  assert.equal(o.brush, 100);
  assert.equal(o.detail, 0);
  assert.equal(o.angle, 359);
  assert.equal(o.metal, "gold");
  assert.equal(o.seed, 7);
  assert.deepEqual(normalize(null), DEFAULT);
  assert.equal(normalize({ seed: 999999 }).seed, 99999);
});

test("presetOf 认得的箔色保留强度、不认得的回默认", () => {
  const p = presetOf("copper");
  assert.equal(p.metal, "copper");
  assert.equal(p.amount, DEFAULT.amount);
  const q = presetOf("nope");
  assert.equal(q.metal, "gold");
});

test("色阶单调，两头就是首尾停靠点", () => {
  for (const m of METALS) {
    let last = -1;
    for (let t = 0; t <= 1.0001; t += 0.01) {
      const v = luma(rampAt(m.stops, t));
      assert.ok(v >= last - 0.01, `${m.key} 在 t=${t.toFixed(2)} 掉头了`);
      last = v;
    }
    assert.deepEqual(
      rampAt(m.stops, 0).map(Math.round),
      m.stops[0],
    );
    assert.deepEqual(
      rampAt(m.stops, 1).map(Math.round),
      m.stops[m.stops.length - 1],
    );
  }
});

test("色阶越界夹取，不会跑出停靠点之外", () => {
  assert.deepEqual(
    rampAt(GOLD.stops, -5).map(Math.round),
    GOLD.stops[0],
  );
  assert.deepEqual(
    rampAt(GOLD.stops, 9).map(Math.round),
    GOLD.stops[4],
  );
});

test("色阶是光滑的：stops 交界处左右两边接得上", () => {
  const u = 0.25;
  const left = rampAt(GOLD.stops, u - 1e-6);
  const right = rampAt(GOLD.stops, u + 1e-6);
  for (let c = 0; c < 3; c++) assert.ok(Math.abs(left[c] - right[c]) < 0.05);
  const exact = rampAt(GOLD.stops, u);
  for (let c = 0; c < 3; c++) assert.ok(Math.abs(exact[c] - GOLD.stops[1][c]) < 0.05);
});

test("黑压成青铜色、白冲到镜面高光", () => {
  const black = flat(0);
  foil(black, W, H, { amount: 100, sheen: 0, brush: 0, detail: 0 });
  assert.deepEqual(
    at(black, W, 8, 8).slice(0, 3),
    GOLD.stops[0],
  );
  const white = flat(255);
  foil(white, W, H, { amount: 100, sheen: 0, brush: 0, detail: 0 });
  assert.deepEqual(
    at(white, W, 8, 8).slice(0, 3),
    GOLD.stops[4],
  );
});

test("中间调落到中间那道金色上，灰照片会变成有色的金属", () => {
  const mid = flat(128);
  foil(mid, W, H, { amount: 100, sheen: 0, brush: 0, detail: 0 });
  const p = at(mid, W, 8, 8);
  assert.ok(saturation(p) > 0.5, `饱和度过低：${saturation(p).toFixed(3)}`);
  assert.ok(Math.abs(luma(p) - luma(GOLD.stops[2])) < 12);
});

test("强度 0 逐字节不动", () => {
  const src = ramp();
  const out = src.slice();
  const r = foil(out, W, H, DEFAULT);
  assert.equal(r.touched, 0);
  assert.deepEqual(Array.from(out), Array.from(src));
});

test("反光带是一条中间的亮带，换角度就换方向", () => {
  const a = flat(96);
  foil(a, W, H, { amount: 100, sheen: 100, brush: 0, detail: 0, angle: 0 });
  const row = [0, 16, 32, 48, 63].map((x) => luma(at(a, W, x, H / 2)));
  assert.ok(row[2] > row[0] + 20, `中间没亮起来：${row.map(Math.round)}`);
  assert.ok(row[2] > row[4] + 20);

  const b = flat(96);
  foil(b, W, H, { amount: 100, sheen: 100, brush: 0, detail: 0, angle: 90 });
  const col = [0, 12, 24, 36, 47].map((y) => luma(at(b, W, W / 2, y)));
  assert.ok(col[2] > col[0] + 20, `竖着也没亮起来：${col.map(Math.round)}`);
});

test("反光量关掉之后整幅是平的", () => {
  const a = flat(96);
  foil(a, W, H, { amount: 100, sheen: 0, brush: 0, detail: 0 });
  assert.equal(luma(at(a, W, 3, 3)).toFixed(2), luma(at(a, W, 60, 44)).toFixed(2));
});

test("拉丝是一维的：横穿条纹变化大、顺着条纹几乎不变", () => {
  const across0 = flat(110);
  foil(across0, W, H, { amount: 100, sheen: 0, brush: 100, detail: 0, angle: 0 });
  let along = 0;
  let across = 0;
  for (let x = 0; x < W - 1; x++) along += Math.abs(luma(at(across0, W, x, 20)) - luma(at(across0, W, x + 1, 20)));
  for (let y = 0; y < H - 1; y++) across += Math.abs(luma(at(across0, W, 32, y)) - luma(at(across0, W, 32, y + 1)));
  assert.ok(across > along * 1.4, `拉丝没被拉长：along ${along.toFixed(1)} / across ${across.toFixed(1)}`);

  const vertical = flat(110);
  foil(vertical, W, H, { amount: 100, sheen: 0, brush: 100, detail: 0, angle: 90 });
  let along90 = 0;
  let across90 = 0;
  for (let y = 0; y < H - 1; y++) along90 += Math.abs(luma(at(vertical, W, 32, y)) - luma(at(vertical, W, 32, y + 1)));
  for (let x = 0; x < W - 1; x++) across90 += Math.abs(luma(at(vertical, W, x, 20)) - luma(at(vertical, W, x + 1, 20)));
  assert.ok(across90 > along90 * 1.4, `转 90° 之后没跟着转：${along90.toFixed(1)} / ${across90.toFixed(1)}`);
});

test("五种箔色出来的颜色互不相同", () => {
  const seen = new Map();
  for (const m of METALS) {
    const src = ramp();
    foil(src, W, H, { amount: 100, metal: m.key, sheen: 0, brush: 0, detail: 0 });
    const key = at(src, W, 32, 8).slice(0, 3).join(",");
    assert.ok(!seen.has(key), `${m.key} 与 ${seen.get(key)} 撞色`);
    seen.set(key, m.key);
  }
});

test("细节把原图的局部起伏加回来，平的地方还是纯金属", () => {
  const tex = image(W, H, (x, y) => {
    const v = 128 + Math.round(Math.sin(x * 0.7) * 40 + Math.cos(y * 0.5) * 30);
    return [v, v, v];
  });
  const low = tex.slice();
  const high = tex.slice();
  foil(low, W, H, { amount: 100, sheen: 0, brush: 0, detail: 0 });
  foil(high, W, H, { amount: 100, sheen: 0, brush: 0, detail: 100 });
  assert.ok(deviation(high) > deviation(low) + 5, `${deviation(low).toFixed(2)} vs ${deviation(high).toFixed(2)}`);

  const even = flat(128);
  foil(even, W, H, { amount: 100, sheen: 0, brush: 0, detail: 100 });
  assert.ok(deviation(even) < 0.001, `平图不该被凭空造出细节：${deviation(even)}`);
});

test("强度是混合，不是替换", () => {
  const steps = [0, 25, 50, 75, 100].map((amount) => {
    const src = flat(128);
    foil(src, W, H, { amount, sheen: 0, brush: 0, detail: 0 });
    return luma(at(src, W, 8, 8));
  });
  for (let i = 1; i < steps.length; i++) assert.ok(steps[i] >= steps[i - 1] - 0.01);
  assert.ok(Math.abs(steps[0] - 128) < 0.6);
  assert.ok(Math.abs(steps[4] - luma(GOLD.stops[2])) < 12);
});

test("不动 alpha，也不碰全透明像素", () => {
  const src = image(W, H, (x, y) => [200, 120, 40, (x + y) % 7 === 0 ? 0 : 255]);
  const before = Array.from(src);
  foil(src, W, H, { amount: 100 });
  for (let i = 0; i < src.length; i += 4) {
    assert.equal(src[i + 3], before[i + 3]);
    if (before[i + 3] === 0) {
      assert.equal(src[i], before[i]);
      assert.equal(src[i + 1], before[i + 1]);
      assert.equal(src[i + 2], before[i + 2]);
    }
  }
});

test("坏输入不崩，返回统计", () => {
  assert.deepEqual(foil(null, 0, 0, null), { touched: 0, metal: "gold", sheen: DEFAULT.sheen });
  assert.deepEqual(foil(new Uint8ClampedArray(8), 4, 4, {}), { touched: 0, metal: "gold", sheen: DEFAULT.sheen });
  const ok = flat(90);
  const r = foil(ok, W, H, { amount: 100, metal: "silver", sheen: 33 });
  assert.equal(r.touched, W * H);
  assert.equal(r.metal, "silver");
  assert.equal(r.sheen, 33);
});

test("同参数两次一致，换种子拉丝不同", () => {
  const a = ramp();
  const b = ramp();
  foil(a, W, H, { amount: 100, seed: 42 });
  foil(b, W, H, { amount: 100, seed: 42 });
  assert.deepEqual(Array.from(a), Array.from(b));

  const c = ramp();
  foil(c, W, H, { amount: 100, seed: 43 });
  assert.notDeepEqual(Array.from(a), Array.from(c));
});

test("输出永远落在 0..255 之内", () => {
  const src = image(W, H, (x, y) => [x * 4, 255 - y * 3, (x * y) % 256]);
  foil(src, W, H, { amount: 100, sheen: 100, brush: 100, detail: 100 });
  for (const v of src) {
    assert.ok(v >= 0 && v <= 255);
  }
});

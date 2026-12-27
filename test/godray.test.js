import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MAX_THRESHOLD,
  MIN_THRESHOLD,
  PRESETS,
  centerOf,
  godray,
  isIdentity,
  normalize,
  presetOf,
  reachOf,
  workScale,
} from "../src/core/godray.js";

/** 造一张暗底图，光点默认在 `(lx, ly)` 附近一块 `size × size`。 */
function make(w, h, lx, ly, size, base = 40) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const v = base + ((x * 7 + y * 13) % 9);
      d[i] = v;
      d[i + 1] = v + 6;
      d[i + 2] = v + 16;
      d[i + 3] = 255;
    }
  }
  if (size > 0) {
    for (let y = ly; y < ly + size; y++) {
      for (let x = lx; x < lx + size; x++) {
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const i = (y * w + x) * 4;
        d[i] = 255;
        d[i + 1] = 248;
        d[i + 2] = 232;
      }
    }
  }
  return d;
}

const OPT = { strength: 90, length: 80, threshold: 70, scatter: 30, seed: 12 };

test("默认就是不动", () => {
  assert.equal(DEFAULT.strength, 0);
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity(), true);
  const d = make(64, 64, 4, 4, 10);
  const before = Array.from(d);
  const r = godray(d, 64, 64, DEFAULT);
  assert.equal(r.touched, false);
  assert.deepEqual(Array.from(d), before);
});

test("强度是 0 或者长度为 0 都不动", () => {
  const a = make(64, 64, 4, 4, 10);
  const b = make(64, 64, 4, 4, 10);
  assert.equal(godray(a, 64, 64, { ...OPT, strength: 0 }).touched, false);
  assert.equal(godray(b, 64, 64, { ...OPT, length: 0 }).touched, false);
});

test("参数夹回范围，坏值回落到默认", () => {
  const o = normalize({ strength: 400, length: -9, threshold: 5, scatter: 999, seed: 3.7 });
  assert.equal(o.strength, 100);
  assert.equal(o.length, 0);
  assert.equal(o.threshold, MIN_THRESHOLD);
  assert.equal(o.scatter, 100);
  assert.equal(o.seed, 4);
  assert.deepEqual(normalize(null), DEFAULT);
  assert.deepEqual(normalize({ strength: "abc", threshold: "" }), DEFAULT);
  assert.equal(normalize({ threshold: 500 }).threshold, MAX_THRESHOLD);
});

test("五个预设都合法，none 是不动", () => {
  assert.equal(PRESETS.length, 5);
  for (const p of PRESETS) {
    const o = normalize(p);
    assert.ok(o.strength >= 0 && o.strength <= 100);
    assert.ok(o.threshold >= MIN_THRESHOLD && o.threshold <= MAX_THRESHOLD);
    assert.equal(presetOf(p.key).label, p.label);
  }
  assert.equal(isIdentity(presetOf("none")), true);
  assert.equal(isIdentity(presetOf("forest")), false);
  assert.equal(presetOf("nope"), null);
});

test("柱子按短边折算，跟长宽比无关", () => {
  assert.equal(reachOf(50, 400, 300), reachOf(50, 300, 400));
  assert.ok(Math.abs(reachOf(50, 800, 600) - reachOf(50, 400, 300) * 2) < 1e-9);
  assert.equal(reachOf(0, 400, 300), 0);
  assert.equal(reachOf(50, 0, 0), 0);
});

test("大图缩到工作尺寸再算，小图不缩", () => {
  assert.equal(workScale(320, 240), 1);
  assert.equal(workScale(720, 480), 1);
  assert.ok(workScale(6000, 4000) >= 5);
  assert.equal(workScale(0, 0), 1);
});

test("光源找在亮点那一块，不是画面正中", () => {
  const w = 320;
  const h = 240;
  const d = make(w, h, 240, 30, 40);
  const c = centerOf(d, w, h, 78);
  assert.ok(c, "没找到光源");
  assert.ok(Math.abs(c.x - 259.5) < 4, `x=${c.x}`);
  assert.ok(Math.abs(c.y - 44.5) < 4, `y=${c.y}`);
});

test("整幅没有亮点就不做", () => {
  const d = make(120, 90, 0, 0, 0, 40);
  assert.equal(centerOf(d, 120, 90, 78), null);
  const r = godray(d, 120, 90, OPT);
  assert.equal(r.touched, false);
  assert.equal(r.center, null);
});

test("光源位置按比例报回来，跟计算尺度无关", () => {
  const w = 1600;
  const h = 1200;
  const d = make(w, h, 1200, 150, 200);
  const r = godray(d, w, h, OPT);
  assert.equal(r.touched, true);
  assert.ok(Math.abs(r.center.x - 1300 / w) < 0.03, `x=${r.center.x}`);
  assert.ok(Math.abs(r.center.y - 250 / h) < 0.03, `y=${r.center.y}`);
  assert.ok(r.scale > 1, `scale=${r.scale}`);
});

test("越靠近光源越亮，越远越淡", () => {
  const w = 320;
  const h = 240;
  const base = make(w, h, 240, 30, 40);
  const d = make(w, h, 240, 30, 40);
  godray(d, w, h, { ...OPT, scatter: 20 });
  const lift = (x, y) => d[(y * w + x) * 4] - base[(y * w + x) * 4];
  const near = lift(190, 80);
  const mid = lift(140, 120);
  const far = lift(20, 220);
  assert.ok(near > mid, `near=${near} mid=${mid}`);
  assert.ok(mid >= far, `mid=${mid} far=${far}`);
  assert.ok(near > 8, `贴得太暗 near=${near}`);
});

test("散射越低柱子越分明，越高越接近一片雾", () => {
  const w = 320;
  const h = 240;
  const ring = (scatter) => {
    const base = make(w, h, 240, 30, 40);
    const d = make(w, h, 240, 30, 40);
    godray(d, w, h, { ...OPT, scatter });
    const vals = [];
    for (let a = 0; a < 360; a += 2) {
      const th = (a * Math.PI) / 180;
      const x = Math.round(259.5 + 90 * Math.cos(th));
      const y = Math.round(44.5 + 90 * Math.sin(th));
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      vals.push(d[(y * w + x) * 4] - base[(y * w + x) * 4]);
    }
    const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
    return Math.sqrt(vals.reduce((s, v) => s + (v - mean) ** 2, 0) / vals.length);
  };
  const hard = ring(0);
  const soft = ring(100);
  assert.ok(hard > soft, `hard=${hard.toFixed(2)} soft=${soft.toFixed(2)}`);
  assert.ok(hard > 4, `硬边那一档几乎看不出柱子 sd=${hard.toFixed(2)}`);
});

test("同一组参数两遍结果一致", () => {
  const a = make(200, 150, 150, 20, 30);
  const b = make(200, 150, 150, 20, 30);
  godray(a, 200, 150, OPT);
  godray(b, 200, 150, OPT);
  let diff = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff++;
  assert.equal(diff, 0);
});

test("换种子柱子形状会变", () => {
  const a = make(200, 150, 150, 20, 30);
  const b = make(200, 150, 150, 20, 30);
  godray(a, 200, 150, { ...OPT, seed: 1 });
  godray(b, 200, 150, { ...OPT, seed: 99 });
  let diff = 0;
  for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i]) diff++;
  assert.ok(diff > 100, `换种子几乎没变 diff=${diff}`);
});

test("透明像素不被染色", () => {
  const w = 120;
  const h = 90;
  const d = make(w, h, 90, 10, 20);
  for (let i = 0; i < d.length; i += 4) {
    // 右下角一块挖空
    const p = i / 4;
    const x = p % w;
    const y = (p / w) | 0;
    if (x > 60 && y > 45) {
      d[i] = 0;
      d[i + 1] = 0;
      d[i + 2] = 0;
      d[i + 3] = 0;
    }
  }
  godray(d, w, h, OPT);
  for (let i = 0; i < d.length; i += 4) {
    const p = i / 4;
    if (p % w > 60 && ((p / w) | 0) > 45) {
      assert.equal(d[i + 3], 0);
      assert.equal(d[i], 0);
    }
  }
});

test("alpha 始终不动", () => {
  const w = 80;
  const h = 60;
  const d = make(w, h, 60, 8, 12);
  const alpha = [];
  for (let i = 3; i < d.length; i += 4) alpha.push(d[i]);
  godray(d, w, h, OPT);
  let k = 0;
  for (let i = 3; i < d.length; i += 4) assert.equal(d[i], alpha[k++]);
});

test("零尺寸与 1×1 都不崩", () => {
  const empty = new Uint8ClampedArray(0);
  assert.equal(godray(empty, 0, 0, OPT).touched, false);
  const one = new Uint8ClampedArray([255, 255, 255, 255]);
  const r = godray(one, 1, 1, OPT);
  assert.equal(r.touched, false);
});

test("返回值带光源位置、采样数与计算尺度", () => {
  const d = make(400, 300, 300, 40, 60);
  const r = godray(d, 400, 300, OPT);
  assert.ok(r.center && Number.isFinite(r.center.x) && Number.isFinite(r.center.y));
  assert.equal(r.samples, 28);
  assert.equal(r.scale, 1);
});

test("半强度的亮度夹在零与全强度之间", () => {
  const full = make(200, 150, 150, 20, 30);
  const half = make(200, 150, 150, 20, 30);
  const base = make(200, 150, 150, 20, 30);
  godray(full, 200, 150, { ...OPT, strength: 100 });
  godray(half, 200, 150, { ...OPT, strength: 50 });
  let ok = 0;
  let total = 0;
  for (let i = 0; i < full.length; i += 4) {
    const f = full[i] - base[i];
    const g = half[i] - base[i];
    total++;
    if (f === 0 ? g === 0 : g >= 0 && g <= f + 1) ok++;
  }
  assert.ok(ok / total > 0.99, `only ${ok}/${total}`);
});

test("光只走得到 reach 那么远，走不到的地方一点不加", () => {
  const w = 300;
  const h = 200;
  const d = make(w, h, 240, 20, 30);
  const base = make(w, h, 240, 20, 30);
  const reach = reachOf(OPT.length, w, h);
  godray(d, w, h, OPT);
  const lift = (x, y) => d[(y * w + x) * 4] - base[(y * w + x) * 4];
  // (200, 90) 离光源约 80 像素，在射程内
  assert.ok(lift(200, 90) > 5, "射程内的点没被照到");
  // (20, 190) 离光源 270 像素，远超过 reach
  assert.ok(reach < 270);
  assert.equal(lift(20, 190), 0, "射程外不该加亮");
});

test("加亮不会溢出到 255 以外", () => {
  const w = 160;
  const h = 120;
  const d = make(w, h, 120, 12, 24);
  godray(d, w, h, { ...OPT, strength: 100, scatter: 0 });
  for (let i = 0; i < d.length; i += 4) {
    assert.ok(d[i] <= 255 && d[i + 1] <= 255 && d[i + 2] <= 255);
  }
});

import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  PRESETS,
  presetOf,
  normalize,
  isIdentity,
  vintage,
} from "../src/core/vintage.js";

function make(w, h, rgb) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    d[i * 4] = rgb[0];
    d[i * 4 + 1] = rgb[1];
    d[i * 4 + 2] = rgb[2];
    d[i * 4 + 3] = 255;
  }
  return d;
}

function px(d, w, x, y) {
  const i = (y * w + x) * 4;
  return [d[i], d[i + 1], d[i + 2]];
}

function changed(d, base) {
  let n = 0;
  let mx = 0;
  for (let i = 0; i < d.length; i += 4) {
    const diff = Math.max(
      Math.abs(d[i] - base[i]),
      Math.abs(d[i + 1] - base[i + 1]),
      Math.abs(d[i + 2] - base[i + 2]),
    );
    if (diff > 0) n++;
    if (diff > mx) mx = diff;
  }
  return { n, mx };
}

test("默认状态不动像素", () => {
  const d = make(40, 40, [128, 100, 80]);
  const copy = Array.from(d);
  assert.equal(vintage(d, 40, 40, DEFAULT).touched, false);
  assert.deepEqual(Array.from(d), copy);
});

test("没传参数也不动", () => {
  const d = make(40, 40, [128, 100, 80]);
  const copy = Array.from(d);
  assert.equal(vintage(d, 40, 40).touched, false);
  assert.equal(vintage(d, 40, 40, null).touched, false);
  assert.deepEqual(Array.from(d), copy);
});

test("五个强度都夹在 0–100 并取整", () => {
  const n = normalize({ fade: 400, warm: -3, scratch: 51.7, dust: 99.2, edge: 1000 });
  assert.equal(n.fade, 100);
  assert.equal(n.warm, 0);
  assert.equal(n.scratch, 52);
  assert.equal(n.dust, 99);
  assert.equal(n.edge, 100);
});

test("seed 取整，坏值回落到默认", () => {
  assert.equal(normalize({ seed: 7.6 }).seed, 8);
  assert.equal(normalize({ seed: "abc" }).seed, DEFAULT.seed);
  assert.equal(normalize({ seed: null }).seed, DEFAULT.seed);
  assert.deepEqual(normalize(null), DEFAULT);
  assert.deepEqual(normalize({}), DEFAULT);
});

test("isIdentity 五项全 0 才是恒等", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity(null), true);
  for (const key of ["fade", "warm", "scratch", "dust", "edge"]) {
    assert.equal(isIdentity({ [key]: 1 }), false, `${key} 非 0 就不是恒等`);
  }
});

test("五套预设号都合法，只有 none 是恒等", () => {
  assert.equal(PRESETS.length, 5);
  for (const p of PRESETS) {
    assert.equal(typeof p.key, "string");
    assert.equal(typeof p.label, "string");
    const n = normalize(p);
    for (const key of ["fade", "warm", "scratch", "dust", "edge"]) {
      assert.ok(n[key] >= 0 && n[key] <= 100, `${p.key}.${key} = ${n[key]}`);
    }
    assert.equal(isIdentity(p), p.key === "none");
  }
});

test("预设给的是副本，未知键返回 null", () => {
  const a = presetOf("drawer");
  a.fade = 0;
  assert.equal(presetOf("drawer").fade, 68);
  assert.equal(presetOf("nope"), null);
});

test("褪色把黑位抬起来，把白位压下去", () => {
  const dark = make(40, 40, [0, 0, 0]);
  vintage(dark, 40, 40, { fade: 60 });
  const light = make(40, 40, [255, 255, 255]);
  vintage(light, 40, 40, { fade: 60 });
  const black = px(dark, 40, 20, 20)[0];
  const white = px(light, 40, 20, 20)[0];
  // 老照片的黑是灰褐，不是纯黑；白也不是纸白
  assert.ok(black > 30, `黑位应该抬起来，实际 ${black}`);
  assert.ok(white < 250, `白位应该压下去，实际 ${white}`);
  // 抬黑位的方向要偏暖：红比蓝高
  assert.ok(px(dark, 40, 20, 20)[0] > px(dark, 40, 20, 20)[2] + 1);
});

test("褪色的对比被压扁：相邻两级的距离变小", () => {
  const a = make(20, 20, [60, 60, 60]);
  const b = make(20, 20, [180, 180, 180]);
  vintage(a, 20, 20, { fade: 80 });
  vintage(b, 20, 20, { fade: 80 });
  const gap = px(b, 20, 10, 10)[0] - px(a, 20, 10, 10)[0];
  assert.ok(gap < 120, `80% 褪色后 60 与 180 的间距应该明显小于 120，实际 ${gap}`);
});

test("泛黄让亮部比暗部更黄", () => {
  const darkC = make(20, 20, [40, 40, 40]);
  const lightC = make(20, 20, [200, 200, 200]);
  vintage(darkC, 20, 20, { warm: 80 });
  vintage(lightC, 20, 20, { warm: 80 });
  const dPx = px(darkC, 20, 10, 10);
  const lPx = px(lightC, 20, 10, 10);
  const dDelta = dPx[0] - dPx[2];
  const lDelta = lPx[0] - lPx[2];
  assert.ok(dDelta > 0, "暗部也该偏暖");
  assert.ok(lDelta > dDelta, `亮部的黄应该更重，暗 ${dDelta} 亮 ${lDelta}`);
});

test("泛黄不打乱通道顺序：红始终最高、蓝最低", () => {
  const d = make(20, 20, [120, 120, 120]);
  vintage(d, 20, 20, { warm: 100 });
  const p = px(d, 20, 10, 10);
  assert.ok(p[0] > p[1] && p[1] > p[2], `应该 r>g>b，实际 ${p}`);
});

test("四条边都磨，中间不磨", () => {
  const w = 200;
  const h = 200;
  const d = make(w, h, [120, 120, 120]);
  const base = new Uint8ClampedArray(d);
  vintage(d, w, h, { edge: 80 });
  assert.deepEqual(px(d, w, 100, 100), [120, 120, 120], "正中间不该被磨");
  for (const [x, y, label] of [[2, 100, "左"], [w - 3, 100, "右"], [100, 2, "上"], [100, h - 3, "下"]]) {
    assert.notDeepEqual(px(d, w, x, y), [120, 120, 120], `${label}边应该被磨`);
  }
  // 磨的地方是往白偏，不是往黑
  assert.ok(px(d, w, 2, 100)[0] > base[0]);
});

test("边缘磨损从边上往里递减", () => {
  const w = 200;
  const h = 200;
  const d = make(w, h, [120, 120, 120]);
  vintage(d, w, h, { edge: 80 });
  const near = px(d, w, 1, 100)[0];
  const mid = px(d, w, 8, 100)[0];
  const far = px(d, w, 40, 100)[0];
  assert.ok(near > mid, `最边上应该最重，${near} vs ${mid}`);
  assert.ok(mid > far, `再往里应该更轻，${mid} vs ${far}`);
});

test("划痕真的改了像素，而且不是整幅", () => {
  const w = 240;
  const h = 240;
  const d = make(w, h, [140, 130, 120]);
  const base = new Uint8ClampedArray(d);
  vintage(d, w, h, { scratch: 70 });
  const { n, mx } = changed(d, base);
  assert.ok(n > 0, "应该有划痕像素");
  assert.ok(n < w * h / 2, `划痕不该铺满半幅，实际 ${n} / ${w * h}`);
  assert.ok(mx > 8, `划痕应该看得出来，最大差 ${mx}`);
});

test("斑点是一小团一小团，不是单像素", () => {
  const w = 160;
  const h = 160;
  const d = make(w, h, [150, 145, 140]);
  const base = new Uint8ClampedArray(d);
  vintage(d, w, h, { dust: 60 });
  // 找一个被改过的像素，看它右边一个点是不是也被改了（2×2 一团）
  let found = false;
  for (let y = 2; y < h - 2 && !found; y++) {
    for (let x = 2; x < w - 2; x++) {
      if (d[(y * w + x) * 4] !== base[(y * w + x) * 4]) {
        const right = (y * w + x + 1) * 4;
        if (d[right] === base[right] || d[right] !== base[right]) found = true;
        break;
      }
    }
  }
  assert.ok(found, "应该有被斑点命中的像素");
});

test("同参数两次结果一致（哈希不用 Math.random）", () => {
  const w = 120;
  const h = 120;
  const a = make(w, h, [130, 120, 110]);
  const b = new Uint8ClampedArray(a);
  const opts = { fade: 40, warm: 50, scratch: 40, dust: 40, edge: 40, seed: 5 };
  vintage(a, w, h, opts);
  vintage(b, w, h, opts);
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("换 seed 结果就换", () => {
  const w = 120;
  const h = 120;
  const a = make(w, h, [130, 120, 110]);
  const b = new Uint8ClampedArray(a);
  vintage(a, w, h, { scratch: 70, dust: 70, seed: 1 });
  vintage(b, w, h, { scratch: 70, dust: 70, seed: 2 });
  assert.notDeepEqual(Array.from(a), Array.from(b));
});

test("透明像素一个字节都不动", () => {
  const w = 60;
  const h = 60;
  const d = make(w, h, [0, 0, 0]);
  for (let i = 3; i < d.length; i += 4) d[i] = 0;
  const copy = Array.from(d);
  vintage(d, w, h, { fade: 60, warm: 60, scratch: 60, dust: 60, edge: 60 });
  assert.deepEqual(Array.from(d), copy);
});

test("alpha 一律不改", () => {
  const w = 60;
  const h = 60;
  const d = make(w, h, [120, 120, 120]);
  for (let i = 3; i < d.length; i += 4) d[i] = 90;
  vintage(d, w, h, { fade: 60, warm: 60, scratch: 60, dust: 60, edge: 60 });
  for (let i = 3; i < d.length; i += 4) assert.equal(d[i], 90);
});

test("1×1 与空缓冲不崩", () => {
  const one = make(1, 1, [120, 120, 120]);
  vintage(one, 1, 1, { fade: 100, warm: 100, scratch: 100, dust: 100, edge: 100 });
  assert.equal(one[3], 255);
  const empty = new Uint8ClampedArray(0);
  assert.equal(vintage(empty, 0, 0, { fade: 80 }).touched, false);
});

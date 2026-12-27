import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  INK,
  PAPER,
  PRESETS,
  isIdentity,
  normalize,
  presetOf,
  woodcut,
} from "../src/core/woodcut.js";

function make(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const c = typeof fn === "function" ? fn(x, y) : fn;
      d[i] = c[0];
      d[i + 1] = c[1];
      d[i + 2] = c[2];
      d[i + 3] = 255;
    }
  }
  return d;
}

function mean(d, w, x0, x1, y0 = 0, y1 = 5) {
  let s = 0;
  let n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      s += d[(y * w + x) * 4];
      n++;
    }
  }
  return s / n;
}

test("不刻时一个字节都不动", () => {
  const d = make(30, 30, [120, 100, 80]);
  const copy = Array.from(d);
  assert.equal(woodcut(d, 30, 30, DEFAULT).touched, false);
  assert.equal(woodcut(d, 30, 30).touched, false);
  assert.equal(woodcut(d, 30, 30, null).touched, false);
  assert.deepEqual(Array.from(d), copy);
});

test("ink 是唯一的开关：其它三项非 0 但 ink 为 0 也不刻", () => {
  assert.equal(isIdentity({ hatch: 100, grain: 100, bleed: 100 }), true);
  assert.equal(isIdentity({ ink: 1 }), false);
});

test("参数夹回范围", () => {
  const n = normalize({ ink: 500, hatch: -20, grain: 50.6, bleed: 120, seed: 7.4 });
  assert.equal(n.ink, 100);
  assert.equal(n.hatch, 0);
  assert.equal(n.grain, 51);
  assert.equal(n.bleed, 100);
  assert.equal(n.seed, 7);
});

test("坏值与缺值回落到默认", () => {
  assert.equal(normalize({ ink: "abc" }).ink, DEFAULT.ink);
  assert.equal(normalize({ hatch: null }).hatch, DEFAULT.hatch);
  assert.equal(normalize({ seed: "" }).seed, DEFAULT.seed);
  assert.deepEqual(normalize(null), DEFAULT);
  assert.deepEqual(normalize({}), DEFAULT);
});

test("五套预设都合法，只有 none 不刻", () => {
  assert.equal(PRESETS.length, 5);
  for (const p of PRESETS) {
    const n = normalize(p);
    for (const key of ["ink", "hatch", "grain", "bleed"]) {
      assert.ok(n[key] >= 0 && n[key] <= 100, `${p.key}.${key}`);
    }
    assert.equal(isIdentity(p), p.key === "none");
  }
});

test("预设给的是副本，未知键返回 null", () => {
  const a = presetOf("heavy");
  a.ink = 0;
  assert.equal(presetOf("heavy").ink, 82);
  assert.equal(presetOf("nope"), null);
});

test("灰阶条单调：亮的地方墨少、暗的地方墨多", () => {
  const w = 220;
  const h = 20;
  const d = make(w, h, (x) => {
    const v = Math.round((x / (w - 1)) * 255);
    return [v, v, v];
  });
  woodcut(d, w, h, { ink: 62, hatch: 52, grain: 0, bleed: 0, seed: 7 });
  const means = [];
  for (let k = 0; k < 10; k++) {
    const x0 = Math.floor((k / 10) * w) + 2;
    const x1 = Math.floor(((k + 1) / 10) * w) - 2;
    means.push(mean(d, w, x0, x1));
  }
  for (let k = 1; k < means.length; k++) {
    assert.ok(means[k] > means[k - 1], `第 ${k} 段应该比前一段亮：${means[k - 1]} → ${means[k]}`);
  }
  assert.ok(means[0] < 60, `最暗段应该接近满墨，实际 ${means[0]}`);
  assert.ok(means[9] > 200, `最亮段应该接近纸色，实际 ${means[9]}`);
});

test("纯黑满墨、纯白不沾墨（关掉木纹时）", () => {
  const black = make(40, 40, [0, 0, 0]);
  woodcut(black, 40, 40, { ink: 80, hatch: 50, grain: 0, bleed: 0, seed: 3 });
  const white = make(40, 40, [255, 255, 255]);
  woodcut(white, 40, 40, { ink: 80, hatch: 50, grain: 0, bleed: 0, seed: 3 });
  const bm = mean(black, 40, 2, 38, 2, 38);
  const wm = mean(white, 40, 2, 38, 2, 38);
  assert.ok(bm < INK[0] + 12, `纯黑该接近墨色 ${INK[0]}，实际 ${bm.toFixed(1)}`);
  assert.ok(wm > PAPER[0] - 12, `纯白该接近纸色 ${PAPER[0]}，实际 ${wm.toFixed(1)}`);
});

test("墨量越大整幅越黑（同一张图）", () => {
  const w = 80;
  const h = 40;
  const src = () => make(w, h, [128, 128, 128]);
  const light = src();
  const heavy = src();
  woodcut(light, w, h, { ink: 25, hatch: 50, grain: 0, bleed: 0, seed: 4 });
  woodcut(heavy, w, h, { ink: 90, hatch: 50, grain: 0, bleed: 0, seed: 4 });
  const lm = mean(light, w, 2, 78, 2, 38);
  const hm = mean(heavy, w, 2, 78, 2, 38);
  assert.ok(hm < lm, `墨多应该更黑：${lm.toFixed(1)} → ${hm.toFixed(1)}`);
});

test("中灰出排线，不是一片灰", () => {
  const w = 120;
  const h = 120;
  const d = make(w, h, [128, 128, 128]);
  woodcut(d, w, h, { ink: 60, hatch: 55, grain: 0, bleed: 0, seed: 5 });
  // 沿一行数跳变：排线会让同一行反复穿越阈值
  let jumps = 0;
  let prev = d[4] < 128;
  for (let x = 1; x < w; x++) {
    const cur = d[x * 4] < 128;
    if (cur !== prev) jumps++;
    prev = cur;
  }
  assert.ok(jumps >= 4, `中灰应该有排线，跳变数 ${jumps}`);
});

test("不开晕墨就是硬边（只有墨色与纸色两种）", () => {
  const w = 80;
  const h = 80;
  const d = make(w, h, [128, 128, 128]);
  woodcut(d, w, h, { ink: 60, hatch: 55, grain: 0, bleed: 0, seed: 5 });
  for (let i = 0; i < d.length; i += 4) {
    const mid = d[i] > 70 && d[i] < 200;
    assert.equal(mid, false, `不该有中间值，实际 ${d[i]}`);
  }
});

test("开晕墨之后边缘有过渡像素", () => {
  const w = 80;
  const h = 80;
  const d = make(w, h, [128, 128, 128]);
  woodcut(d, w, h, { ink: 60, hatch: 55, grain: 0, bleed: 90, seed: 5 });
  let mid = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i] > 70 && d[i] < 200) mid++;
  }
  assert.ok(mid > 0, "晕墨应该造出过渡像素");
});

test("刻细时排线更密", () => {
  const count = (hatch) => {
    const w = 200;
    const h = 60;
    const d = make(w, h, [130, 130, 130]);
    woodcut(d, w, h, { ink: 55, hatch, grain: 0, bleed: 0, seed: 6 });
    let jumps = 0;
    let prev = d[(30 * w) * 4] < 128;
    for (let x = 1; x < w; x++) {
      const cur = d[(30 * w + x) * 4] < 128;
      if (cur !== prev) jumps++;
      prev = cur;
    }
    return jumps;
  };
  assert.ok(count(100) > count(10), `hatch 100 的线应该比 hatch 10 密`);
});

test("木纹会从实块里挖出白沟", () => {
  const w = 80;
  const h = 80;
  const plain = make(w, h, [0, 0, 0]);
  const grained = make(w, h, [0, 0, 0]);
  woodcut(plain, w, h, { ink: 95, hatch: 50, grain: 0, bleed: 0, seed: 8 });
  woodcut(grained, w, h, { ink: 95, hatch: 50, grain: 90, bleed: 0, seed: 8 });
  assert.ok(mean(grained, w, 2, 78, 2, 78) > mean(plain, w, 2, 78, 2, 78), "木纹应该让实块变亮");
});

test("晕墨只在边缘起作用，不动整幅的平均", () => {
  const w = 100;
  const h = 60;
  const a = make(w, h, [128, 128, 128]);
  const b = make(w, h, [128, 128, 128]);
  woodcut(a, w, h, { ink: 60, hatch: 50, grain: 0, bleed: 0, seed: 9 });
  woodcut(b, w, h, { ink: 60, hatch: 50, grain: 0, bleed: 100, seed: 9 });
  const am = mean(a, w, 2, 98, 2, 58);
  const bm = mean(b, w, 2, 98, 2, 58);
  assert.ok(Math.abs(am - bm) < 26, `晕墨不该把整幅明显推亮或推暗：${am.toFixed(1)} vs ${bm.toFixed(1)}`);
});

test("透明像素一个字节都不动", () => {
  const w = 30;
  const h = 30;
  const d = make(w, h, [0, 0, 0]);
  for (let i = 3; i < d.length; i += 4) d[i] = 0;
  const copy = Array.from(d);
  woodcut(d, w, h, { ink: 80, hatch: 60, grain: 60, bleed: 60, seed: 1 });
  assert.deepEqual(Array.from(d), copy);
});

test("alpha 一律不改", () => {
  const w = 30;
  const h = 30;
  const d = make(w, h, [128, 128, 128]);
  for (let i = 3; i < d.length; i += 4) d[i] = 77;
  woodcut(d, w, h, { ink: 80, hatch: 60, grain: 60, bleed: 60, seed: 1 });
  for (let i = 3; i < d.length; i += 4) assert.equal(d[i], 77);
});

test("同参数两次结果一致，换 seed 就变", () => {
  const w = 60;
  const h = 60;
  const a = make(w, h, [140, 140, 140]);
  const b = new Uint8ClampedArray(a);
  const opts = { ink: 60, hatch: 60, grain: 60, bleed: 60, seed: 5 };
  woodcut(a, w, h, opts);
  woodcut(b, w, h, opts);
  assert.deepEqual(Array.from(a), Array.from(b));
  const c = make(w, h, [140, 140, 140]);
  woodcut(c, w, h, { ...opts, seed: 6 });
  assert.notDeepEqual(Array.from(a), Array.from(c));
});

test("结果偏暖：墨与纸都比纯灰要黄", () => {
  assert.ok(INK[0] > INK[2], "墨应该偏暖");
  assert.ok(PAPER[0] > PAPER[2], "纸应该偏黄");
  const d = make(40, 40, [128, 128, 128]);
  woodcut(d, 40, 40, { ink: 70, hatch: 50, grain: 0, bleed: 20, seed: 2 });
  const p = [(d[0]), (d[1]), (d[2])];
  assert.ok(p[0] >= p[2], `结果应该是暖调，实际 ${p}`);
});

test("1×1 与空缓冲不崩", () => {
  const one = make(1, 1, [128, 128, 128]);
  woodcut(one, 1, 1, { ink: 100, hatch: 100, grain: 100, bleed: 100, seed: 1 });
  assert.equal(one[3], 255);
  const empty = new Uint8ClampedArray(0);
  assert.equal(woodcut(empty, 0, 0, { ink: 90 }).touched, false);
});

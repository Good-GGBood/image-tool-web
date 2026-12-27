import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  LETTERS,
  PALETTES,
  SETTS,
  WEAVES,
  MIN_THREAD,
  MAX_THREAD,
  colorsOf,
  isIdentity,
  isWarpOnTop,
  mirrorRuns,
  normalize,
  parseSett,
  periodOf,
  sequenceOf,
  tartan,
  varyRuns,
} from "../src/core/tartan.js";

const W = 400;
const H = 320;

function canvas(w = W, h = H, rgb = [200, 190, 170]) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    const j = i * 4;
    d[j] = rgb[0];
    d[j + 1] = rgb[1];
    d[j + 2] = rgb[2];
    d[j + 3] = 255;
  }
  return d;
}

function distinct(img, w, h) {
  const set = new Set();
  for (let i = 0; i < w * h; i += 1) {
    const j = i * 4;
    set.add((img[j] << 16) | (img[j + 1] << 8) | img[j + 2]);
  }
  return set.size;
}

test("色表就是原库那八个字母", () => {
  assert.deepEqual(Object.keys(LETTERS).sort(), ["B", "G", "K", "N", "R", "T", "W", "Y"]);
  assert.equal(LETTERS.K, "#000000");
  assert.equal(LETTERS.W, "#ffffff");
});

test("织法：平纹 1/1、斜纹 2/2", () => {
  assert.deepEqual(WEAVES.plain, [1, 1]);
  assert.deepEqual(WEAVES.serge, [2, 2]);
});

test("六套配方都解析得出东西", () => {
  assert.equal(SETTS.length, 6);
  for (const [key, label, text] of SETTS) {
    assert.ok(key && label, `配方 ${key} 缺名字`);
    const runs = parseSett(text);
    assert.ok(runs.length >= 2, `${key} 只解析出 ${runs.length} 段`);
    for (const [name, count] of runs) {
      assert.ok(LETTERS[name], `${key} 用了色表里没有的字母 ${name}`);
      assert.ok(count > 0);
    }
  }
});

test("解析：相邻同色合并（照抄原库 compile）", () => {
  assert.deepEqual(parseSett("K4 K2 B8"), [["K", 6], ["B", 8]]);
});

test("解析：坏 token 忽略，不抛", () => {
  assert.deepEqual(parseSett(""), []);
  assert.deepEqual(parseSett("Q4 K0 B"), []);
  assert.deepEqual(parseSett("K4 %%% B8"), [["K", 4], ["B", 8]]);
  assert.deepEqual(parseSett(undefined), []);
});

test("镜像：最后一段是对称轴", () => {
  assert.deepEqual(mirrorRuns([["A", 2], ["B", 3], ["C", 4]]), [
    ["A", 2],
    ["B", 3],
    ["C", 4],
    ["B", 3],
    ["A", 2],
  ]);
  assert.deepEqual(mirrorRuns([]), []);
  assert.deepEqual(mirrorRuns([["A", 5]]), [["A", 5]]);
});

test("镜像：摊到每一根线上，关于中心严格对称", () => {
  for (const [, , text] of SETTS) {
    const seq = sequenceOf(mirrorRuns(parseSett(text)));
    const n = seq.length;
    for (let k = 0; k < n; k += 1) {
      assert.equal(seq[k], seq[n - 1 - k], `${text} 的第 ${k} 根线不对称`);
    }
  }
});

test("周期 = 镜像之后的线数", () => {
  for (const [, , text] of SETTS) {
    const runs = parseSett(text);
    assert.equal(periodOf(runs), sequenceOf(mirrorRuns(runs)).length);
  }
});

test("平纹是棋盘：同一行上下两根线一上一下", () => {
  let viol = 0;
  for (let i = 0; i < 30; i += 1) {
    for (let j = 0; j < 30; j += 1) {
      if (isWarpOnTop(i, j, "plain") === isWarpOnTop(i, j + 1, "plain")) viol += 1;
    }
  }
  assert.equal(viol, 0);
});

test("斜纹：往右下走一格，上下关系不变", () => {
  let viol = 0;
  for (let i = 0; i < 30; i += 1) {
    for (let j = 0; j < 30; j += 1) {
      if (isWarpOnTop(i, j, "serge") !== isWarpOnTop(i - 1, j + 1, "serge")) viol += 1;
    }
  }
  assert.equal(viol, 0);
});

test("斜纹不是棋盘：同一行上下两根线有相同的时候", () => {
  let same = 0;
  for (let j = 0; j < 20; j += 1) {
    if (isWarpOnTop(0, j, "serge") === isWarpOnTop(0, j + 1, "serge")) same += 1;
  }
  assert.ok(same > 0, "斜纹退化成棋盘了");
});

test("默认是恒等：amount 0 时一个字节都不动", () => {
  const img = canvas();
  const before = Uint8ClampedArray.from(img);
  const r = tartan(img, W, H, DEFAULT);
  assert.equal(r.touched, 0);
  assert.equal(r.period, 0);
  assert.deepEqual(Array.from(img), Array.from(before));
});

test("isIdentity 只看 amount", () => {
  assert.ok(isIdentity({}));
  assert.ok(!isIdentity({ amount: 1 }));
});

test("normalize：越界夹住、空值回默认", () => {
  const n = normalize({ amount: 999, sett: "x", palette: "y", thread: 999, weave: "z", ridge: -5, seed: -1 });
  assert.equal(n.amount, 100);
  assert.equal(n.sett, DEFAULT.sett);
  assert.equal(n.palette, DEFAULT.palette);
  assert.equal(n.thread, MAX_THREAD);
  assert.equal(n.weave, DEFAULT.weave);
  assert.equal(n.ridge, 0);
  assert.equal(n.seed, 0);
  assert.deepEqual(normalize(undefined), DEFAULT);
  assert.equal(normalize({ thread: 0 }).thread, MIN_THREAD);
});

test("强度 100 + 线感 0：颜色全都来自这套配方", () => {
  for (const [key, , text] of SETTS) {
    const used = new Set(parseSett(text).map((r) => r[0]));
    const img = canvas();
    tartan(img, W, H, { ...DEFAULT, amount: 100, sett: key, thread: 4, ridge: 0 });
    assert.equal(distinct(img, W, H), used.size, `${key} 出来的颜色数不对`);
  }
});

test("横向严格周期：x 与 x + 周期 逐像素相同", () => {
  // 黑卫士的线数最多（140 根），线宽 1 时周期 140 像素，画布留三倍够量
  const w = 900;
  const h = 120;
  for (const [key] of SETTS) {
    const img = canvas(w, h);
    const r = tartan(img, w, h, { ...DEFAULT, amount: 100, sett: key, thread: 2 });
    assert.ok(r.period > 0 && r.period * 2 <= w, `${key} 的周期 ${r.period} 越界`);
    let diff = 0;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x + r.period < w; x += 1) {
        const a = (y * w + x) * 4;
        const b = a + r.period * 4;
        if (img[a] !== img[b] || img[a + 1] !== img[b + 1] || img[a + 2] !== img[b + 2]) diff += 1;
      }
    }
    assert.equal(diff, 0, `${key} 有 ${diff} 个像素不合周期`);
  }
});

test("纵向也是同一个周期", () => {
  const r = tartan(canvas(), W, H, { ...DEFAULT, amount: 100, thread: 3 });
  const img = canvas();
  tartan(img, W, H, { ...DEFAULT, amount: 100, thread: 3 });
  let diff = 0;
  for (let y = 0; y + r.period < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const a = (y * W + x) * 4;
      const b = a + r.period * W * 4;
      if (img[a] !== img[b] || img[a + 1] !== img[b + 1]) diff += 1;
    }
  }
  assert.equal(diff, 0);
});

test("线宽变了，周期跟着变", () => {
  const a = tartan(canvas(), W, H, { ...DEFAULT, amount: 100, thread: 2 });
  const b = tartan(canvas(), W, H, { ...DEFAULT, amount: 100, thread: 6 });
  assert.equal(b.period, a.period * 3);
  assert.equal(a.threads, b.threads);
});

test("线感打开之后颜色明显变多（有了压上压下的明暗）", () => {
  const flat = canvas();
  tartan(flat, W, H, { ...DEFAULT, amount: 100, thread: 4, ridge: 0 });
  const ridged = canvas();
  tartan(ridged, W, H, { ...DEFAULT, amount: 100, thread: 4, ridge: 100 });
  assert.ok(distinct(ridged, W, H) > distinct(flat, W, H) * 2, "线感没起作用");
});

test("织法换一下，画面跟着换", () => {
  const a = canvas();
  const b = canvas();
  tartan(a, W, H, { ...DEFAULT, amount: 100, weave: "plain", ridge: 100 });
  tartan(b, W, H, { ...DEFAULT, amount: 100, weave: "serge", ridge: 100 });
  assert.notDeepEqual(Array.from(a), Array.from(b));
});

test("同一个 seed 出同一块；换 seed 换一块，而且仍然对称", () => {
  const a = canvas();
  const b = canvas();
  const c = canvas();
  const o = { ...DEFAULT, amount: 100, thread: 4 };
  tartan(a, W, H, { ...o, seed: 3 });
  tartan(b, W, H, { ...o, seed: 3 });
  tartan(c, W, H, { ...o, seed: 9 });
  assert.deepEqual(Array.from(a), Array.from(b));
  assert.notDeepEqual(Array.from(a), Array.from(c));

  // 变奏只动半个周期，镜像之后必须还对称
  for (const seed of [1, 7, 42, 99]) {
    const half = varyRuns(parseSett("R4 K2 Y6 K2"), seed);
    const seq = sequenceOf(mirrorRuns(half));
    const n = seq.length;
    for (let k = 0; k < n; k += 1) assert.equal(seq[k], seq[n - 1 - k], `seed ${seed} 不对称`);
  }
});

test("变奏：每段至少一根线，抖动不超过四分之一", () => {
  const base = parseSett("K4 B24 K4 B4");
  for (const seed of [0, 1, 5, 11]) {
    const out = varyRuns(base, seed);
    for (let k = 0; k < out.length; k += 1) {
      const [name, count] = out[k];
      const cap = base[k][1] + Math.max(1, Math.round(base[k][1] * 0.25));
      assert.ok(count <= cap, `${name} 变宽成了 ${count}（上限 ${cap}）`);
      assert.ok(count >= 1, `${name} 变窄成了 ${count}`);
    }
  }
});

test("灰调跟原色不一样，但仍只有这几种颜色", () => {
  const a = canvas();
  const b = canvas();
  tartan(a, W, H, { ...DEFAULT, amount: 100, palette: "sett", thread: 4 });
  tartan(b, W, H, { ...DEFAULT, amount: 100, palette: "muted", thread: 4 });
  assert.notDeepEqual(Array.from(a), Array.from(b));
  assert.equal(distinct(b, W, H), distinct(a, W, H));
});

test("照片配色：颜色是从这张图里取的", () => {
  const sepia = canvas(W, H, [140, 110, 70]);
  const img = canvas(W, H, [140, 110, 70]);
  tartan(img, W, H, { ...DEFAULT, amount: 100, palette: "photo", thread: 4 });
  // 原图是单一棕色，取出来的每一段都该是棕色系，不该出现纯黑纯白
  for (let i = 0; i < W * H; i += 1) {
    const j = i * 4;
    assert.ok(img[j] >= img[j + 2], "出现了偏蓝的格子，说明没从图里取色");
  }
  assert.ok(distinct(sepia, W, H) === 1);
});

test("colorsOf：配方原色就是那八个字母里的十六进制", () => {
  const seq = sequenceOf(mirrorRuns(parseSett("K4 W4")));
  const map = colorsOf(seq, "sett", null, 0, 0);
  assert.deepEqual(map.get("K"), [0, 0, 0]);
  assert.deepEqual(map.get("W"), [255, 255, 255]);
});

test("透明像素不动", () => {
  const img = canvas();
  for (let i = 0; i < W * H; i += 1) img[i * 4 + 3] = 0;
  const before = Uint8ClampedArray.from(img);
  const r = tartan(img, W, H, { ...DEFAULT, amount: 100 });
  assert.deepEqual(Array.from(img), Array.from(before));
  assert.equal(r.touched, 0);
});

test("touched 等于不透明像素数", () => {
  const img = canvas();
  for (let i = 0; i < 50; i += 1) img[i * 4 + 3] = 0;
  const r = tartan(img, W, H, { ...DEFAULT, amount: 100 });
  assert.equal(r.touched, W * H - 50);
});

test("小图不崩", () => {
  for (const [w, h] of [[1, 1], [3, 2], [9, 9], [17, 5]]) {
    const img = canvas(w, h);
    const r = tartan(img, w, h, { ...DEFAULT, amount: 100, thread: 2 });
    assert.ok(Number.isFinite(r.touched));
    assert.ok(r.period > 0);
  }
});

test("坏输入不崩，返回零", () => {
  assert.equal(tartan(null, 10, 10, { amount: 100 }).touched, 0);
  assert.equal(tartan(canvas(10, 10), 0, 10, { amount: 100 }).touched, 0);
  assert.equal(tartan(new Uint8ClampedArray(10), 10, 10, { amount: 100 }).touched, 0);
});

test("PALETTES 三档", () => {
  assert.deepEqual(PALETTES.map((p) => p[0]), ["sett", "muted", "photo"]);
});

test("1200×900 一秒内跑完", () => {
  const w = 1200;
  const h = 900;
  const img = canvas(w, h);
  const t0 = Date.now();
  const r = tartan(img, w, h, { ...DEFAULT, amount: 100, thread: 4, ridge: 100 });
  const ms = Date.now() - t0;
  assert.equal(r.touched, w * h);
  assert.ok(ms < 1000, `格子呢跑了 ${ms} ms`);
});

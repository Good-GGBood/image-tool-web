// 像素排序：段内重排、遮罩与否、方向、打乱可复现、强度抽段。
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BYS,
  DEFAULT,
  DIRECTIONS,
  MASKS,
  PRESETS,
  isIdentity,
  matchPreset,
  normalize,
  pixelsort,
  presetOf,
} from "../src/core/pixelsort.js";

/** 造一张横向渐变图：每行从左到右越来越亮 */
function ramp(w, h) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const v = Math.round((x / (w - 1)) * 255);
      d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
    }
  }
  return d;
}

const lumAt = (d, i) => (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;

test("三个选项表都在，默认横着排按亮度", () => {
  assert.deepEqual(DIRECTIONS.map(([k]) => k), ["h", "v"]);
  assert.deepEqual(BYS.map(([k]) => k), ["luma", "hue", "random"]);
  assert.deepEqual(MASKS.map(([k]) => k), ["light", "dark", "both"]);
  assert.equal(DEFAULT.direction, "h");
  assert.equal(DEFAULT.by, "luma");
});

test("强度 0 恒等，不动一个像素", () => {
  const d = ramp(8, 4);
  const before = Array.from(d);
  assert.equal(isIdentity({ amount: 0 }), true);
  const r = pixelsort(d, 8, 4, { amount: 0 });
  assert.equal(r.touched, false);
  assert.deepEqual(Array.from(d), before);
});

test("参数坏值回落，未知方向/按键/遮罩退回默认", () => {
  const o = normalize({ amount: null, direction: "x", by: "zzz", mask: "nope", threshold: "", span: 999, seed: -5 });
  assert.equal(o.amount, DEFAULT.amount);
  assert.equal(o.direction, "h");
  assert.equal(o.by, "luma");
  assert.equal(o.mask, "light");
  assert.equal(o.threshold, DEFAULT.threshold);
  assert.equal(o.span, 100);
  assert.equal(o.seed, 0);
});

test("按亮度排序后，一行里亮的是真的从暗到亮", () => {
  // 造一行乱序的灰阶
  const w = 8;
  const d = new Uint8ClampedArray(w * 4);
  const vals = [200, 10, 130, 255, 60, 180, 0, 90];
  for (let x = 0; x < w; x += 1) {
    const i = x * 4;
    d[i] = vals[x]; d[i + 1] = vals[x]; d[i + 2] = vals[x]; d[i + 3] = 255;
  }
  const r = pixelsort(d, w, 1, { amount: 100, mask: "both", by: "luma" });
  assert.ok(r.touched);
  const out = [];
  for (let x = 0; x < w; x += 1) out.push(d[x * 4]);
  assert.deepEqual(out, [...vals].sort((a, b) => a - b));
});

test("反向排就是从亮到暗", () => {
  const w = 6;
  const d = new Uint8ClampedArray(w * 4);
  const vals = [40, 250, 120, 5, 200, 90];
  for (let x = 0; x < w; x += 1) {
    const i = x * 4;
    d[i] = vals[x]; d[i + 1] = vals[x]; d[i + 2] = vals[x]; d[i + 3] = 255;
  }
  pixelsort(d, w, 1, { amount: 100, mask: "both", reverse: true });
  const out = [];
  for (let x = 0; x < w; x += 1) out.push(d[x * 4]);
  assert.deepEqual(out, [...vals].sort((a, b) => b - a));
});

test("「只排亮部」时暗像素原地不动", () => {
  const w = 100;
  const d = ramp(w, 1);
  // 阈值 50% → 只有 luma >= 127.5 的那半段参与
  pixelsort(d, w, 1, { amount: 100, mask: "light", threshold: 50, by: "luma", reverse: true });
  // 前 49 个像素（暗部）必须保持递增原样
  assert.equal(d[0 * 4], 0);
  assert.equal(d[10 * 4], 26);
  assert.equal(d[40 * 4], 103);
  // 亮部被翻过来了：原来 99 最亮在最右，现在应该在参与段的最左
  const firstBright = Math.ceil((50 / 100) * 255);
  let startX = -1;
  for (let x = 0; x < w; x += 1) {
    if (lumAt(d, x * 4) >= firstBright) { startX = x; break; }
  }
  assert.ok(startX > 0, "参与段应该从中间开始");
  assert.equal(lumAt(d, startX * 4), 255, "最亮的应排到段首");
});

test("「只排暗部」时亮像素原地不动", () => {
  const w = 100;
  const d = ramp(w, 1);
  pixelsort(d, w, 1, { amount: 100, mask: "dark", threshold: 50, by: "luma", reverse: true });
  assert.equal(lumAt(d, 99 * 4), 255, "最后一个像素仍是最亮");
  // 参与的是 luma <= 127.5 的那半段（100 宽的 ramp 到 x=49 是 126），反向排后段首是 126 那格
  assert.equal(lumAt(d, 0 * 4), 126, "暗部被翻过来了，段首变成段里最亮的");
  assert.equal(lumAt(d, 50 * 4), 129, "第一格超过阈值的原地不动");
});

test("竖着排：一列内重排，列与列互不影响", () => {
  const w = 3;
  const h = 4;
  const d = new Uint8ClampedArray(w * h * 4);
  const col = [
    [10, 200, 60, 150],
    [90, 5, 250, 30],
    [180, 40, 100, 240],
  ];
  for (let x = 0; x < w; x += 1) {
    for (let y = 0; y < h; y += 1) {
      const i = (y * w + x) * 4;
      const v = col[x][y];
      d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
    }
  }
  pixelsort(d, w, h, { amount: 100, direction: "v", mask: "both" });
  for (let x = 0; x < w; x += 1) {
    const got = [];
    for (let y = 0; y < h; y += 1) got.push(d[(y * w + x) * 4]);
    assert.deepEqual(got, [...col[x]].sort((a, b) => a - b), `第 ${x} 列`);
  }
});

test("打乱模式是确定的：同 seed 两次结果一样", () => {
  const a = ramp(32, 8);
  const b = ramp(32, 8);
  pixelsort(a, 32, 8, { amount: 100, by: "random", mask: "both", seed: 41 });
  pixelsort(b, 32, 8, { amount: 100, by: "random", mask: "both", seed: 41 });
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("打乱模式换个 seed 就不一样", () => {
  const a = ramp(32, 8);
  const b = ramp(32, 8);
  pixelsort(a, 32, 8, { amount: 100, by: "random", mask: "both", seed: 41 });
  pixelsort(b, 32, 8, { amount: 100, by: "random", mask: "both", seed: 42 });
  assert.notDeepEqual(Array.from(a), Array.from(b));
});

test("已排序的段不白写一遍：返回 touched false", () => {
  const d = ramp(64, 1);
  // 已经是按亮度递增，排完还是它自己
  const r = pixelsort(d, 64, 1, { amount: 100, mask: "both", by: "luma", span: 0 });
  assert.equal(r.touched, false);
  assert.equal(r.runs, 0);
});

test("span 把一行切成小段，段与段之间不互相搬像素", () => {
  const w = 40;
  const h = 1;
  const d = new Uint8ClampedArray(w * 4);
  // 前 20 个暗、后 20 个亮，段长若为 8，就不该把亮像素搬到前 8 格
  for (let x = 0; x < w; x += 1) {
    const v = x < 20 ? 20 : 240;
    const i = x * 4;
    d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
  }
  pixelsort(d, w, h, { amount: 100, mask: "both", span: 20 });
  // 每段 8 格：段内全是同值，排了也不动
  assert.equal(d[0], 20);
  assert.equal(d[39 * 4], 240);
});

test("span 切出的碎段不跨段混合", () => {
  const w = 16;
  const d = new Uint8ClampedArray(w * 4);
  const vals = [];
  for (let x = 0; x < w; x += 1) {
    const v = (x * 53) % 256;
    vals.push(v);
    const i = x * 4;
    d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
  }
  pixelsort(d, w, 1, { amount: 100, mask: "both", span: 25, by: "luma" });
  // 每段 4 格，各自排序
  for (let s = 0; s < 4; s += 1) {
    const seg = vals.slice(s * 4, s * 4 + 4).sort((a, b) => a - b);
    const got = [];
    for (let k = 0; k < 4; k += 1) got.push(d[(s * 4 + k) * 4]);
    assert.deepEqual(got, seg, `第 ${s} 段`);
  }
});

test("透明像素不参与，也不会被搬走", () => {
  const w = 4;
  const d = new Uint8ClampedArray(w * 4);
  const vals = [200, 10, 130, 255];
  const alphas = [255, 0, 255, 255];
  for (let x = 0; x < w; x += 1) {
    const i = x * 4;
    d[i] = vals[x]; d[i + 1] = vals[x]; d[i + 2] = vals[x]; d[i + 3] = alphas[x];
  }
  pixelsort(d, w, 1, { amount: 100, mask: "both" });
  // 第 1 格是透明的，它自己得还在那，值不变
  assert.equal(d[1 * 4], 10);
  assert.equal(d[1 * 4 + 3], 0);
});

test("alpha 会跟着像素一起搬，不会出现半透明残影", () => {
  const w = 4;
  const d = new Uint8ClampedArray(w * 4);
  const vals = [200, 10, 130, 255];
  for (let x = 0; x < w; x += 1) {
    const i = x * 4;
    d[i] = vals[x]; d[i + 1] = vals[x]; d[i + 2] = vals[x];
    d[i + 3] = x === 0 ? 40 : 255; // 最亮那个带一半透明
  }
  pixelsort(d, w, 1, { amount: 100, mask: "both" });
  // 值 200 那格带 alpha 40，升序排完它在倒数第二格，alpha 得跟着过去
  assert.equal(d[2 * 4], 200);
  assert.equal(d[2 * 4 + 3], 40);
  assert.equal(d[3 * 4], 255);
  assert.equal(d[3 * 4 + 3], 255);
});

test("色相模式按色相角排：红在黄前，黄在绿前", () => {
  const w = 3;
  const d = new Uint8ClampedArray(w * 4);
  const colors = [[0, 200, 0], [255, 0, 0], [255, 220, 0]]; // 绿 120°、红 0°、黄 55°
  for (let x = 0; x < w; x += 1) {
    const i = x * 4;
    d[i] = colors[x][0]; d[i + 1] = colors[x][1]; d[i + 2] = colors[x][2]; d[i + 3] = 255;
  }
  pixelsort(d, w, 1, { amount: 100, mask: "both", by: "hue" });
  // 排完应是 红、黄、绿
  assert.deepEqual([d[0], d[1], d[2]], [255, 0, 0]);
  assert.deepEqual([d[4], d[5], d[6]], [255, 220, 0]);
  assert.deepEqual([d[8], d[9], d[10]], [0, 200, 0]);
});

test("灰色没有色相，不会被甩到队尾", () => {
  const w = 3;
  const d = new Uint8ClampedArray(w * 4);
  const colors = [[128, 128, 128], [255, 0, 0], [10, 10, 10]];
  for (let x = 0; x < w; x += 1) {
    const i = x * 4;
    d[i] = colors[x][0]; d[i + 1] = colors[x][1]; d[i + 2] = colors[x][2]; d[i + 3] = 255;
  }
  const before = Array.from(d);
  pixelsort(d, w, 1, { amount: 100, mask: "both", by: "hue" });
  // 三个都算 0°，稳定排序后原样不动
  assert.deepEqual(Array.from(d), before);
});

test("强度不到 100 会漏掉一些段，但不是糊一遍", () => {
  const w = 200;
  const h = 40;
  // 渐变的每行天生有序，排完等于没动，测不出漏段 —— 先打乱
  const shuffled = () => {
    const d = ramp(w, h);
    for (let y = 0; y < h; y += 1) {
      for (let x = w - 1; x > 0; x -= 1) {
        const k = (y * 7 + x * 13 + 5) % (x + 1);
        const a = (y * w + x) * 4;
        const b = (y * w + k) * 4;
        for (let c = 0; c < 4; c += 1) {
          const t = d[a + c];
          d[a + c] = d[b + c];
          d[b + c] = t;
        }
      }
    }
    return d;
  };
  const full = shuffled();
  const half = shuffled();
  const none = shuffled();
  const rFull = pixelsort(full, w, h, { amount: 100, mask: "both", span: 10 });
  const rHalf = pixelsort(half, w, h, { amount: 40, mask: "both", span: 10 });
  const rZero = pixelsort(none, w, h, { amount: 1, mask: "both", span: 10 });
  assert.ok(rFull.runs > rHalf.runs, `全量 ${rFull.runs} 应多于四成 ${rHalf.runs}`);
  assert.ok(rHalf.runs > 0, "四成也该排到一些段");
  // 强度低时被跳过的段必须跟原图一模一样，不能是「混一半」的糊
  const w1 = shuffled();
  let sameBlocks = 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 10) {
      let same = true;
      for (let k = 0; k < 10 && x + k < w; k += 1) {
        const i = (y * w + x + k) * 4;
        if (half[i] !== w1[i]) { same = false; break; }
      }
      if (same) sameBlocks += 1;
    }
  }
  assert.ok(sameBlocks > 0, "总得有几段是原样没动的");
  // 一行 200 像素切 10 格 = 20 段，40 行共 800 段；1% 也能抽中几段，但远少于 40%
  assert.ok(rZero.runs < rHalf.runs / 5, `1% 的段数 ${rZero.runs} 应远少于四成的 ${rHalf.runs}`);
});

test("同一个段位在不同行上各自独立抽中，不会整列一起排", () => {
  // 只按 from/to 算 salt 时，同一位置的段每行拿到同一个随机数，
  // 结果是要么整列都排、要么整列都不排 —— 画出来是横条不是抽丝。
  const w = 200;
  const h = 40;
  const base = ramp(w, h);
  const d = Uint8ClampedArray.from(base);
  for (let y = 0; y < h; y += 1) {
    for (let x = w - 1; x > 0; x -= 1) {
      const k = (y * 7 + x * 13 + 5) % (x + 1);
      const a = (y * w + x) * 4;
      const b = (y * w + k) * 4;
      for (let c = 0; c < 4; c += 1) {
        const t = d[a + c];
        d[a + c] = d[b + c];
        d[b + c] = t;
      }
    }
  }
  pixelsort(d, w, h, { amount: 50, mask: "both", span: 10, seed: 7 });
  // 逐行数「动过几段」，随机抽的话各行之间应该有差别，不该全是同一个数
  const perRow = [];
  for (let y = 0; y < h; y += 1) {
    let moved = 0;
    for (let x = 0; x < w; x += 20) {
      for (let k = 0; k < 20 && x + k < w; k += 1) {
        if (d[(y * w + x + k) * 4] !== base[(y * w + x + k) * 4]) { moved += 1; break; }
      }
    }
    perRow.push(moved);
  }
  const uniq = new Set(perRow);
  assert.ok(uniq.size > 2, `各行动过的段数应有差别，实际只有 ${[...uniq].join("/")}`);
  assert.ok(Math.min(...perRow) >= 0 && Math.max(...perRow) <= 10);
});

test("预设都能取出来，且能反查回自己", () => {
  assert.ok(PRESETS.length >= 5);
  for (const p of PRESETS) {
    const got = presetOf(p.key);
    assert.ok(got, `${p.key} 取不出来`);
    assert.equal(matchPreset(got), p.key, `${p.key} 反查不到自己`);
  }
  assert.equal(presetOf("nope"), null);
  assert.equal(matchPreset({ amount: 33, direction: "v", by: "hue", mask: "dark", threshold: 12 }), null);
});

test("预设里的参数都落在合法区间", () => {
  for (const p of PRESETS) {
    const o = normalize(p);
    assert.ok(o.amount >= 0 && o.amount <= 100);
    assert.ok(o.threshold >= 0 && o.threshold <= 100);
    assert.ok(o.span >= 0 && o.span <= 100);
    for (const k of ["amount", "threshold", "span", "seed"]) {
      assert.equal(Number.isInteger(o[k]), true, `${p.key}.${k} 该是整数`);
    }
  }
});

test("1×1 与空图不崩", () => {
  const one = new Uint8ClampedArray([9, 9, 9, 255]);
  const r = pixelsort(one, 1, 1, { amount: 100, mask: "both" });
  assert.equal(r.touched, false);
  const zero = new Uint8ClampedArray(0);
  assert.equal(pixelsort(zero, 0, 0, { amount: 100 }).touched, false);
});

test("整行都排时像素只是换位置，颜色集合不变", () => {
  const w = 50;
  const h = 3;
  const d = ramp(w, h);
  const before = new Map();
  for (let i = 0; i < d.length; i += 4) {
    const key = `${d[i]},${d[i + 1]},${d[i + 2]},${d[i + 3]}`;
    before.set(key, (before.get(key) ?? 0) + 1);
  }
  pixelsort(d, w, h, { amount: 100, mask: "both", by: "random", seed: 9 });
  const after = new Map();
  for (let i = 0; i < d.length; i += 4) {
    const key = `${d[i]},${d[i + 1]},${d[i + 2]},${d[i + 3]}`;
    after.set(key, (after.get(key) ?? 0) + 1);
  }
  assert.deepEqual([...after.entries()].sort(), [...before.entries()].sort());
});

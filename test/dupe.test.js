// 查重的硬判据：哈希对「亮度/对比度/分辨率」不敏感，对「内容」敏感。
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  EDGE,
  MAX_TOLERANCE,
  blockHash,
  describe,
  distance,
  inspect,
  normalize,
  similarity,
  toGrid,
} from "../src/core/dupe.js";

/** 造 RGBA。fn 返回 [r,g,b,a] 或单个灰度值。 */
function makeRGBA(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const v = fn(x, y);
      if (Array.isArray(v)) {
        d[i] = v[0];
        d[i + 1] = v[1];
        d[i + 2] = v[2];
        d[i + 3] = v[3] ?? 255;
      } else {
        d[i] = d[i + 1] = d[i + 2] = v;
        d[i + 3] = 255;
      }
    }
  }
  return d;
}

const hashOf = (d, w, h) => blockHash(toGrid(d, w, h, EDGE), EDGE);

/** 一张左右上下都不对称的「照片」。 */
const photo = (w, h) =>
  makeRGBA(w, h, (x, y) => {
    let v = 70 + (x / w) * 110 + (y / h) * 30;
    if (x > w / 2 && y < h / 3) v += 50;
    if (x < w / 6 && y > h / 2) v -= 35;
    if (y > h * 0.6 && y < h * 0.8) v += 45;
    return Math.max(0, Math.min(255, Math.round(v)));
  });

/**
 * 一张全程不顶到 0/255 的「照片」。亮度 +40、对比度 1.2 倍都不会削顶 ——
 * 削顶了就真的丢信息，哈希该变（见下面「削顶」那条用例），那不算不变性被破坏。
 */
const midPhoto = (w, h) =>
  makeRGBA(w, h, (x, y) => {
    let v = 60 + (x / w) * 70 + (y / h) * 25;
    if (x > w / 2 && y < h / 3) v += 30;
    if (y > h * 0.6 && y < h * 0.8) v += 25;
    return Math.round(v);
  });

/** 把源图按最近邻放大 k 倍 —— 「同一张图的不同分辨率」。 */
const upscale = (d, w, h, k) => {
  const out = new Uint8ClampedArray(w * k * h * k * 4);
  for (let y = 0; y < h * k; y++) {
    for (let x = 0; x < w * k; x++) {
      const si = ((y / k | 0) * w + (x / k | 0)) * 4;
      const di = (y * w * k + x) * 4;
      out[di] = d[si];
      out[di + 1] = d[si + 1];
      out[di + 2] = d[si + 2];
      out[di + 3] = d[si + 3];
    }
  }
  return out;
};

/* ---------------- 降采样 ---------------- */

test("面积平均：四块纯色缩成一格，取的就是那四块的均值", () => {
  const d = makeRGBA(4, 4, (x, y) => (x < 2 ? (y < 2 ? [0, 0, 0] : [255, 255, 255]) : y < 2 ? [255, 0, 0] : [0, 0, 255]));
  const g = toGrid(d, 4, 4, 2);
  assert.deepEqual(Array.from(g.slice(0, 4)), [0, 0, 0, 255]);
  assert.deepEqual(Array.from(g.slice(4, 8)), [255, 0, 0, 255]);
  assert.deepEqual(Array.from(g.slice(8, 12)), [255, 255, 255, 255]);
  assert.deepEqual(Array.from(g.slice(12, 16)), [0, 0, 255, 255]);
});

test("面积平均：透明度也一起平均", () => {
  const d = makeRGBA(2, 2, (x) => [10, 20, 30, x === 0 ? 0 : 200]);
  const g = toGrid(d, 2, 2, 1);
  assert.equal(g[3], 100);
  assert.equal(g[0], 10);
});

test("源图比网格还小：走最近邻，不炸也不出空值", () => {
  const d = makeRGBA(5, 7, (x, y) => (x + y) % 255);
  const g = toGrid(d, 5, 7, 32);
  assert.equal(g.length, 32 * 32 * 4);
  说: for (const v of g) assert.ok(v >= 0 && v <= 255);
});

/* ---------------- 哈希 ---------------- */

test("同一张图两次算出同一个哈希", () => {
  const d = photo(96, 96);
  assert.equal(hashOf(d, 96, 96), hashOf(photo(96, 96), 96, 96));
});

test("哈希是定长的十六进制串（8×8 块 = 64 位 = 16 字符）", () => {
  const h = hashOf(photo(96, 96), 96, 96);
  assert.equal(h.length, 16);
  assert.match(h, /^[0-9a-f]{16}$/);
});

test("整体提亮 40 级，哈希一个位都不变", () => {
  const base = midPhoto(96, 96);
  const bright = makeRGBA(96, 96, (x, y) => {
    const i = (y * 96 + x) * 4;
    return [base[i] + 40, base[i + 1] + 40, base[i + 2] + 40];
  });
  assert.equal(distance(hashOf(base, 96, 96), hashOf(bright, 96, 96)), 0);
});

test("对比度拉 1.2 倍，哈希不变", () => {
  const base = midPhoto(96, 96);
  const punch = makeRGBA(96, 96, (x, y) => {
    const i = (y * 96 + x) * 4;
    // 以中灰为轴拉对比度，最高 210 × 1.2 = 252，不削顶
    return [base[i] * 1.2 - 25, base[i + 1] * 1.2 - 25, base[i + 2] * 1.2 - 25];
  });
  assert.equal(distance(hashOf(base, 96, 96), hashOf(punch, 96, 96)), 0);
});

test("削顶了哈希就会变 —— 那是真的丢了信息，不是不变性被破坏", () => {
  const base = photo(96, 96); // 这张本来就有大片顶到 255
  const punch = makeRGBA(96, 96, (x, y) => {
    const i = (y * 96 + x) * 4;
    return [base[i] * 2.5, base[i + 1] * 2.5, base[i + 2] * 2.5];
  });
  assert.ok(distance(hashOf(base, 96, 96), hashOf(punch, 96, 96)) > 0);
});

test("同一张图放大一倍，哈希完全一样", () => {
  const d = photo(96, 96);
  const big = upscale(d, 96, 96, 2);
  assert.equal(hashOf(d, 96, 96), hashOf(big, 192, 192));
});

test("左右镜像：哈希会变（不是镜像不变的）", () => {
  const d = photo(96, 96);
  const flip = makeRGBA(96, 96, (x, y) => {
    const i = (y * 96 + (95 - x)) * 4;
    return [d[i], d[i + 1], d[i + 2]];
  });
  assert.ok(distance(hashOf(d, 96, 96), hashOf(flip, 96, 96)) > 8);
});

// 注意：光有纵向亮度渐变翻转过来哈希是不变的（比较基准是同一条横条的中位数，
// 见 docs/06 的「块均值哈希看不见纵向单调明暗」）。这里靠夹具里那条横向亮带才翻转得出来。
test("上下翻转：哈希会变", () => {
  const d = photo(96, 96);
  const flip = makeRGBA(96, 96, (x, y) => {
    const i = ((95 - y) * 96 + x) * 4;
    return [d[i], d[i + 1], d[i + 2]];
  });
  assert.ok(distance(hashOf(d, 96, 96), hashOf(flip, 96, 96)) > 8);
});

test("两张内容完全不同的图，距离远（远大于默认容差）", () => {
  const a = makeRGBA(96, 96, (x, y) => (x < 48 ? 20 : 240));
  const b = makeRGBA(96, 96, (x, y) => (y < 48 ? 240 : 20));
  assert.ok(distance(hashOf(a, 96, 96), hashOf(b, 96, 96)) > DEFAULT.tolerance);
});

test("纯黑与纯白分得开，纯白和浅灰分不开 —— 已知局限，写死在测试里", () => {
  const black = hashOf(makeRGBA(96, 96, () => 0), 96, 96);
  const white = hashOf(makeRGBA(96, 96, () => 255), 96, 96);
  const gray = hashOf(makeRGBA(96, 96, () => 128), 96, 96);
  // 整幅同色时块值全等于中位数，`v > m` 一律为假；上游靠
  // 「中位数本来就在亮半边就记 1」把纯黑（全 0）和纯白（全 1）分开。
  assert.equal(black, "0".repeat(16));
  assert.equal(white, "f".repeat(16));
  // 但只要中位数过了亮半边，亮度再高也全是 1 —— 128 和 255 就是同一个哈希。
  assert.equal(white, gray);
});

test("全透明与纯白同一个哈希（透明按合成到白底算）", () => {
  const clear = hashOf(makeRGBA(96, 96, () => [0, 0, 0, 0]), 96, 96);
  const white = hashOf(makeRGBA(96, 96, () => 255), 96, 96);
  assert.equal(clear, white);
});

test("半透明按合成到白底算：alpha 128 的黑比不透明的黑亮一截", () => {
  // 上游是 `alpha === 0 ? 765 : R+G+B`，alpha 128 和不透明的黑都是 0 —— 一个硬台阶。
  // 这里 alpha 128 的黑合成到白底是 382.5，跟不透明的 0 明显不同，哈希也就不同。
  const half = hashOf(makeRGBA(96, 96, (x) => [0, 0, 0, x < 48 ? 255 : 128]), 96, 96);
  const solid = hashOf(makeRGBA(96, 96, () => [0, 0, 0, 255]), 96, 96);
  assert.notEqual(half, solid);
});

test("块数可调：4×4 块给出 4 个字符", () => {
  assert.equal(blockHash(toGrid(photo(96, 96), 96, 96, EDGE), EDGE, 4).length, 4);
});

/* ---------------- 距离 ---------------- */

test("距离：自己是 0、对称、数的是位数", () => {
  assert.equal(distance("0000000000000000", "0000000000000000"), 0);
  assert.equal(distance("0000000000000000", "0000000000000001"), 1);
  assert.equal(distance("0000000000000000", "f000000000000000"), 4);
  assert.equal(distance("f000000000000000", "0000000000000000"), 4);
  assert.equal(distance("0f0f0f0f0f0f0f0f", "f0f0f0f0f0f0f0f0"), 64);
});

test("距离：长度不等 / 空串 / 非十六进制一律 Infinity", () => {
  assert.equal(distance("0000", "000000"), Infinity);
  assert.equal(distance("", ""), Infinity);
  assert.equal(distance("000000000000000z", "0000000000000000"), Infinity);
});

/* ---------------- 相似度 ---------------- */

test("相似度：同一张图 0，整体抬 10 级约 10/255", () => {
  const base = photo(96, 96);
  const g = toGrid(base, 96, 96, EDGE);
  assert.equal(similarity(g, g), 0);
  const plus = toGrid(
    makeRGBA(96, 96, (x, y) => {
      const i = (y * 96 + x) * 4;
      return [base[i] + 10, base[i + 1] + 10, base[i + 2] + 10];
    }),
    96,
    96,
    EDGE,
  );
  // 逐格 +10 之格间平均差就是 10/255（面积平均是线性的，不会被降采样吃掉）
  const diff = similarity(g, plus);
  assert.ok(Math.abs(diff - 10 / 255) < 0.002, `实测 ${diff}`);
});

test("相似度：长度不等返回 null", () => {
  assert.equal(similarity(new Uint8ClampedArray(8), new Uint8ClampedArray(16)), null);
});

/* ---------------- 分组 ---------------- */

test("纯红、纯蓝、透明与白色各自分组，其他相似网格不能把它们连起来", () => {
  const colors = [[255, 0, 0], [0, 0, 255], [0, 0, 0, 0], [255, 255, 255], [255, 0, 0], [1, 2, 3, 0]];
  const items = colors.map((rgba, i) => {
    const grid = toGrid(makeRGBA(32, 32, () => rgba), 32, 32);
    return { i, hash: blockHash(grid), grid };
  });
  assert.equal(items[0].hash, items[1].hash);
  assert.equal(items[2].hash, items[3].hash);
  const grid = items[0].grid.slice();
  grid[0] = 30;
  const result = inspect([...items, { i: 6, hash: blockHash(grid), grid }], { tolerance: MAX_TOLERANCE });
  assert.deepEqual(result.groups.map(g => g.members.map(m => m.i)), [[0, 4], [2, 5]]);
});

test("分组：空表 / 单张都没有重复", () => {
  assert.deepEqual(inspect([]).groups, []);
  assert.deepEqual(inspect([{ i: 0, name: "a", hash: "0000000000000000" }]).groups, []);
});

test("分组：两张完全一样 → 一组、可以删一张、最远差 0", () => {
  const h = hashOf(photo(96, 96), 96, 96);
  const r = inspect([
    { i: 0, name: "a.jpg", hash: h },
    { i: 1, name: "b.jpg", hash: h },
  ]);
  assert.equal(r.groups.length, 1);
  assert.equal(r.groups[0].members.length, 2);
  assert.equal(r.groups[0].worst, 0);
  assert.equal(r.flagged, 1);
});

test("分组：容差决定「差一位」算不算重复", () => {
  const hard = [
    { i: 0, name: "a", hash: "0000000000000000" },
    { i: 1, name: "b", hash: "0000000000000001" },
  ];
  assert.equal(inspect(hard, { tolerance: 0 }).groups.length, 0);
  assert.equal(inspect(hard, { tolerance: 1 }).groups.length, 1);
});

test("分组：连坐会把三张并成一组，最远差照样报出来", () => {
  const r = inspect(
    [
      { i: 0, name: "a", hash: "0000000000000000" },
      { i: 1, name: "b", hash: "000000000000000f" }, // 差 4
      { i: 2, name: "c", hash: "00000000000000ff" }, // 与 a 差 8，与 b 差 4
    ],
    { tolerance: 4 },
  );
  assert.equal(r.groups.length, 1);
  assert.equal(r.groups[0].members.length, 3);
  assert.equal(r.groups[0].worst, 8);
  assert.ok(r.notes.some((n) => n.includes("连坐")));
});

test("分组：组按张数排序，张数相同按下标", () => {
  const three = [
    { i: 0, name: "a", hash: "0000000000000000" },
    { i: 1, name: "b", hash: "0000000000000000" },
    { i: 2, name: "c", hash: "0000000000000000" },
    { i: 3, name: "d", hash: "ffffffffffffffff" },
    { i: 4, name: "e", hash: "ffffffffffffffff" },
  ];
  const r = inspect(three, { tolerance: 0 });
  assert.equal(r.groups[0].members.length, 3);
  assert.equal(r.groups[1].members.length, 2);
  assert.equal(r.flagged, 3);
});

test("分组：列表里混进没有哈希的条目会被跳过，不炸", () => {
  const r = inspect([
    { i: 0, name: "a", hash: null },
    { i: 1, name: "b", hash: "0000000000000000" },
    { i: 2, name: "c", hash: "0000000000000000" },
  ]);
  assert.equal(r.count, 2);
  assert.equal(r.groups[0].lead, 1);
});

test("分组：真实照片与它的放大版归一组", () => {
  const d = photo(96, 96);
  const big = upscale(d, 96, 96, 2);
  const r = inspect(
    [
      { i: 0, name: "原图", hash: hashOf(d, 96, 96) },
      { i: 1, name: "放大两倍", hash: hashOf(big, 192, 192) },
    ],
    { tolerance: 0 },
  );
  assert.equal(r.groups.length, 1);
  assert.equal(r.groups[0].members[1].distance, 0);
});

/* ---------------- 参数 ---------------- */

test("参数夹紧", () => {
  assert.equal(normalize({}).tolerance, DEFAULT.tolerance);
  assert.equal(normalize({ tolerance: -5 }).tolerance, 0);
  assert.equal(normalize({ tolerance: 999 }).tolerance, MAX_TOLERANCE);
  assert.equal(normalize({ tolerance: 3.7 }).tolerance, 4);
  assert.equal(normalize({ tolerance: "x" }).tolerance, DEFAULT.tolerance);
});

test("describe 说人话", () => {
  assert.ok(describe({ tolerance: 0 }).includes("同一个哈希"));
  assert.ok(describe({ tolerance: 8 }).includes("8"));
});

/* ---------------- 边界与性能 ---------------- */

test("空数据不炸：空网格等于全透明，等于纯白", () => {
  const g = toGrid(null, 0, 0);
  assert.equal(g.length, EDGE * EDGE * 4);
  assert.equal(blockHash(g), "f".repeat(16));
});

test("40 张图两两比一遍：快（阈值 120 ms）", () => {
  const items = [];
  for (let i = 0; i < 40; i++) {
    items.push({ i, name: `p${i}`, hash: hashOf(makeRGBA(96, 96, (x, y) => (x + y + i) % 255), 96, 96) });
  }
  const t0 = process.hrtime.bigint();
  const r = inspect(items, { tolerance: 8 });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 120, `实测 ${ms.toFixed(1)} ms`);
  assert.ok(r.count === 40);
});

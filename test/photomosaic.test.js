// 照片马赛克：切格、按颜色配对、铺格子。
//
// 这里的判据分三层：
//   1. 几何 —— 格子边界不重不漏，正好铺满输出尺寸
//   2. 配对 —— 一色一格时必然选中同色素材；加权距离要能区分只有蓝色不同的两块
//   3. 复用上限 —— 素材用满之后必须退到「用得最少」的那张，不能崩也不能空

import test from "node:test";
import assert from "node:assert/strict";

import {
  ALGOS,
  BLOCK_GRID,
  BLOCK_STRIDE,
  DEFAULT,
  METRICS,
  MAX_CELLS,
  MAX_COLS,
  MAX_REUSE,
  MAX_TILE,
  MIN_COLS,
  MIN_REUSE,
  MIN_TILE,
  blockDistance,
  blocksOf,
  cellAverages,
  cellBlocks,
  cellRanges,
  coverRect,
  distance,
  matchTiles,
  mosaicSize,
  normalize,
  paintMosaic,
  tileSignature,
  usageCount,
  worstDelta,
} from "../src/core/photomosaic.js";

/** 造一张纯色的 RGBA 图 */
function solidImage(w, h, [r, g, b]) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  }
  return { data, width: w, height: h };
}

/** 左半一种色、右半另一种色 */
function halves(w, h, left, right) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const c = x < w / 2 ? left : right;
      const i = (y * w + x) * 4;
      data[i] = c[0];
      data[i + 1] = c[1];
      data[i + 2] = c[2];
      data[i + 3] = 255;
    }
  }
  return { data, width: w, height: h };
}

const RED = [220, 30, 30];
const BLUE = [30, 30, 220];
const GREEN = [30, 200, 60];

function fakeCtx() {
  const calls = { drawImage: [], save: 0, restore: 0 };
  return {
    calls,
    globalAlpha: 1,
    save() {
      calls.save += 1;
    },
    restore() {
      calls.restore += 1;
    },
    drawImage(...a) {
      calls.drawImage.push(a);
    },
  };
}

/* ---------------- 归一化 ---------------- */

test("normalize 把越界的数夹回范围", () => {
  const o = normalize({ cols: 9999, tile: 0, reuse: 0, blend: 300, seed: -8 });
  assert.equal(o.cols, MAX_COLS);
  assert.equal(o.tile, MIN_TILE);
  assert.equal(o.reuse, MIN_REUSE);
  assert.equal(o.blend, 100);
  assert.equal(o.seed, 1);
});

test("normalize 认得每一个合法枚举值，非法就退回默认", () => {
  for (const [k] of ALGOS) assert.equal(normalize({ algo: k }).algo, k);
  assert.equal(normalize({ algo: "nope" }).algo, DEFAULT.algo);
  assert.equal(normalize().cols, DEFAULT.cols);
  assert.equal(normalize({}).tile, DEFAULT.tile);
});

test("normalize 不会把 0 当成缺失", () => {
  assert.equal(normalize({ blend: 0 }).blend, 0, "混回 0% 是合法值");
});

/* ---------------- 几何 ---------------- */

test("cellRanges 不重不漏，正好铺满，末尾落在 size 上", () => {
  for (const [size, count] of [[100, 7], [37, 4], [10, 10], [1000, 3]]) {
    const rs = cellRanges(size, count);
    assert.equal(rs.length, count);
    assert.equal(rs[0][0], 0);
    assert.equal(rs[count - 1][1], size, `${size}/${count} 末段要落在 size 上`);
    for (let i = 1; i < count; i += 1) assert.equal(rs[i][0], rs[i - 1][1], "必须首尾相接");
    for (const [a, b] of rs) assert.ok(b > a, "每段不能是空的");
    const sum = rs.reduce((n, [a, b]) => n + (b - a), 0);
    assert.equal(sum, size);
  }
});

test("cellRanges 在不能整除时也不会差一个像素", () => {
  const rs = cellRanges(100, 3);
  assert.deepEqual(rs, [[0, 33], [33, 66], [66, 100]]);
});

test("mosaicSize = 列×块，块是整数所以输出一定是整数", () => {
  assert.deepEqual(mosaicSize(40, 30, 24), { width: 960, height: 720 });
});

test("coverRect：宽图按高裁、高图按宽裁，裁出来的长宽比等于格子", () => {
  const a = coverRect(400, 200, 50, 50);
  assert.equal(a.sw / a.sh, 1);
  assert.ok(a.sw <= 400 && a.sh <= 200);
  assert.equal(a.sy, 0, "宽图不该纵向偏移");
  const b = coverRect(200, 400, 50, 50);
  assert.equal(b.sx, 0);
  assert.ok(b.sy > 0);
  const c = coverRect(100, 100, 20, 40);
  assert.equal(c.sw / c.sh, 20 / 40);
});

/* ---------------- 平均色 ---------------- */

test("cellAverages：纯色图每格都是那个色", () => {
  const img = solidImage(40, 20, RED);
  const cells = cellAverages(img.data, 40, 20, 4, 2);
  assert.equal(cells.length, 4 * 2 * 3);
  for (let i = 0; i < 8; i += 1) {
    assert.deepEqual([cells[i * 3], cells[i * 3 + 1], cells[i * 3 + 2]], [220, 30, 30]);
  }
});

test("cellAverages：左右两色的图，左半格是左色、右半格是右色", () => {
  const img = halves(40, 10, RED, BLUE);
  const cells = cellAverages(img.data, 40, 10, 2, 1);
  assert.deepEqual([cells[0], cells[1], cells[2]], [220, 30, 30]);
  assert.deepEqual([cells[3], cells[4], cells[5]], [30, 30, 220]);
});

test("cellAverages：格子跨过颜色边界时是两色的平均", () => {
  const img = halves(40, 10, RED, BLUE);
  const cells = cellAverages(img.data, 40, 10, 1, 1);
  assert.deepEqual([cells[0], cells[1], cells[2]], [(220 + 30) / 2, 30, (30 + 220) / 2]);
});

test("tileSignature 给的是整张平均色", () => {
  const sig = tileSignature(halves(10, 10, RED, BLUE).data, 10, 10);
  assert.deepEqual(sig, [(220 + 30) / 2, 30, (30 + 220) / 2]);
});

/* ---------------- 加权距离 ---------------- */

test("distance：同色为 0，对称", () => {
  assert.equal(distance(10, 20, 30, 10, 20, 30), 0);
  assert.equal(distance(10, 20, 30, 40, 50, 60), distance(40, 50, 60, 10, 20, 30));
});

test("distance：绿通道的差异比同量蓝差更值钱（这是 redmean 的重点）", () => {
  const dg = distance(128, 0, 128, 128, 60, 128);
  const db = distance(128, 0, 128, 128, 0, 188);
  // 绿权重固定 4，蓝权重 (2 + (255−rmean)/256) ≈ 2.5 —— 比值 1.6 上下
  assert.ok(dg > db * 1.5, `绿差应明显大于同量蓝差：${dg} vs ${db}`);
  assert.ok(dg < db * 2, "但也不能夸张到 2 倍以上");
});

test("distance：红权重随红均值变重、蓝权重随之变轻（对称的两头）", () => {
  const darkR = distance(0, 0, 0, 40, 0, 0);
  const brightR = distance(215, 0, 0, 255, 0, 0);
  assert.ok(brightR > darkR, `红差在亮处权重更大：${brightR} vs ${darkR}`);
  const darkB = distance(0, 0, 0, 0, 0, 40);
  const brightB = distance(255, 0, 0, 255, 0, 40);
  assert.ok(brightB < darkB, `蓝差在红均值高时权重更小：${brightB} vs ${darkB}`);
});

/* ---------------- 配对 ---------------- */

test("matchTiles：三格三色、素材同色 → 一对一选中", () => {
  const cells = new Float32Array([...RED, ...GREEN, ...BLUE]);
  const tiles = [BLUE, RED, GREEN];
  const pick = matchTiles(cells, tiles, { reuse: 1 });
  assert.equal(pick.length, 3);
  assert.equal(pick[0], 1, "红格该选红素材");
  assert.equal(pick[1], 2, "绿格该选绿素材");
  assert.equal(pick[2], 0, "蓝格该选蓝素材");
});

test("matchTiles：复用上限为 1 时每张只用一次", () => {
  const cells = new Float32Array([...RED, ...RED, ...RED]);
  const tiles = [RED, [200, 40, 40], [180, 60, 60]];
  const pick = matchTiles(cells, tiles, { reuse: 1 });
  const used = usageCount(pick, tiles.length);
  assert.deepEqual([...used], [1, 1, 1]);
  assert.equal(pick[0], 0, "最像的还是第 0 张");
});

test("matchTiles：素材用满之后退到用得最少的那张，不会留空", () => {
  const cells = new Float32Array([...RED, ...RED, ...RED, ...RED]);
  const tiles = [RED, [0, 0, 0]];
  const pick = matchTiles(cells, tiles, { reuse: 2 });
  assert.equal(pick.length, 4);
  const used = usageCount(pick, tiles.length);
  assert.equal(used[0], 2);
  assert.equal(used[1], 2, "两张各用满 2 次");
  assert.ok([...pick].every((v) => v >= 0), "不能出现 -1");
});

test("matchTiles：没有素材时返回全 0，不抛异常", () => {
  const pick = matchTiles(new Float32Array([...RED]), [], {});
  assert.equal(pick.length, 1);
  assert.equal(pick[0], 0);
});

test("matchTiles：random 也可复现 —— 同一个 seed 两次结果一样", () => {
  const cells = new Float32Array(Array.from({ length: 30 * 3 }, (_, i) => (i * 37) % 256));
  const tiles = Array.from({ length: 6 }, (_, i) => [i * 40, 255 - i * 40, 128]);
  const a = matchTiles(cells, tiles, { algo: "random", seed: 7, reuse: 99 });
  const b = matchTiles(cells, tiles, { algo: "random", seed: 7, reuse: 99 });
  assert.deepEqual([...a], [...b]);
});

test("matchTiles：random 用过不同 seed 会不一样（否则 seed 是假的）", () => {
  const cells = new Float32Array(Array.from({ length: 60 * 3 }, () => 128));
  const tiles = Array.from({ length: 8 }, () => [128, 128, 128]);
  const a = matchTiles(cells, tiles, { algo: "random", seed: 1, reuse: 99 });
  const b = matchTiles(cells, tiles, { algo: "random", seed: 99999, reuse: 99 });
  assert.notDeepEqual([...a], [...b]);
});

test("matchTiles：最接近模式比随机模式的总色差小（配对到底有没有用）", () => {
  const cells = new Float32Array(Array.from({ length: 64 * 3 }, (_, i) => (i % 3 === 0 ? 240 : 20)));
  const tiles = Array.from({ length: 8 }, (_, i) => [i * 30, i * 10, 255 - i * 30]);
  const closest = matchTiles(cells, tiles, { algo: "closest", reuse: 99 });
  const random = matchTiles(cells, tiles, { algo: "random", seed: 3, reuse: 99 });
  assert.ok(worstDelta(cells, tiles, closest) <= worstDelta(cells, tiles, random));
});

test("usageCount 加起来等于格子数", () => {
  const cells = new Float32Array(Array.from({ length: 12 * 3 }, (_, i) => i % 256));
  const tiles = Array.from({ length: 5 }, (_, i) => [i * 50, 0, 0]);
  const pick = matchTiles(cells, tiles, { reuse: 4 });
  const used = usageCount(pick, tiles.length);
  assert.equal([...used].reduce((a, b) => a + b, 0), 12);
});

/* ---------------- 画 ---------------- */

test("paintMosaic：每格画一次，坐标按格子序号走", () => {
  const tiles = [RED, BLUE].map((c) => ({ ...solidImage(100, 100, c), width: 100, height: 100 }));
  const plan = { cols: 3, rows: 2, tile: 20, width: 60, height: 40, assignment: new Int32Array([0, 1, 0, 1, 0, 1]) };
  const ctx = fakeCtx();
  const env = {
    tiles,
    drawImage: (c, src, sx, sy, sw, sh, x, y, w, h) => c.drawImage(src.width, sx, sy, sw, sh, x, y, w, h),
  };
  const out = paintMosaic(ctx, plan, { blend: 0 }, env);
  assert.equal(out.cells, 6);
  assert.equal(ctx.calls.drawImage.length, 6);
  assert.deepEqual(ctx.calls.drawImage.map((c) => [c[5], c[6]]), [[0, 0], [20, 0], [40, 0], [0, 20], [20, 20], [40, 20]]);
  for (const c of ctx.calls.drawImage) {
    assert.equal(c[7], 20, "每格宽 = 块尺寸");
    assert.equal(c[8], 20);
  }
});

test("paintMosaic：混回原图时按比例铺一次，并成对 save/restore", () => {
  const tiles = [{ width: 10, height: 10 }, { width: 10, height: 10 }];
  const target = { width: 60, height: 40 };
  const plan = { cols: 2, rows: 2, tile: 30, width: 60, height: 40, assignment: new Int32Array([0, 1, 0, 1]) };
  const ctx = fakeCtx();
  const env = { tiles, target, drawImage: (c, s) => c.drawImage(s) };
  paintMosaic(ctx, plan, { blend: 40 }, env);
  assert.equal(ctx.calls.drawImage.length, 5, "4 格 + 1 次原图");
  assert.equal(ctx.calls.save, 1);
  assert.equal(ctx.calls.restore, 1);
  assert.equal(ctx.calls.drawImage[4][0].width, 60, "最后一次画的是整幅原图");
});

test("paintMosaic：blend 为 0 时不画原图", () => {
  const tiles = [{ width: 10, height: 10 }];
  const plan = { cols: 1, rows: 1, tile: 10, width: 10, height: 10, assignment: new Int32Array([0]) };
  const ctx = fakeCtx();
  paintMosaic(ctx, plan, { blend: 0 }, { tiles, target: { width: 10, height: 10 }, drawImage: (c, s) => c.drawImage(s) });
  assert.equal(ctx.calls.drawImage.length, 1);
});

test("paintMosaic：素材下标越界时跳过那一格，不抛异常", () => {
  const plan = { cols: 2, rows: 1, tile: 10, width: 20, height: 10, assignment: new Int32Array([0, 9]) };
  const ctx = fakeCtx();
  const out = paintMosaic(ctx, plan, { blend: 0 }, { tiles: [{ width: 5, height: 5 }], drawImage: (c, s) => c.drawImage(s) });
  assert.equal(out.cells, 2);
  assert.equal(ctx.calls.drawImage.length, 1);
});

/* ---------------- 上限与性能 ---------------- */

test("格子数上限是个能对得上的常量", () => {
  assert.equal(MAX_CELLS, MAX_COLS * MAX_COLS);
  assert.ok(MAX_TILE >= MIN_TILE && MAX_REUSE > MIN_REUSE && MAX_COLS > MIN_COLS);
});

test("性能：200 张素材 × 48×32 格配对在 400 ms 内", () => {
  const cells = new Float32Array(Array.from({ length: 48 * 32 * 3 }, (_, i) => (i * 71) % 256));
  const tiles = Array.from({ length: 200 }, (_, i) => [i, (i * 7) % 256, 255 - i]);
  const t0 = performance.now();
  const pick = matchTiles(cells, tiles, { reuse: 4, algo: "closest" });
  const ms = performance.now() - t0;
  assert.equal(pick.length, 48 * 32);
  assert.ok(ms < 400, `${ms.toFixed(0)}ms 太慢`);
});

test("性能：切格 600×450 到 48×36 格在 120 ms 内", () => {
  // 夹具刻意做小：这一条要证明的是「每格一次线性扫描」，不是内存带宽。
  // 大图会跟同一批并跑的性能用例抢内存，把别人的预算挤爆（本仓已经踩过一次）。
  const img = halves(600, 450, RED, BLUE);
  const t0 = performance.now();
  const cells = cellAverages(img.data, 600, 450, 48, 36);
  const ms = performance.now() - t0;
  assert.equal(cells.length, 48 * 36 * 3);
  assert.ok(ms < 120, `${ms.toFixed(0)}ms 太慢`);
});

/* ---------------- 结构配对 ---------------- */

test("blocksOf：左黑右白 → 左边块全 0、右边块全 255", () => {
  const img = halves(40, 40, [0, 0, 0], [255, 255, 255]);
  const b = blocksOf(img.data, 40, 40);
  assert.equal(b.length, BLOCK_STRIDE);
  // 4×4 块：列 0、1 是黑的，列 2、3 是白的
  const at = (bx, by, ch) => b[(by * BLOCK_GRID + bx) * 3 + ch];
  assert.equal(at(0, 0, 0), 0);
  assert.equal(at(1, 3, 0), 0);
  assert.equal(at(2, 0, 0), 255);
  assert.equal(at(3, 3, 0), 255);
});

test("blocksOf：纯色图的每块都等于该色", () => {
  const img = solidImage(32, 32, [10, 20, 30]);
  const b = blocksOf(img.data, 32, 32);
  for (let i = 0; i < b.length; i += 3) {
    assert.equal(b[i], 10);
    assert.equal(b[i + 1], 20);
    assert.equal(b[i + 2], 30);
  }
});

test("blocksOf：尺寸除不尽时也正好铺满（不重不漏）", () => {
  const img = solidImage(13, 7, [90, 90, 90]);
  const b = blocksOf(img.data, 13, 7);
  for (let i = 0; i < b.length; i += 3) assert.equal(b[i], 90);
});

test("blockDistance：同一份签名是 0，不同结构大于 0", () => {
  const a = halves(40, 40, [0, 0, 0], [255, 255, 255]);
  const b = halves(40, 40, [255, 255, 255], [0, 0, 0]);
  const ba = blocksOf(a.data, 40, 40);
  const bb = blocksOf(b.data, 40, 40);
  assert.equal(blockDistance(ba, 0, ba, 0), 0);
  assert.ok(blockDistance(ba, 0, bb, 0) > 0);
});

test("结构配对分得开「平均色一样、结构相反」的两张素材", () => {
  // 素材 0：左白右黑；素材 1：左黑右白。两张平均色都是中灰。
  // 目标格：左黑右白 —— 结构上该选素材 1。
  const target = halves(64, 64, [0, 0, 0], [255, 255, 255]);
  const tile0 = halves(32, 32, [255, 255, 255], [0, 0, 0]);
  const tile1 = halves(32, 32, [0, 0, 0], [255, 255, 255]);

  const cells = cellAverages(target.data, 64, 64, 1, 1);
  const tiles = [tileSignature(tile0.data, 32, 32), tileSignature(tile1.data, 32, 32)];
  assert.ok(Math.abs(tiles[0][0] - tiles[1][0]) < 1, "两张平均色确实一样");

  // 只比平均色：并列，取下标小的 → 0（错的那个）
  assert.equal(matchTiles(cells, tiles, { reuse: 99 })[0], 0);

  // 比结构：应当选 1
  const cellB = cellBlocks(target.data, 64, 64, 1, 1);
  const tileB = new Float32Array([...blocksOf(tile0.data, 32, 32), ...blocksOf(tile1.data, 32, 32)]);
  const pick = matchTiles(cells, tiles, { reuse: 99, cellBlocks: cellB, tileBlocks: tileB, blockWeight: 1 });
  assert.equal(pick[0], 1);
});

test("blockWeight = 0 时退回纯平均色", () => {
  const target = halves(64, 64, [0, 0, 0], [255, 255, 255]);
  const tile0 = halves(32, 32, [255, 255, 255], [0, 0, 0]);
  const tile1 = halves(32, 32, [0, 0, 0], [255, 255, 255]);
  const cells = cellAverages(target.data, 64, 64, 1, 1);
  const tiles = [tileSignature(tile0.data, 32, 32), tileSignature(tile1.data, 32, 32)];
  const cellB = cellBlocks(target.data, 64, 64, 1, 1);
  const tileB = new Float32Array([...blocksOf(tile0.data, 32, 32), ...blocksOf(tile1.data, 32, 32)]);
  assert.equal(matchTiles(cells, tiles, { reuse: 99, cellBlocks: cellB, tileBlocks: tileB, blockWeight: 0 })[0], 0);
});

test("只给一半签名时按纯平均色走（不炸）", () => {
  const target = halves(64, 64, [0, 0, 0], [255, 255, 255]);
  const cells = cellAverages(target.data, 64, 64, 1, 1);
  const tiles = [[128, 128, 128]];
  const cellB = cellBlocks(target.data, 64, 64, 1, 1);
  assert.equal(matchTiles(cells, tiles, { cellBlocks: cellB })[0], 0);
  assert.equal(matchTiles(cells, tiles, { tileBlocks: cellB })[0], 0);
});

test("cellBlocks：每格的结构签名各归各位", () => {
  // 2×2 格：左上黑、右上白、左下白、右下黑
  const w = 40;
  const h = 40;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const v = (x < 20) !== (y < 20) ? 255 : 0;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  const per = BLOCK_STRIDE;
  const b = cellBlocks(data, w, h, 2, 2);
  assert.equal(b.length, 4 * per);
  const first = b[0];
  const second = b[per];
  const third = b[per * 2];
  const fourth = b[per * 3];
  assert.equal(first, 0, "左上格是黑的");
  assert.equal(second, 255, "右上格是白的");
  assert.equal(third, 255, "左下格是白的");
  assert.equal(fourth, 0, "右下格是黑的");
});

test("METRICS 两个选项都有中文名", () => {
  assert.equal(METRICS.length, 2);
  assert.deepEqual(METRICS.map(([k]) => k), ["color", "structure"]);
  for (const [, label] of METRICS) assert.ok(label.length > 0);
});

test("性能：结构配对 200 素材 × 1536 格在 600 ms 内", () => {
  const cells = new Float32Array(48 * 32 * 3).map((_, i) => (i * 13) % 256);
  const tiles = Array.from({ length: 200 }, (_, i) => [i, (i * 7) % 256, 255 - i]);
  const cellB = new Float32Array(48 * 32 * BLOCK_STRIDE).map((_, i) => (i * 17) % 256);
  const tileB = new Float32Array(200 * BLOCK_STRIDE).map((_, i) => (i * 29) % 256);
  const t0 = performance.now();
  const pick = matchTiles(cells, tiles, { reuse: 99, cellBlocks: cellB, tileBlocks: tileB, blockWeight: 1 });
  const ms = performance.now() - t0;
  assert.equal(pick.length, 48 * 32);
  assert.ok(ms < 600, `${ms.toFixed(0)}ms 太慢`);
});

import assert from "node:assert/strict";
import test from "node:test";

import {
  CHROME_ROW_DIFF,
  DEFAULT,
  MAX_CHROME,
  MAX_CROP,
  MIN_CHROME,
  MAX_OVERLAP,
  MIN_CONTENT,
  MIN_OVERLAP,
  MIN_PNR,
  MIN_SCORE,
  bandContent,
  bandCorr,
  chromeOf,
  detectChrome,
  findOverlap,
  rowDiffs,
  normalize,
  plan,
  seamDiff,
  signature,
  stitchShots,
} from "../src/core/longshot.js";

/** 造一张「每行一个颜色」的图：rowColor(y) 返回 [r,g,b] */
function makeShot(width, height, rowColor) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const [r, g, b] = rowColor(y);
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  return { data, width, height };
}

/** 有条纹的页面：亮度随行号锯齿变化，保证行签名不平 */
const stripes = (y) => {
  const v = (y * 7) % 200;
  return [v, 255 - v, (v * 3) % 255];
};

test("normalize：夹范围", () => {
  const a = normalize({ minOverlap: 0.001, maxOverlap: 2, cols: 4, tolerance: 999, cropTop: 9999 });
  assert.equal(a.minOverlap, MIN_OVERLAP);
  assert.equal(a.maxOverlap, MAX_OVERLAP);
  assert.equal(a.cols, 16);
  assert.equal(a.tolerance, 64);
  assert.equal(a.cropTop, MAX_CROP);
  assert.deepEqual(normalize(), { ...DEFAULT });
});

test("normalize：maxOverlap 不会低于 minOverlap+0.05", () => {
  const o = normalize({ minOverlap: 0.6, maxOverlap: 0.2 });
  assert.ok(o.maxOverlap >= 0.65);
});

test("signature：尺寸与分桶均值", () => {
  const shot = makeShot(16, 3, (y) => [y * 10, y * 10, y * 10]);
  const sig = signature(shot.data, 16, 3, 16);
  assert.equal(sig.length, 3 * 16);
  assert.equal(sig[0], 0);
  // 每行都是同一种颜色，所以这一行的 16 个桶应当一样
  assert.ok(Math.abs(sig[16] - 10) < 1e-6);
  assert.ok(Math.abs(sig[32] - 20) < 1e-6);
  assert.ok(Math.abs(sig[47] - 20) < 1e-6, "第 3 行最后一个桶 = 索引 47");
});

test("signature：一列亮的图，桶值跟着列走", () => {
  const w = 16;
  const h = 1;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let x = 0; x < w; x++) {
    const i = x * 4;
    const v = x < 8 ? 0 : 255;
    data[i] = v;
    data[i + 1] = v;
    data[i + 2] = v;
    data[i + 3] = 255;
  }
  const sig = signature(data, w, h, 16);
  assert.ok(sig[0] < 2);
  assert.ok(sig[15] > 250);
});

test("bandCorr：自己跟自己相关为 1", () => {
  const shot = makeShot(32, 40, stripes);
  const sig = signature(shot.data, 32, 40, 16);
  assert.ok(Math.abs(bandCorr(sig, 0, sig, 0, 40, 16) - 1) < 1e-6);
});

test("bandCorr：错开一行就掉下去", () => {
  const shot = makeShot(32, 40, stripes);
  const sig = signature(shot.data, 32, 40, 16);
  const same = bandCorr(sig, 10, sig, 10, 20, 16);
  const off = bandCorr(sig, 10, sig, 11, 20, 16);
  assert.ok(same > off, `${same} vs ${off}`);
});

test("bandContent：平带为 0，条纹带 > 下限", () => {
  const flat = makeShot(32, 20, () => [128, 128, 128]);
  const sigFlat = signature(flat.data, 32, 20, 16);
  assert.equal(bandContent(sigFlat, 0, 20, 16), 0);

  const stripesShot = makeShot(32, 40, stripes);
  const sig = signature(stripesShot.data, 32, 40, 16);
  assert.ok(bandContent(sig, 0, 40, 16) > MIN_CONTENT);
});

test("findOverlap：造一个已知重叠 12 行的第二张", () => {
  const hA = 60;
  const overlap = 12;
  const shotA = makeShot(32, hA, stripes);
  // B 的第 0 行 = A 的第 48 行
  const shotB = makeShot(32, 40, (y) => stripes(y + hA - overlap));
  const sigA = signature(shotA.data, 32, hA, 16);
  const sigB = signature(shotB.data, 32, 40, 16);
  const found = findOverlap(sigA, sigB, { hA, hB: 40, cols: 16, minOverlap: 0.1, maxOverlap: 0.9, cropTop: 0 });
  assert.ok(found, "应当找到重叠");
  assert.equal(found.dy, overlap);
  assert.ok(found.score > 0.99, String(found.score));
  assert.ok(found.pnr >= MIN_PNR, String(found.pnr));
  assert.ok(found.content >= MIN_CONTENT);
});

test("重复行有多个候选：容差内仍取误差最小者，误差相同则少裁", () => {
  const shot = makeShot(32, 120, y => stripes(y % 30));
  const sig = signature(shot.data, 32, 120, 16);
  const find = verify => findOverlap(sig, sig, {
    hA: 120, hB: 120, cols: 16, minOverlap: 0.1, maxOverlap: 0.9, verify,
  });
  assert.equal(find(dy => dy === 90 ? 0 : 1).dy, 90);
  assert.equal(find(dy => dy === 30 ? 1 : 0.5).dy, 60);
  assert.equal(find(() => 0).dy, 30);
});

test("findOverlap：verify 复核不过就换下一个候选", () => {
  const period = 30;
  const shot = makeShot(32, 120, (y) => stripes(y % period));
  const sig = signature(shot.data, 32, 120, 16);
  // 人为判 30 行不过、60 行过：应当拿到 60
  const found = findOverlap(sig, sig, {
    hA: 120,
    hB: 120,
    cols: 16,
    minOverlap: 0.1,
    maxOverlap: 0.9,
    verify: (dy) => (dy < 45 ? 999 : 0.5),
  });
  assert.ok(found);
  assert.equal(found.dy, 60);
  assert.equal(found.diff, 0.5);
});

test("findOverlap：verify 全不过时把最高分带回来（diff 超标）", () => {
  const period = 30;
  const shot = makeShot(32, 120, (y) => stripes(y % period));
  const sig = signature(shot.data, 32, 120, 16);
  const found = findOverlap(sig, sig, { hA: 120, hB: 120, cols: 16, minOverlap: 0.1, maxOverlap: 0.9, verify: () => 500 });
  assert.ok(found);
  assert.ok(found.diff > 24, String(found.diff));
  assert.ok(found.score > 0.99);
});

test("findOverlap：内容重复时取更小的位移（少删页面）", () => {
  // 每 30 行一模一样的图，60 / 90 行位移也能得满分 —— 应当报最小的那个
  const period = 30;
  const shot = makeShot(32, 120, (y) => stripes(y % period));
  const sig = signature(shot.data, 32, 120, 16);
  const found = findOverlap(sig, sig, { hA: 120, hB: 120, cols: 16, minOverlap: 0.1, maxOverlap: 0.9 });
  assert.ok(found);
  assert.equal(found.dy % period, 0, String(found.dy));
  assert.equal(found.dy, 30, "同等分里取最小的位移");
  assert.ok(found.score > 0.99);
});

test("findOverlap：cropTop 之后按裁过的起点找", () => {
  const hA = 60;
  const overlap = 12;
  const cropTop = 6;
  const shotA = makeShot(32, hA, stripes);
  // B 前 6 行是粘性导航条（跟页面内容无关），之后才是重叠段
  const shotB = makeShot(32, 46, (y) => (y < cropTop ? [255, 0, 0] : stripes(y - cropTop + hA - overlap)));
  const sigA = signature(shotA.data, 32, hA, 16);
  const sigB = signature(shotB.data, 32, 46, 16);
  const found = findOverlap(sigA, sigB, { hA, hB: 46, cols: 16, minOverlap: 0.1, maxOverlap: 0.9, cropTop });
  assert.ok(found);
  assert.equal(found.dy, overlap);
});

test("findOverlap：两张不相干的图给低分", () => {
  const a = makeShot(32, 40, (y) => [y * 6, 255 - y * 6, 90]);
  const b = makeShot(32, 40, (y) => [255 - y * 6, y * 6, 30]);
  const sigA = signature(a.data, 32, 40, 16);
  const sigB = signature(b.data, 32, 40, 16);
  const found = findOverlap(sigA, sigB, { hA: 40, hB: 40, cols: 16, minOverlap: 0.1, maxOverlap: 0.9 });
  assert.ok(!found || found.score < 0.99, "至少不能报 1.0");
});

test("findOverlap：范围不够就返回 null", () => {
  const s = makeShot(16, 10, stripes);
  const sig = signature(s.data, 16, 10, 16);
  assert.equal(findOverlap(sig, sig, { hA: 10, hB: 10, cols: 16, minOverlap: 0.9, maxOverlap: 0.95 }), null);
});

test("seamDiff：完全一样为 0，差一档为 1", () => {
  const a = makeShot(16, 20, () => [100, 100, 100]);
  const b = makeShot(16, 20, () => [101, 101, 101]);
  assert.equal(seamDiff(a.data, a.data, 16, 0, 0, 10), 0);
  assert.ok(Math.abs(seamDiff(a.data, b.data, 16, 0, 0, 10) - 1) < 1e-6);
});

test("plan：两张重叠 12 行、不裁顶", () => {
  const p = plan([{ width: 100, height: 60 }, { width: 100, height: 40 }], [12], { cropTop: 0 });
  assert.equal(p.width, 100);
  assert.equal(p.frames[0].y, 0);
  assert.equal(p.frames[0].h, 60);
  assert.equal(p.frames[1].y, 48);
  assert.equal(p.frames[1].h, 40);
  assert.equal(p.height, 88);
});

test("plan：cropTop 裁掉第二张顶部，输出高度跟着变", () => {
  const p = plan([{ width: 100, height: 60 }, { width: 100, height: 40 }], [12], { cropTop: 6 });
  assert.equal(p.frames[0].srcY, 0, "第一张不裁");
  assert.equal(p.frames[1].srcY, 6);
  assert.equal(p.frames[1].h, 34);
  assert.equal(p.height, 48 + 34);
});

test("plan：三张串联，位移累加", () => {
  const p = plan(
    [{ width: 10, height: 50 }, { width: 10, height: 50 }, { width: 10, height: 50 }],
    [10, 20],
    { cropTop: 0 },
  );
  assert.deepEqual(p.frames.map((f) => f.y), [0, 40, 70]);
  assert.equal(p.height, 120);
});

test("plan：重叠超过上一张高度时不会负高度", () => {
  const p = plan([{ width: 10, height: 30 }, { width: 10, height: 30 }], [999], { cropTop: 0 });
  assert.ok(p.frames[1].y >= p.frames[0].y);
  assert.ok(p.height >= 30);
});

test("plan：空列表", () => {
  const p = plan([], [], {});
  assert.deepEqual(p, { width: 0, height: 0, frames: [] });
});

test("stitchShots：两张真截图接起来，重叠行被吃掉", () => {
  const hA = 80;
  const overlap = 20;
  const a = makeShot(40, hA, stripes);
  const b = makeShot(40, 60, (y) => stripes(y + hA - overlap));
  const got = stitchShots([a, b], { cols: 16, minOverlap: 0.1 });
  assert.equal(got.failed, false, JSON.stringify(got));
  assert.deepEqual(got.overlaps, [overlap]);
  assert.equal(got.layout.height, hA + 60 - overlap);
  assert.equal(got.seams.length, 1);
  assert.equal(got.seams[0].diff, 0);
});

test("stitchShots：宽度不一致直接拒", () => {
  const a = makeShot(40, 30, stripes);
  const b = makeShot(41, 30, stripes);
  const got = stitchShots([a, b], {});
  assert.equal(got.failed, true);
  assert.equal(got.reason, "width");
});

test("stitchShots：纯白页面判 flat 而不是瞎接", () => {
  const a = makeShot(40, 60, () => [255, 255, 255]);
  const b = makeShot(40, 60, () => [255, 255, 255]);
  const got = stitchShots([a, b], { cols: 16 });
  assert.equal(got.failed, true);
  assert.equal(got.reason, "flat");
});

test("stitchShots：内容对不上判 diff", () => {
  const a = makeShot(40, 60, (y) => [y * 4, 255 - y * 4, 60]);
  const b = makeShot(40, 60, (y) => [255 - y * 3, y * 3, 200]);
  const got = stitchShots([a, b], { cols: 16 });
  assert.equal(got.failed, true);
  assert.ok(["diff", "weak"].includes(got.reason), got.reason);
});

test("stitchShots：一张图直接拒", () => {
  const got = stitchShots([makeShot(10, 10, stripes)], {});
  assert.equal(got.failed, true);
  assert.equal(got.reason, "need-two");
});

test("rowDiffs：同一张图全 0，差一档全 1", () => {
  const a = makeShot(32, 20, () => [90, 90, 90]);
  const b = makeShot(32, 20, () => [91, 91, 91]);
  const same = rowDiffs(a.data, a.data, 32, 20);
  assert.equal(same.length, 20);
  assert.equal(same[0], 0);
  const off = rowDiffs(a.data, b.data, 32, 20);
  assert.ok(Math.abs(off[7] - 1) < 1e-6, String(off[7]));
});

/** 顶部 nav 行固定、下面内容各不相同的两张 */
function withChrome(navRows, offsetY, seed = 0) {
  const hash = (n) => {
    let h = Math.imul(n + seed + 0x9e37, 0x85ebca6b) >>> 0;
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35) >>> 0;
    h ^= h >>> 16;
    return h >>> 0;
  };
  const W = 40;
  const H = 200;
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    const inNav = y < navRows;
    const h = inNav ? hash(9999) : hash(y + offsetY);
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      data[i] = (h + x) & 255;
      data[i + 1] = (h >>> 8) & 255;
      data[i + 2] = (h >>> 16) & 255;
      data[i + 3] = 255;
    }
  }
  return { data, width: W, height: H };
}

test("chromeOf：认得出顶部 40 行的固定栏", () => {
  const a = withChrome(40, 0, 1);
  const b = withChrome(40, 160, 1);
  const got = chromeOf(a.data, b.data, a.width, 200);
  assert.equal(got.height, 40);
  assert.ok(got.steady >= 2);
});

test("chromeOf：固定栏高度为 0 时判不出", () => {
  const a = withChrome(0, 0, 2);
  const b = withChrome(0, 160, 2);
  assert.equal(chromeOf(a.data, b.data, a.width, 200).height, 0);
});

test("chromeOf：太矮的不建议（少于 MIN_CHROME）", () => {
  const a = withChrome(MIN_CHROME - 4, 0, 3);
  const b = withChrome(MIN_CHROME - 4, 160, 3);
  assert.equal(chromeOf(a.data, b.data, a.width, 200).height, 0);
});

test("chromeOf：整张都一样时不认（那是重叠不是固定栏）", () => {
  const a = withChrome(0, 0, 4);
  const same = { ...a };
  assert.equal(chromeOf(a.data, same.data, a.width, 200).height, 0);
});

test("chromeOf：上限 MAX_CHROME", () => {
  const a = withChrome(MAX_CHROME + 80, 0, 5);
  const b = withChrome(MAX_CHROME + 80, 160, 5);
  const got = chromeOf(a.data, b.data, a.width, 400);
  assert.ok(got.height <= MAX_CHROME);
});

test("detectChrome：三张一致 → 建议 40", () => {
  const shots = [withChrome(40, 0, 6), withChrome(40, 160, 6), withChrome(40, 320, 6)];
  const got = detectChrome(shots);
  assert.equal(got.height, 40);
  assert.equal(got.votes, 2);
  assert.equal(got.pairs, 2);
  assert.deepEqual(got.heights, [40, 40]);
});

test("detectChrome：只有一对不给建议", () => {
  const got = detectChrome([withChrome(40, 0, 7), withChrome(40, 160, 7)]);
  assert.equal(got.height, 0);
  assert.equal(got.pairs, 1);
});

test("detectChrome：三对里只有一对像固定栏 → 不认", () => {
  const shots = [
    withChrome(40, 0, 8),
    withChrome(40, 160, 8),
    withChrome(0, 320, 8),
    withChrome(0, 480, 8),
  ];
  const got = detectChrome(shots);
  assert.equal(got.heights[0], 40);
  assert.equal(got.heights[1], 0);
  assert.equal(got.height, 0, "1/3 不够 60%");
});

test("detectChrome：宽度不一致的相邻对跳过", () => {
  const a = withChrome(40, 0, 9);
  const b = withChrome(40, 160, 9);
  b.width = a.width + 4;
  const c = withChrome(40, 320, 9);
  // 夹在中间那张宽度不一样，两边两对都跳过 —— 没有一对可算
  const got = detectChrome([a, b, c]);
  assert.equal(got.pairs, 0);
  assert.deepEqual(got.heights, []);
  assert.equal(got.height, 0);
});

test("detectChrome：少于两张直接空", () => {
  assert.deepEqual(detectChrome([withChrome(40, 0, 1)]), { height: 0, votes: 0, pairs: 0, heights: [] });
  assert.deepEqual(detectChrome(null), { height: 0, votes: 0, pairs: 0, heights: [] });
});

test("信号：阈值常量自洽", () => {
  assert.ok(CHROME_ROW_DIFF > 0);
  assert.ok(MIN_CHROME < MAX_CHROME);
});

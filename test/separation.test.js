import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT,
  PLATES,
  SPOTS,
  VIEWS,
  applySeparation,
  isIdentity,
  normalize,
  paintAll,
  paintPlate,
  plateOf,
  separate,
  spotOf,
} from "../src/core/separation.js";

const W = 64;
const H = 48;

function solid(r, g, b, w = W, h = H) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    const j = i * 4;
    d[j] = r;
    d[j + 1] = g;
    d[j + 2] = b;
    d[j + 3] = 255;
  }
  return d;
}

function quarterImage() {
  const d = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const j = (y * W + x) * 4;
      d[j] = x < 21 ? 255 : x < 42 ? 0 : 128;
      d[j + 1] = y < 16 ? 255 : y < 32 ? 0 : 128;
      d[j + 2] = (x + y) % 2 ? 0 : 255;
      d[j + 3] = 255;
    }
  }
  return d;
}

const ON = { ...DEFAULT, amount: 100 };

test("默认不动：amount 0 是恒等", () => {
  assert.equal(DEFAULT.amount, 0);
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity({ amount: 50 }), false);
  // 分色是「只读」的：它不改 data，所以 amount=0 时更不该有任何副作用
  const img = quarterImage();
  const copy = img.slice();
  separate(img, W, H, DEFAULT);
  for (let i = 0; i < img.length; i += 1) assert.equal(img[i], copy[i], `第 ${i} 字节被改了`);
});

test("纯白不出墨，纯黑只出 K（GCR 满时分色最干净）", () => {
  // 这是分色的定义：白是纸，纸不该有墨
  const w = separate(solid(255, 255, 255), W, H, { ...ON, gcr: 100 });
  for (const k of ["c", "m", "y", "k"]) {
    assert.ok(w.coverage[k] < 1e-6, `纯白在 ${k} 版上有墨：${w.coverage[k]}`);
  }
  assert.equal(w.total, 0);

  // 纯黑：GCR=100 时全归黑版，青品黄为 0
  const b = separate(solid(0, 0, 0), W, H, { ...ON, gcr: 100 });
  assert.ok(b.coverage.k > 0.99, `纯黑的黑版只有 ${b.coverage.k}`);
  assert.ok(b.coverage.c < 1e-6, `纯黑在青版上还有 ${b.coverage.c}`);
  assert.ok(b.coverage.m < 1e-6, `纯黑在品红版上还有 ${b.coverage.m}`);
  assert.ok(b.coverage.y < 1e-6, `纯黑在黄版上还有 ${b.coverage.y}`);
});

test("GCR 越大，黑版越重、青品黄越轻（双向单调）", () => {
  // GCR 是「用多少黑墨换掉等量的青品黄」，这条关系是整个工具的核心
  const img = quarterImage();
  let prevK = -1;
  let prevC = Infinity;
  for (const gcr of [0, 25, 50, 75, 100]) {
    const r = separate(img, W, H, { ...ON, gcr });
    assert.ok(r.coverage.k > prevK - 1e-9, `gcr=${gcr} 的黑版反而变轻了`);
    assert.ok(r.coverage.c < prevC + 1e-9, `gcr=${gcr} 的背版反而变重了`);
    prevK = r.coverage.k;
    prevC = r.coverage.c;
  }
  // gcr=0 时黑版必须是 0（一点黑墨都不用）
  const zero = separate(img, W, H, { ...ON, gcr: 0 });
  assert.ok(zero.coverage.k < 1e-6, `gcr=0 却出了黑墨：${zero.coverage.k}`);
});

test("四块版都是 0–1 的浓度，不是颜色", () => {
  const r = separate(quarterImage(), W, H, ON);
  for (const key of ["c", "m", "y", "k"]) {
    const p = r.plates[key];
    assert.ok(p instanceof Float32Array, `${key} 不是 Float32Array`);
    assert.equal(p.length, W * H);
    let mn = Infinity;
    let mx = -Infinity;
    for (let i = 0; i < p.length; i += 1) {
      if (p[i] < mn) mn = p[i];
      if (p[i] > mx) mx = p[i];
      assert.ok(p[i] >= 0 && p[i] <= 1, `${key}[${i}] = ${p[i]} 越界`);
    }
    assert.ok(mx > mn, `${key} 版是一块常数 ${mn}，没分开`);
  }
});

test("油墨上限真的夹住了总墨量", () => {
  // 夹具要用**深灰**：中灰 (90,90,90) 在 gcr=0 时四色加起来才 194%，
  // 200% 和 300% 两个上限都不触发，看上去「上限没用」——那是夹具选错了，不是上限坏了。
  // 深灰 (40,40,40) 在 gcr=0 时是 253%，200% 才会真的夹到。
  const img = solid(40, 40, 40);
  const total = (r) => (r.coverage.c + r.coverage.m + r.coverage.y + r.coverage.k) * 100;

  const wide = separate(img, W, H, { ...ON, gcr: 0, ink: 400, density: 100 });
  assert.ok(total(wide) > 240, `深灰的总墨量只有 ${total(wide).toFixed(1)}%，夹具不够深`);

  for (const ink of [300, 200, 150]) {
    const r = separate(img, W, H, { ...ON, gcr: 0, ink, density: 100 });
    assert.ok(total(r) <= ink + 0.5, `上限 ${ink}% 却出了 ${total(r).toFixed(1)}% 的墨`);
  }

  // 上限一路收紧，总墨量必须单调下降
  let prev = Infinity;
  for (const ink of [400, 300, 200, 150]) {
    const t = total(separate(img, W, H, { ...ON, gcr: 0, ink, density: 100 }));
    assert.ok(t <= prev + 0.5, `上限 ${ink}% 时墨量反而涨了`);
    prev = t;
  }
});

test("浓度滑杆线性放大，且夹在 1 以内", () => {
  const img = quarterImage();
  const a = separate(img, W, H, { ...ON, density: 50 });
  const b = separate(img, W, H, { ...ON, density: 100 });
  for (const key of ["c", "m", "y", "k"]) {
    if (a.coverage[key] > 1e-6 && b.coverage[key] < 0.99) {
      const ratio = b.coverage[key] / a.coverage[key];
      assert.ok(ratio > 1.75 && ratio < 2.05, `${key} 浓度翻倍后比值是 ${ratio.toFixed(3)}`);
    }
  }
  // 200% 浓度也不许超过 1
  const hot = separate(img, W, H, { ...ON, density: 200 });
  for (const key of ["c", "m", "y", "k"]) {
    for (let i = 0; i < hot.plates[key].length; i += 1) {
      assert.ok(hot.plates[key][i] <= 1, `${key}[${i}] = ${hot.plates[key][i]} 超过 1`);
    }
  }
});

test("专色版按「离专色多远」出浓度，纯专色区满墨", () => {
  // 选一块版位置上专色；正红 185 的色块该在专色版上是满墨
  const red = SPOTS.find((s) => s.key === "pantone185");
  const img = solid(red.rgb[0], red.rgb[1], red.rgb[2]);
  const r = separate(img, W, H, { ...ON, spot: "pantone185" });
  assert.ok(r.plates.spot, "选专色后该多出一块 spot 版");
  assert.ok(r.coverage.spot > 0.99, `正红块在专色版上只有 ${r.coverage.spot}`);

  // 换成别的专色，同一块的颜色距离远，浓度该低
  const r2 = separate(img, W, H, { ...ON, spot: "pantone300" });
  assert.ok(r2.coverage.spot < 0.5, `正红块在蓝版上浓度 ${r2.coverage.spot} 太高`);

  // 不选专色就没有 spot 版
  const r3 = separate(img, W, H, { ...ON, spot: "none" });
  assert.equal(r3.plates.spot, undefined);
});

test("透明像素跳过：不参与分色也不参与统计", () => {
  const d = new Uint8ClampedArray(W * H * 4); // 全透明
  const r = separate(d, W, H, ON);
  for (const key of ["c", "m", "y", "k"]) {
    for (let i = 0; i < r.plates[key].length; i += 1) {
      assert.equal(r.plates[key][i], 0, `${key}[${i}] 不该有墨`);
    }
  }
  // total 曾经是 NaN：live===0 时 coverage 是空对象，undefined 相加即 NaN
  assert.ok(!Number.isNaN(r.total), "全透明图的 total 是 NaN");
  assert.equal(r.total, 0);
  assert.deepEqual(r.coverage, {});

  // 一半透明一半纯黑：统计只算不透明那一半，所以 K 该是满的
  const half = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i += 1) {
    if (i >= (W * H) / 2) half[i * 4 + 3] = 255;
  }
  const rh = separate(half, W, H, { ...ON, gcr: 100 });
  assert.ok(rh.coverage.k > 0.99, `一半纯黑的 K 是 ${rh.coverage.k}，统计把透明像素算进去了`);
});

test("paintPlate 正相从纸色到墨色，反相是浓度的补", () => {
  const r = separate(quarterImage(), W, H, ON);
  const pos = paintPlate(r.plates.k, W, H, { ...ON, invert: false });
  const neg = paintPlate(r.plates.k, W, H, { ...ON, invert: true });

  // 反相不是「纸色取反」：纸色是白的时候那么写会退化成常数 255（真踩过）
  const posSet = new Set();
  const negSet = new Set();
  for (let i = 0; i < W * H; i += 1) {
    posSet.add(pos[i * 4]);
    negSet.add(neg[i * 4]);
  }
  assert.ok(posSet.size > 1, `正相只有 ${posSet.size} 种取值`);
  assert.ok(negSet.size > 1, `反相只有 ${negSet.size} 种取值 —— 退化成常数了`);

  // 同一点上，正相越暗（墨多），反相越亮。
  // 比**亮度**而不是比单通道：墨色 [35,31,32] 与纸色 [255,255,255] 的 R 通道
  // 在某些浓度档上会交叉，只看 R 会得出「方向反了」的假结论。
  const lum = (b, i) => 0.299 * b[i] + 0.587 * b[i + 1] + 0.114 * b[i + 2];
  const seen = new Map();
  for (let i = 0; i < W * H; i += 1) {
    const t = r.plates.k[i];
    if (t > 0.98 || t < 0.02) continue;
    const key = t.toFixed(3);
    if (!seen.has(key)) seen.set(key, { pos: lum(pos, i * 4), neg: lum(neg, i * 4) });
  }
  assert.ok(seen.size >= 2, `只有 ${seen.size} 个浓度档，样本太少`);
  // 正相随浓度单调递减、反相单调递增 —— 两条方向相反的曲线
  const rows = [...seen.entries()].sort((a, b) => Number(a[0]) - Number(b[0]));
  for (let i = 1; i < rows.length; i += 1) {
    assert.ok(rows[i][1].pos < rows[i - 1][1].pos + 0.5, "正相没有随浓度变暗");
    assert.ok(rows[i][1].neg > rows[i - 1][1].neg - 0.5, "反相没有随浓度变亮");
  }
  // 端点：墨满时正相是墨色、反相是纸色
  const black = solid(0, 0, 0);
  const rb = separate(black, W, H, { ...ON, gcr: 100 });
  const pb = paintPlate(rb.plates.k, W, H, { ...ON, invert: false });
  const nb = paintPlate(rb.plates.k, W, H, { ...ON, invert: true });
  assert.ok(lum(pb, 0) < 60, `墨满时正相亮度 ${lum(pb, 0).toFixed(0)} 不够暗`);
  assert.ok(lum(nb, 0) > 245, `墨满时反相亮度 ${lum(nb, 0).toFixed(0)} 不够亮`);
});

test("加网点后版上出现周期结构", () => {
  const r = separate(solid(128, 128, 128), W, H, ON);
  const flat = paintPlate(r.plates.k, W, H, { ...ON, dots: 0 });
  const dotted = paintPlate(r.plates.k, W, H, { ...ON, dots: 100, cell: 4 });

  const uniq = (buf) => {
    const s = new Set();
    for (let i = 0; i < W * H; i += 1) s.add(buf[i * 4]);
    return s;
  };
  assert.equal(uniq(flat).size, 1, "连续调的中灰版该是一块常数");
  assert.ok(uniq(dotted).size >= 2, `加网点后只有 ${uniq(dotted).size} 种取值，网点没出来`);

  // 网点覆盖的暗像素占比该接近浓度（一半）
  let darkPx = 0;
  for (let i = 0; i < W * H; i += 1) if (dotted[i * 4] < 140) darkPx += 1;
  const share = darkPx / (W * H);
  assert.ok(share > 0.1 && share < 0.9, `网点覆盖率 ${share.toFixed(2)} 不合理`);
});

test("四版并排：宽度是单版 1/4，能贴满不留空", () => {
  const r = separate(quarterImage(), W, H, ON);
  for (const w of [W, 13, 17, 7]) {
    const img = new Uint8ClampedArray(w * 8 * 4).fill(200);
    for (let i = 3; i < img.length; i += 4) img[i] = 255;
    const rr = separate(img, w, 8, ON);
    const all = paintAll(rr.plates, w, 8, ON);
    const cellW = Math.max(1, Math.floor(w / 4));
    assert.equal(all.length, cellW * 4 * 8 * 4, `w=${w} 的并排缓冲长度不对`);
    // 每个像素都该被写过（alpha 都是 255）
    for (let i = 0; i < cellW * 4 * 8; i += 1) {
      assert.equal(all[i * 4 + 3], 255, `w=${w} 第 ${i} 个像素没被写到`);
    }
  }
  // 4 块版各不相同（不然并排就没意义了）
  const cellW = Math.max(1, Math.floor(W / 4));
  assert.ok(cellW >= 2);
  const all = paintAll(r.plates, W, H, ON);
  const slice = (pi) => {
    const out = [];
    for (let y = 0; y < H; y += 1) for (let x = 0; x < cellW; x += 1) out.push(all[(y * cellW * 4 + pi * cellW + x) * 4]);
    return out;
  };
  const sumOf = (a) => a.reduce((s, v) => s + v, 0);
  const sums = [0, 1, 2, 3].map((pi) => sumOf(slice(pi)));
  assert.equal(new Set(sums).size, 4, `四块版的并排结果有两块一样：${sums.join(",")}`);
});

test("normalize 夹住越界值，非法枚举回落默认", () => {
  const n = normalize({ gcr: 999, ink: -5, dots: 500, cell: 1, plate: "x", spot: "y", paper: "红色", density: 900 });
  assert.equal(n.gcr, 100);
  assert.equal(n.ink, 100);
  assert.equal(n.dots, 100);
  assert.equal(n.cell, 2);
  assert.equal(n.plate, DEFAULT.plate);
  assert.equal(n.spot, DEFAULT.spot);
  assert.equal(n.paper, DEFAULT.paper);
  assert.equal(n.density, 200);
  assert.equal(normalize(null).plate, DEFAULT.plate);
  assert.equal(normalize({}).gcr, DEFAULT.gcr);
  assert.equal(normalize({ plate: "spot" }).plate, DEFAULT.plate, "spot 不是版名，该回落");
});

test("枚举表齐全：四块版、专色、视图都有标签和网角", () => {
  assert.equal(PLATES.length, 4);
  for (const p of PLATES) {
    assert.ok(p.key && p.label && p.ink, `${p.key} 缺字段`);
    assert.equal(p.ink.length, 3);
    assert.ok(p.angle >= 0 && p.angle < 180, `${p.key} 网角越界`);
  }
  // 四块版的网角必须互不相同：同角叠印会出龟纹
  assert.equal(new Set(PLATES.map((p) => p.angle)).size, 4, "四块版有重复网角");
  assert.ok(SPOTS.length >= 5);
  for (const s of SPOTS) {
    assert.ok(s.key && s.label && s.rgb, `${s.key} 缺字段`);
    assert.equal(s.rgb.length, 3);
  }
  assert.equal(VIEWS.length, 2);
  assert.equal(plateOf("c").label, "青 C");
  assert.equal(plateOf("不存在").key, PLATES[3].key, "未知版名回落黑版");
  assert.equal(spotOf("不存在").key, SPOTS[0].key);
});

test("退化输入不炸", () => {
  assert.equal(separate(null, W, H, ON).total, 0);
  assert.equal(separate(new Uint8ClampedArray(0), 0, 0, ON).total, 0);
  assert.equal(separate(new Uint8ClampedArray(10), W, H, ON).total, 0);
  const tiny = new Uint8ClampedArray(4);
  tiny[3] = 255;
  const r = separate(tiny, 1, 1, ON);
  assert.ok(r.plates.k);
  assert.equal(r.plates.k.length, 1);
  // 参数全垃圾
  const r2 = separate(quarterImage(), W, H, { amount: "x", gcr: null, ink: {}, plate: 7, spot: [] });
  assert.ok(r2.total >= 0);
  // paintPlate 拿到不匹配的版
  const bad = paintPlate(new Float32Array(4), W, H, ON);
  assert.equal(bad.length, W * H * 4);
});

test("applySeparation：就地写回，amount 0 不动，输出尺寸不变", () => {
  // 这一层是接进像素链的入口，必须自己负责写回 ——
  // separate() 是只读的，缺了这一层就会出现「参数变了但画面没动」。
  const a = quarterImage();
  const copy = a.slice();
  const r0 = applySeparation(a, W, H, DEFAULT);
  assert.equal(r0.touched, 0);
  for (let i = 0; i < a.length; i += 1) assert.equal(a[i], copy[i], `amount=0 却改了第 ${i} 字节`);

  const b = quarterImage();
  const rb = applySeparation(b, W, H, { ...ON, plate: "k" });
  assert.equal(rb.touched, W * H);
  assert.ok(rb.total > 0);
  assert.equal(b.length, W * H * 4, "输出尺寸变了");
  // 真的换了内容。按**像素**算而不是按字节：
  // K 版是「纸色 → 墨色」，原图里本来就是白色的位置浓度接近 0，改完看着没变 ——
  // 那是正确行为，拿字节数占比当判据会误判成「没写回」。
  let changedPx = 0;
  for (let i = 0; i < W * H; i += 1) {
    const j = i * 4;
    if (b[j] !== copy[j] || b[j + 1] !== copy[j + 1] || b[j + 2] !== copy[j + 2]) changedPx += 1;
  }
  assert.ok(changedPx > W * H * 0.3, `只改了 ${changedPx} / ${W * H} 个像素`);

  // 换一块版，结果必须不同
  const c = quarterImage();
  applySeparation(c, W, H, { ...ON, plate: "m" });
  let diffCM = 0;
  for (let i = 0; i < c.length; i += 1) if (c[i] !== b[i]) diffCM += 1;
  assert.ok(diffCM > 0, "K 版和 M 版画出来一样");
});

test("applySeparation 四版并排：四段互不相同，尺寸不变", () => {
  const d = quarterImage();
  const r = applySeparation(d, W, H, { ...ON, view: "all" });
  assert.equal(r.touched, W * H);
  assert.equal(d.length, W * H * 4);

  const cw = Math.floor(W / 4);
  assert.ok(cw >= 2);
  const sums = [0, 1, 2, 3].map((pi) => {
    let s = 0;
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        if (Math.floor(x / cw) === pi) s += d[(y * W + x) * 4];
      }
    }
    return s;
  });
  assert.equal(new Set(sums).size, 4, `四段里有相同的：${sums.join(",")}`);
});

test("性能：1200×900 分色 + 画一块版在 1.5 秒内", () => {
  const big = new Uint8ClampedArray(1200 * 900 * 4);
  for (let i = 0; i < big.length; i += 4) {
    big[i] = (i >> 2) & 255;
    big[i + 1] = (i >> 4) & 255;
    big[i + 2] = (i >> 6) & 255;
    big[i + 3] = 255;
  }
  const t0 = Date.now();
  const r = separate(big, 1200, 900, { ...ON, spot: "pantone185" });
  const paintPlateMs = Date.now();
  paintPlate(r.plates.k, 1200, 900, { ...ON, dots: 60 });
  const ms = Date.now() - t0;
  assert.ok(r.total > 0);
  assert.ok(ms < 1500, `1200×900 花了 ${ms}ms（分色 ${paintPlateMs - t0}ms）`);
});

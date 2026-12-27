import assert from "node:assert/strict";
import test from "node:test";
import { CANVASES, DEFAULT, canvasOf, dryBrush, isIdentity, normalize } from "../src/core/drybrush.js";

// 一张有横向渐变 + 两处正弦起伏的彩图：既有大块色，也有细节，够判「拖没拖」。
function photo(w, h) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const u = x / w;
      const v = y / h;
      d[i] = Math.round(70 + 150 * u + 40 * Math.sin(v * 7));
      d[i + 1] = Math.round(90 + 110 * v + 30 * Math.sin(u * 5));
      d[i + 2] = Math.round(120 + 90 * (1 - u * v));
      d[i + 3] = 255;
    }
  }
  return d;
}

// 纯平涂：没有纹理，用来测「拖」本身。
function flat(w, h, r = 120, g = 90, b = 60) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    d[i * 4] = r;
    d[i * 4 + 1] = g;
    d[i * 4 + 2] = b;
    d[i * 4 + 3] = 255;
  }
  return d;
}

// 左黑右白：沿 x 方向拖的话，黑白交界会被拉成一条斜的过渡带。
function step(w, h) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const v = x < w / 2 ? 30 : 225;
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
      d[i + 3] = 255;
    }
  }
  return d;
}

function signature(data) {
  let h = 2166136261;
  for (let i = 0; i < data.length; i += 7) {
    h ^= data[i];
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const luma = (d, w, x, y) => {
  const j = (y * w + x) * 4;
  return d[j] * 0.299 + d[j + 1] * 0.587 + d[j + 2] * 0.114;
};

test("默认不动：amount = 0 时一个字节都不改，isIdentity 为真", () => {
  assert.equal(DEFAULT.amount, 0, "默认强度必须是 0");
  assert.equal(isIdentity(DEFAULT), true);
  const d = photo(80, 60);
  const before = signature(d);
  const r = dryBrush(d, 80, 60, DEFAULT);
  assert.equal(signature(d), before, "默认参数下像素必须原样");
  assert.equal(r.touched, 0);
  assert.equal(r.coverage, 0);
});

test("normalize 夹住越界值并给出合法默认", () => {
  const n = normalize({ amount: 500, angle: 999, length: -10, dry: 400, canvas: "nope", seed: -3 });
  assert.equal(n.amount, 100);
  assert.equal(n.length, 2, "length 下限夹到 2");
  assert.equal(n.dry, 100);
  assert.equal(n.canvas, DEFAULT.canvas, "未知画布色退回默认");
  assert.ok(n.angle >= 0 && n.angle < 180, `角度必须落进 [0,180)：${n.angle}`);
  assert.equal(normalize(null).amount, DEFAULT.amount);
  assert.equal(normalize({ amount: "x" }).amount, DEFAULT.amount, "非数字退回默认");
});

test("干刷真的改了图，但不动 alpha", () => {
  const W = 120;
  const H = 90;
  const d = photo(W, H);
  const before = signature(d);
  const r = dryBrush(d, W, H, { ...DEFAULT, amount: 100 });
  assert.notEqual(signature(d), before, "强度拉满必须有变化");
  assert.equal(r.touched, W * H, "每个不透明像素都要过一遍");
  for (let i = 3; i < d.length; i += 4) {
    assert.equal(d[i], 255, "alpha 必须保持");
  }
});

test("湿的时候颜料连成片，干的时候断开露画布", () => {
  const W = 160;
  const H = 120;
  const cover = [0, 25, 50, 75, 100].map((dry) => {
    const d = photo(W, H);
    return dryBrush(d, W, H, { ...DEFAULT, amount: 100, dry, load: 80 }).coverage;
  });
  for (let i = 1; i < cover.length; i += 1) {
    assert.ok(
      cover[i] < cover[i - 1] + 0.01,
      `干度变大覆盖该变小：${cover[i - 1].toFixed(3)} → ${cover[i].toFixed(3)}`,
    );
  }
  assert.ok(cover[0] > 0.6, `最湿的一档应该基本连成片：${cover[0].toFixed(3)}`);
  // 最干的一档不是 0：再干的笔也会在最厚的那几根笔毛脊上留下几道。
  // 实测 dry=100 时 coverage ≈ 0.05，这个数是合理的，不硬压到 0。
  assert.ok(cover[4] < 0.10, `最干的一档该基本全露画布：${cover[4].toFixed(3)}`);
  // 首尾必须拉开一个数量级
  assert.ok(cover[0] > cover[4] * 8, `首尾覆盖要拉开一个数量级：${cover[0].toFixed(3)} vs ${cover[4].toFixed(3)}`);
});

test("露出的是画布色，不是原图也不是透明", () => {
  const W = 140;
  const H = 110;
  // 原图是纯红，画布选牛皮（176,146,108）。露画布的地方必须往牛皮走。
  const d = flat(W, H, 220, 20, 20);
  dryBrush(d, W, H, { ...DEFAULT, amount: 100, dry: 96, load: 30, canvas: "kraft", grain: 0 });
  const kraft = canvasOf("kraft");
  let canvasLike = 0;
  for (let i = 0; i < W * H; i++) {
    const j = i * 4;
    if (
      Math.abs(d[j] - kraft[0]) < 26 &&
      Math.abs(d[j + 1] - kraft[1]) < 26 &&
      Math.abs(d[j + 2] - kraft[2]) < 26
    ) {
      canvasLike += 1;
    }
  }
  // 很干的时候大部分地方应该已经是画布色
  assert.ok(canvasLike > W * H * 0.5, `该有大半是画布色，实际 ${(canvasLike / (W * H)).toFixed(3)}`);
});

test("四个画布色都能选，且换色真的换颜色", () => {
  assert.equal(CANVASES.length, 4);
  const sums = CANVASES.map(([key]) => {
    const d = flat(100, 80, 200, 60, 60);
    dryBrush(d, 100, 80, { ...DEFAULT, amount: 100, dry: 95, load: 25, canvas: key });
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += d[i] * 3 + d[i + 1] * 5 + d[i + 2] * 7;
    return s;
  });
  assert.equal(new Set(sums).size, 4, "四个画布色必须给出四张不同的图");
  assert.equal(canvasOf("white")[0], 246);
  assert.deepEqual(canvasOf("不存在"), canvasOf(DEFAULT.canvas));
});

test("沿笔触方向拖平了颜色：各向异性明显小于 1", () => {
  const W = 200;
  const H = 160;
  // 各向同性的纹理（棋盘）。拖过之后，沿笔触方向的相邻差应该变小。
  const d = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const v = ((x >> 2) + (y >> 2)) % 2 === 0 ? 30 : 225;
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
      d[i + 3] = 255;
    }
  }
  const r = dryBrush(d, W, H, { ...DEFAULT, amount: 100, angle: 0, dry: 25, load: 80 });
  assert.ok(r.anisotropy > 0 && r.anisotropy < 0.85, `角度 0° 时该明显各向异性：${r.anisotropy.toFixed(3)}`);
});

test("换角度换出不同的条纹方向", () => {
  const W = 200;
  const H = 160;
  const read = (angle) => {
    const d = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        const v = ((x >> 2) + (y >> 2)) % 2 === 0 ? 30 : 225;
        d[i] = v;
        d[i + 1] = v;
        d[i + 2] = v;
        d[i + 3] = 255;
      }
    }
    const r = dryBrush(d, W, H, { ...DEFAULT, amount: 100, angle, dry: 25, load: 80 });
    return { sig: signature(d), aniso: r.anisotropy };
  };
  const a0 = read(0);
  const a90 = read(90);
  const a45 = read(45);
  assert.notEqual(a0.sig, a90.sig, "0° 和 90° 必须给出不同的图");
  assert.notEqual(a0.sig, a45.sig);
  assert.notEqual(a90.sig, a45.sig);
  // 0° 与 90° 应该是一对：都是沿网格轴拖，各向异性程度接近
  assert.ok(Math.abs(a0.aniso - a90.aniso) < 0.25, `0° 与 90° 的拖拽程度该接近：${a0.aniso.toFixed(3)} vs ${a90.aniso.toFixed(3)}`);
});

test("笔毛越密，条纹越细、方向感越强", () => {
  const W = 200;
  const H = 160;
  const aniso = [0, 25, 50, 75, 100].map((bristle) => {
    const d = photo(W, H);
    return dryBrush(d, W, H, { ...DEFAULT, amount: 100, angle: 0, bristle, dry: 40, load: 80 }).anisotropy;
  });
  // bristle 管的是条纹的细度，不是覆盖率：脊越密，沿方向拖出的平行条纹越细，
  // 各向异性越强。实测 0.533 → 0.348 → 0.230 → 0.166 → 0.134，严格单调。
  for (let i = 1; i < aniso.length; i += 1) {
    assert.ok(aniso[i] < aniso[i - 1], `笔毛越密各向异性该越强：${aniso[i - 1].toFixed(3)} → ${aniso[i].toFixed(3)}`);
  }
  assert.ok(aniso[0] > aniso[4] * 1.5, "首尾必须拉开差距");
});

test("载墨量越多盖得越实", () => {
  const W = 160;
  const H = 120;
  const cover = [20, 50, 80, 100].map((load) => {
    const d = photo(W, H);
    return dryBrush(d, W, H, { ...DEFAULT, amount: 100, dry: 45, load }).coverage;
  });
  for (let i = 1; i < cover.length; i += 1) {
    assert.ok(cover[i] > cover[i - 1] - 0.01, `载墨多覆盖该大：${cover[i - 1].toFixed(3)} → ${cover[i].toFixed(3)}`);
  }
  assert.ok(cover[3] > cover[0], "首尾必须拉开");
});

test("笔触越长，拖得越远：台阶边缘的过渡带越宽", () => {
  const W = 240;
  const H = 160;
  // 台阶两侧各取一格，量它在竖直方向上「被拉过去」的程度。
  // 笔触沿 x 方向，所以台阶（竖直的黑白分界）会被往左拖。
  const band = (length) => {
    const d = step(W, H);
    dryBrush(d, W, H, { ...DEFAULT, amount: 100, angle: 0, dry: 10, load: 100, length, grain: 0 });
    // 数一下落在「既不是黑也不是白」的中间灰的像素有多少
    let mid = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const v = luma(d, W, x, y);
        if (v > 60 && v < 195) mid += 1;
      }
    }
    return mid;
  };
  const short = band(8);
  const long = band(120);
  assert.ok(long > short, `笔触长过渡带该更宽：${short} vs ${long}`);
});

test("同一个 seed 逐字节可复现，换 seed 就换一张", () => {
  const W = 120;
  const H = 90;
  const run = (seed) => {
    const d = photo(W, H);
    dryBrush(d, W, H, { ...DEFAULT, amount: 100, seed });
    return signature(d);
  };
  assert.equal(run(7), run(7), "同 seed 必须完全一致");
  assert.notEqual(run(7), run(8), "换 seed 必须换一张");
});

test("强度按比例跟原图混", () => {
  const W = 140;
  const H = 110;
  const base = photo(W, H);
  const half = new Uint8ClampedArray(base);
  const full = new Uint8ClampedArray(base);
  dryBrush(half, W, H, { ...DEFAULT, amount: 50 });
  dryBrush(full, W, H, { ...DEFAULT, amount: 100 });
  // 强度 50 的图应该比强度 100 更接近原图
  const dist = (a, b) => {
    let s = 0;
    for (let i = 0; i < a.length; i += 4) {
      s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
    }
    return s;
  };
  assert.ok(dist(half, base) < dist(full, base), "强度一半该更接近原图");
});

test("透明像素原样保留", () => {
  const W = 60;
  const H = 50;
  const d = photo(W, H);
  for (let i = 0; i < W * H; i++) {
    if (i % 3 === 0) d[i * 4 + 3] = 0;
  }
  const before = new Uint8ClampedArray(d);
  dryBrush(d, W, H, { ...DEFAULT, amount: 100 });
  for (let i = 0; i < W * H; i++) {
    if (i % 3 === 0) {
      const j = i * 4;
      assert.equal(d[j], before[j], "alpha=0 的像素不该被碰");
      assert.equal(d[j + 3], 0);
    }
  }
});

test("画布纹理让断口更毛，但不会把覆盖打成 0", () => {
  const W = 160;
  const H = 120;
  const cov = [0, 50, 100].map((grain) => {
    const d = photo(W, H);
    return dryBrush(d, W, H, { ...DEFAULT, amount: 100, grain, dry: 45 }).coverage;
  });
  for (const c of cov) {
    assert.ok(c > 0.05 && c < 0.95, `加了纹理覆盖也该在合理区间：${c.toFixed(3)}`);
  }
  assert.ok(Math.abs(cov[0] - cov[2]) < 0.25, "纹理不该把覆盖整个推翻");
});

test("退化输入不炸", () => {
  assert.doesNotThrow(() => dryBrush(null, 10, 10, { ...DEFAULT, amount: 100 }));
  assert.doesNotThrow(() => dryBrush(new Uint8ClampedArray(4), 10, 10, { ...DEFAULT, amount: 100 }));
  const tiny = new Uint8ClampedArray([10, 20, 30, 255]);
  assert.doesNotThrow(() => dryBrush(tiny, 1, 1, { ...DEFAULT, amount: 100 }));
  const r = dryBrush(new Uint8ClampedArray(4), 10, 10, { ...DEFAULT, amount: 100 });
  assert.equal(r.touched, 0, "数组不够长时一个像素都不碰");
});

test("1px 高或宽的图不炸", () => {
  for (const [w, h] of [[1, 50], [50, 1], [2, 2]]) {
    const d = new Uint8ClampedArray(w * h * 4).fill(200);
    assert.doesNotThrow(() => dryBrush(d, w, h, { ...DEFAULT, amount: 100 }), `${w}x${h}`);
  }
});

test("性能：1200×900 在 3000ms 以内", () => {
  const W = 1200;
  const H = 900;
  const d = photo(W, H);
  const t0 = Date.now();
  dryBrush(d, W, H, { ...DEFAULT, amount: 100 });
  const ms = Date.now() - t0;
  assert.ok(ms < 3000, `干刷 1200×900 花了 ${ms}ms，超过 3000ms`);
});

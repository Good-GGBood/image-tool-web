import test from "node:test";
import assert from "node:assert/strict";
import {
  INKS,
  PAPERS,
  PRESETS,
  DEFAULT,
  MIN_CELL,
  MAX_CELL,
  MIN_MISREG,
  MAX_MISREG,
  MAX_ANGLE,
  normalize,
  isIdentity,
  presetOf,
  contrastOf,
  splitAt,
  misregAt,
  riso,
} from "../src/core/riso.js";

function image(w, h, fill) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const c = typeof fill === "function" ? fill(x, y) : fill;
      d[i] = c[0];
      d[i + 1] = c[1];
      d[i + 2] = c[2];
      d[i + 3] = c.length > 3 ? c[3] : 255;
    }
  }
  return { data: d, width: w, height: h };
}

const luma = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];

function meanChannel(d, w, x0, y0, rw, rh, ch) {
  let sum = 0;
  let n = 0;
  for (let y = y0; y < y0 + rh; y++) {
    for (let x = x0; x < x0 + rw; x++) {
      sum += d[(y * w + x) * 4 + ch];
      n++;
    }
  }
  return sum / n;
}

test("常量自洽：墨与纸都有色值，预设指向存在的墨", () => {
  assert.equal(INKS.length, 10);
  assert.equal(PAPERS.length, 4);
  assert.equal(PRESETS.length, 5);
  for (const [key, label, rgb] of INKS) {
    assert.equal(typeof key, "string");
    assert.ok(label.length > 0);
    assert.equal(rgb.length, 3);
    assert.ok(rgb.every((v) => v >= 0 && v <= 255));
  }
  for (const p of PRESETS) {
    assert.ok(INKS.some((x) => x[0] === p.ink1), `${p.key} 的第一个墨不存在`);
    assert.ok(INKS.some((x) => x[0] === p.ink2), `${p.key} 的第二个墨不存在`);
    assert.ok(PAPERS.some((x) => x[0] === p.paper), `${p.key} 的纸不存在`);
  }
  assert.ok(DEFAULT.amount === 0, "默认强度必须是 0");
});

test("默认值就是不动", () => {
  const a = image(24, 18, (x, y) => [60 + x, 90, 120 - y]);
  const b = new Uint8ClampedArray(a.data);
  const r = riso(b, 24, 18, DEFAULT);
  assert.equal(r.touched, 0);
  assert.deepEqual(Array.from(b), Array.from(a.data));
});

test("只有强度是开关：其他拉满但强度 0 仍然恒等", () => {
  assert.equal(isIdentity({ amount: 0, cell: 12, misreg: 100, mottle: 100 }), true);
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity(undefined), true);
  assert.equal(isIdentity({ amount: 40 }), false);
  assert.equal(isIdentity({ amount: 0.4 }), true);
});

test("normalize 把越界值夹回来", () => {
  const o = normalize({ amount: 500, cell: 99, misreg: -5, mottle: 999, angle: -3, split: 300 });
  assert.equal(o.amount, 100);
  assert.equal(o.cell, MAX_CELL);
  assert.equal(o.misreg, MIN_MISREG);
  assert.equal(o.mottle, 100);
  assert.equal(o.angle, 0);
  assert.equal(o.split, 100);
});

test("normalize 遇空值与坏值回落默认", () => {
  for (const bad of [{}, null, undefined, { amount: "", cell: null, seed: NaN }]) {
    const o = normalize(bad);
    assert.equal(o.amount, DEFAULT.amount);
    assert.equal(o.cell, DEFAULT.cell);
    assert.equal(o.misreg, DEFAULT.misreg);
    assert.equal(o.mottle, DEFAULT.mottle);
    assert.equal(o.angle, DEFAULT.angle);
    assert.equal(o.seed, DEFAULT.seed);
  }
});

test("未知墨与未知纸回落第一个", () => {
  const o = normalize({ ink1: "nope", ink2: "nada", paper: "niente" });
  assert.equal(o.ink1, DEFAULT.ink1);
  assert.equal(o.ink2, DEFAULT.ink2);
  assert.equal(o.paper, DEFAULT.paper);
});

test("负数种子回绕到正区间", () => {
  assert.equal(normalize({ seed: -7 }).seed, 99993);
  assert.equal(normalize({ seed: 0 }).seed, 0);
  assert.equal(normalize({ seed: 100000 }).seed, 0);
});

test("contrastOf 单调，50 是不动", () => {
  assert.ok(Math.abs(contrastOf(50) - 1) < 1e-9, "50 必须是 1");
  assert.ok(contrastOf(0) < contrastOf(30));
  assert.ok(contrastOf(30) < contrastOf(50));
  assert.ok(contrastOf(50) < contrastOf(80));
  assert.ok(contrastOf(80) < contrastOf(100));
  assert.ok(contrastOf(-100) === contrastOf(0));
  assert.ok(contrastOf(999) === contrastOf(100));
});

test("splitAt 单调，把分界从暗处推到亮处", () => {
  assert.ok(splitAt(0) < splitAt(50));
  assert.ok(splitAt(50) < splitAt(100));
  assert.ok(splitAt(-10) === splitAt(0));
  assert.ok(splitAt(500) === splitAt(100));
});

test("misregAt 按短边折算，长图不会被错开过头", () => {
  assert.equal(misregAt(0, 400, 300), 0);
  assert.ok(misregAt(100, 400, 300) > misregAt(50, 400, 300));
  assert.equal(misregAt(100, 400, 300), misregAt(100, 300, 400), "横竖对调同一边长应该一样");
  assert.ok(misregAt(100, 200, 150) < misregAt(100, 400, 300));
});

test("presetOf 给出对应墨与纸，未知预设回落默认", () => {
  const kraft = presetOf("kraft");
  assert.equal(kraft.ink1, "black");
  assert.equal(kraft.paper, "kraft");
  assert.equal(kraft.amount, DEFAULT.amount, "预设不该顺手把强度拉起来");
  const none = presetOf("不存在");
  assert.deepEqual(none, { ...DEFAULT });
});

test("强度 0 一个字节都不动", () => {
  const a = image(40, 30, (x, y) => [40 + x, 60 + y, 90]);
  const b = new Uint8ClampedArray(a.data);
  const r = riso(b, 40, 30, { amount: 0, cell: 6, mottle: 80 });
  assert.equal(r.touched, 0);
  assert.deepEqual(Array.from(b), Array.from(a.data));
});

test("暗处归第一罐墨、亮处归第二罐墨", () => {
  const a = image(80, 60, [0, 0, 0]);
  for (let y = 0; y < 60; y++) {
    for (let x = 0; x < 40; x++) {
      const i = (y * 80 + x) * 4;
      a.data[i] = 40;
      a.data[i + 1] = 40;
      a.data[i + 2] = 40;
    }
    for (let x = 40; x < 80; x++) {
      const i = (y * 80 + x) * 4;
      a.data[i] = 215;
      a.data[i + 1] = 215;
      a.data[i + 2] = 215;
    }
  }
  riso(a.data, 80, 60, { amount: 100, ink1: "federalblue", ink2: "fluorpink", mottle: 0, misreg: 0 });
  const dark = { r: meanChannel(a.data, 80, 6, 6, 28, 48, 0), b: meanChannel(a.data, 80, 6, 6, 28, 48, 2) };
  const light = { r: meanChannel(a.data, 80, 46, 6, 28, 48, 0), b: meanChannel(a.data, 80, 46, 6, 28, 48, 2) };
  assert.ok(dark.b > dark.r + 40, `暗处应该偏深蓝，实际 r=${dark.r} b=${dark.b}`);
  assert.ok(light.r > light.b - 10, `亮处应该偏粉，实际 r=${light.r} b=${light.b}`);
  assert.ok(luma(a.data, (6 * 80 + 6) * 4) < luma(a.data, (6 * 80 + 46) * 4), "暗块应该比亮块深");
});

test("空白处印出来是纸色，不是纯白", () => {
  const a = image(60, 40, [255, 255, 255]);
  riso(a.data, 60, 40, { amount: 100, paper: "kraft", mottle: 0, misreg: 0, contrast: 50 });
  const r = meanChannel(a.data, 60, 10, 10, 40, 20, 0);
  const g = meanChannel(a.data, 60, 10, 10, 40, 20, 1);
  const b = meanChannel(a.data, 60, 10, 10, 40, 20, 2);
  assert.ok(r > g && g > b, "牛皮纸应该是暖的：红 > 绿 > 蓝");
  assert.ok(b < 160, `牛皮纸的蓝通道很低，实际 ${b}`);
});

test("强度一半比满强度更接近原图", () => {
  const base = image(60, 40, (x, y) => [80 + x, 120, 160 - y]);
  const soft = new Uint8ClampedArray(base.data);
  const hard = new Uint8ClampedArray(base.data);
  riso(soft, 60, 40, { amount: 25 });
  riso(hard, 60, 40, { amount: 100 });
  let ds = 0;
  let dh = 0;
  for (let i = 0; i < base.data.length; i += 4) {
    ds += Math.abs(soft[i] - base.data[i]);
    dh += Math.abs(hard[i] - base.data[i]);
  }
  assert.ok(ds < dh, `25% 应该比 100% 改得少：${ds} vs ${dh}`);
});

test("套印错位真的把第二版挪开了", () => {
  const mk = () => image(160, 120, (x, y) => {
    const v = 40 + Math.round((y / 120) * 200);
    return [v, v, v];
  });
  const a = mk();
  const b = mk();
  riso(a.data, 160, 120, { amount: 100, misreg: 0, mottle: 0 });
  riso(b.data, 160, 120, { amount: 100, misreg: 80, mottle: 0 });
  let diff = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (a.data[i] !== b.data[i] || a.data[i + 1] !== b.data[i + 1] || a.data[i + 2] !== b.data[i + 2]) diff++;
  }
  assert.ok(diff > 200, `错位后应该有几百个像素变了，实际 ${diff}`);
});

test("错位量越大挪得越远", () => {
  const run = (misreg) => {
    const a = image(200, 160, [170, 170, 170]);
    return riso(a.data, 200, 160, { amount: 100, misreg, mottle: 0 }).offset;
  };
  assert.equal(run(0), 0);
  assert.ok(run(30) < run(70));
  assert.ok(run(70) < run(100));
});

test("网点点距越大，画面越平滑", () => {
  const measure = (cell) => {
    const a = image(120, 90, [128, 128, 128]);
    riso(a.data, 120, 90, { amount: 100, cell, mottle: 0, misreg: 0, contrast: 50, angle: 30 });
    let diff = 0;
    for (let y = 1; y < 90; y++) {
      for (let x = 1; x < 120; x++) {
        const i = (y * 120 + x) * 4;
        diff += Math.abs(a.data[i] - a.data[i - 4]);
      }
    }
    return diff;
  };
  const fine = measure(MIN_CELL);
  const coarse = measure(10);
  assert.ok(coarse < fine, `点距 10 应该比 2 平滑：${coarse} vs ${fine}`);
});

test("墨量不匀让画面成片有深有浅", () => {
  const spread = (mottle) => {
    const a = image(160, 120, [128, 128, 128]);
    riso(a.data, 160, 120, { amount: 100, mottle, misreg: 0, contrast: 50, cell: 3, paper: "bright" });
    const blocks = [];
    for (let by = 0; by < 6; by++) {
      for (let bx = 0; bx < 8; bx++) blocks.push(meanChannel(a.data, 160, bx * 20, by * 20, 20, 20, 1));
    }
    const mean = blocks.reduce((s, v) => s + v, 0) / blocks.length;
    return Math.sqrt(blocks.reduce((s, v) => s + (v - mean) ** 2, 0) / blocks.length);
  };
  const flat = spread(0);
  const uneven = spread(100);
  assert.ok(uneven > flat * 2, `拉满墨量不匀应该明显更不匀：${uneven} vs ${flat}`);
});

test("两版都上了墨，且点的数量在合理量级", () => {
  const a = image(120, 120, [128, 128, 128]);
  const r = riso(a.data, 120, 120, { amount: 100, angle: 15, mottle: 0, misreg: 0 });
  assert.equal(r.touched, 120 * 120);
  assert.ok(r.dots1 > 500 && r.dots1 < 120 * 120, `第一版点数应在几百到接近满幅之间，实际 ${r.dots1}`);
  assert.ok(r.dots2 > 500 && r.dots2 < 120 * 120, `第二版点数应在几百到接近满幅之间，实际 ${r.dots2}`);
});

test("换墨色就换颜色", () => {
  const two = (ink1, ink2) => {
    const a = image(60, 40, [128, 128, 128]);
    riso(a.data, 60, 40, { amount: 100, ink1, ink2, mottle: 0, misreg: 0, split: 50 });
    return {
      r: meanChannel(a.data, 60, 10, 10, 40, 20, 0),
      g: meanChannel(a.data, 60, 10, 10, 40, 20, 1),
      b: meanChannel(a.data, 60, 10, 10, 40, 20, 2),
    };
  };
  const bluePink = two("federalblue", "fluorpink");
  const greenYellow = two("green", "yellow");
  assert.ok(greenYellow.g > bluePink.g + 20, `绿黄应该比蓝粉绿得多：${greenYellow.g} vs ${bluePink.g}`);
  assert.ok(bluePink.b > greenYellow.b + 20, `蓝粉应该比绿黄蓝得多：${bluePink.b} vs ${greenYellow.b}`);
});

test("透明像素的 alpha 与颜色都原样", () => {
  const a = image(20, 20, [128, 128, 128, 0]);
  riso(a.data, 20, 20, { amount: 100, mottle: 0 });
  let bad = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (a.data[i + 3] !== 0) bad++;
    if (a.data[i] !== 128 || a.data[i + 1] !== 128 || a.data[i + 2] !== 128) bad++;
  }
  assert.equal(bad, 0);
});

test("坏输入不炸", () => {
  const g = image(8, 8, [100, 100, 100]);
  assert.equal(riso(null, 8, 8, { amount: 100 }).touched, 0);
  assert.equal(riso(g.data, 0, 0, { amount: 100 }).touched, 0);
  assert.equal(riso(g.data, 8, 8, null).touched, 0);
  assert.equal(riso(new Uint8ClampedArray(4), 8, 8, { amount: 100 }).touched, 0);
  assert.equal(riso(undefined, 4, 4, { amount: 100 }).touched, 0);
});

test("同参两跑一致、换种子换图案", () => {
  const mk = () => image(70, 50, (x, y) => [(x * 3) % 256, (y * 5) % 256, 120]);
  const a = mk();
  const b = mk();
  const c = mk();
  riso(a.data, 70, 50, { amount: 80, seed: 3 });
  riso(b.data, 70, 50, { amount: 80, seed: 3 });
  riso(c.data, 70, 50, { amount: 80, seed: 9 });
  assert.deepEqual(Array.from(a.data), Array.from(b.data));
  assert.notDeepEqual(Array.from(a.data), Array.from(c.data));
});

test("极端尺寸都不崩", () => {
  for (const [w, h] of [[1, 1], [2, 3], [17, 1], [1, 17], [33, 33], [128, 8]]) {
    const a = image(w, h, [128, 128, 128]);
    const r = riso(a.data, w, h, { amount: 100 });
    assert.equal(r.touched, w * h, `${w}×${h} 应该跑完`);
    for (let i = 0; i < a.data.length; i += 4) {
      assert.ok(a.data[i] >= 0 && a.data[i] <= 255, "通道必须在 0..255");
    }
  }
});

test("1600×1200 一秒钟量级内跑完", () => {
  const a = image(1600, 1200, (x, y) => [x % 256, y % 256, 128]);
  const t0 = Date.now();
  riso(a.data, 1600, 1200, { amount: 100 });
  const ms = Date.now() - t0;
  // 单独跑 541ms；全套 198 个测试文件并行跑时，这台机器上见过 1.2–1.3s，
  // 第 201 项收尾时又量到 2168ms / 2319ms / 2470ms（同时有别的进程在跑）。
  // 阈值放到 3s（和 brushing/scraperboard 一致）：只拦「量级错了」，不拦机器忙。别删这条用例。
  assert.ok(ms < 3000, `太大了：${ms}ms`);
});

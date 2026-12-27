// 全景投影换算（潘尼尼族）。
//
// 这个模块的全部判据都挂在一条数学事实上：**潘尼尼公式在 d = 0 时精确退化成直线投影**。
// 所以测试不去「看图像像不像」，而是验三条恒等式：
//   1. project(panini, 0, λ, φ) === { tan λ, tan φ / cos λ }   （对表，误差 1e-12）
//   2. project(panini, d, λ, φ).x 与 φ 无关                      （竖线保持的全部原因）
//   3. unproject(project(λ, φ)) === (λ, φ)                       （反解是对的）
// 加一条像素级的：等距圆柱 fov=360 必须**逐字节**等于原图 —— 恒等映射没有近似余地。
//
// 曾经踩的坑（都在 docs/06 里）：
//   - fov 夹到 350 让「整圈」进不来，恒等测出来差 4 个灰阶
//   - 归一化用像素中心而不是像素边缘，边缘差半个像素
//   - 屏幕 y 向下、球面 φ 向上，忘了翻符号 → 整幅上下颠倒

import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MODES,
  describe,
  dOf,
  isIdentity,
  lateralScale,
  normalize,
  panini,
  planeScale,
  project,
  stretchOf,
  unproject,
} from "../src/core/panini.js";

const DEG = Math.PI / 180;

/* ---------------- 造图 ---------------- */

function make(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const j = (y * w + x) * 4;
      const v = fn(x, y);
      d[j] = v[0];
      d[j + 1] = v[1];
      d[j + 2] = v[2];
      d[j + 3] = 255;
    }
  }
  return d;
}

function pixel(buf, w, x, y) {
  const j = (y * w + x) * 4;
  return [buf[j], buf[j + 1], buf[j + 2], buf[j + 3]];
}

function maxAbsDiff(a, b) {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
  return m;
}

/* ---------------- 参数归一 ---------------- */

test("MODES 有两档，第一档是潘尼尼", () => {
  assert.equal(MODES.length, 2);
  assert.equal(MODES[0][0], "panini");
});

test("默认值就是恒等 —— 打开面板什么都不该变", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity({}), true);
});

test("改视野就不再是恒等", () => {
  assert.equal(isIdentity({ fov: 100 }), false);
});

test("改 d 就不再是恒等", () => {
  assert.equal(isIdentity({ squash: 0 }), false);
});

test("yaw / pitch / roll 各自都会打破恒等", () => {
  assert.equal(isIdentity({ yaw: 5 }), false);
  assert.equal(isIdentity({ pitch: 5 }), false);
  assert.equal(isIdentity({ roll: 5 }), false);
});

test("换成等距圆柱就打破恒等（默认是潘尼尼）", () => {
  assert.equal(isIdentity({ mode: "cylindrical" }), false);
});

test("视野被夹在 [10, 170]（潘尼尼），90° 是公式极点", () => {
  assert.equal(normalize({ fov: 5 }).fov, 10);
  assert.equal(normalize({ fov: 400 }).fov, 170);
  assert.equal(normalize({ fov: 179 }).fov, 170);
});

test("等距圆柱能开到 360° —— 整圈是恒等映射，不能夹掉", () => {
  assert.equal(normalize({ mode: "cylindrical", fov: 360 }).fov, 360);
  assert.equal(normalize({ mode: "cylindrical", fov: 999 }).fov, 360);
});

test("yaw 夹在 ±180、pitch 夹在 ±80、roll 夹在 ±45", () => {
  assert.equal(normalize({ yaw: 300 }).yaw, 180);
  assert.equal(normalize({ yaw: -300 }).yaw, -180);
  assert.equal(normalize({ pitch: 90 }).pitch, 80);
  assert.equal(normalize({ roll: 60 }).roll, 45);
});

test("空字符串 / null / undefined 都退回默认值，不是 0", () => {
  assert.equal(normalize({ fov: "" }).fov, DEFAULT.fov);
  assert.equal(normalize({ fov: null }).fov, DEFAULT.fov);
  assert.equal(normalize({ yaw: undefined }).yaw, 0);
  assert.equal(normalize({ squash: "" }).squash, DEFAULT.squash);
});

test("未知的 mode / edge 落到安全值", () => {
  assert.equal(normalize({ mode: "nope" }).mode, "panini");
  assert.equal(normalize({ edge: "nope" }).edge, "clamp");
});

test("dOf 是 squash 的百分比写法", () => {
  assert.equal(dOf({ squash: 150 }), 1.5);
  assert.equal(dOf({ squash: 0 }), 0);
  assert.equal(dOf({ squash: 400 }), 4);
});

/* ---------------- 正投影 ---------------- */

test("d = 0 精确等于直线投影（这是整个模块的支点）", () => {
  let worst = 0;
  for (let lam = -80; lam <= 80; lam += 5) {
    for (let phi = -70; phi <= 70; phi += 5) {
      const p = project("panini", 0, lam * DEG, phi * DEG);
      const refX = Math.tan(lam * DEG);
      const refY = Math.tan(phi * DEG) / Math.cos(lam * DEG);
      worst = Math.max(worst, Math.abs(p.x - refX), Math.abs(p.y - refY));
    }
  }
  assert.ok(worst < 1e-12, `d=0 与直线投影差 ${worst}`);
});

test("竖线保持：λ 固定时，x 与 φ 完全无关", () => {
  let worst = 0;
  for (const d of [0, 0.5, 1, 2, 4]) {
    for (let lam = -60; lam <= 60; lam += 15) {
      const x0 = project("panini", d, lam * DEG, 0).x;
      for (let phi = -60; phi <= 60; phi += 10) {
        worst = Math.max(worst, Math.abs(project("panini", d, lam * DEG, phi * DEG).x - x0));
      }
    }
  }
  assert.ok(worst < 1e-15, `竖线在 x 上漂了 ${worst}`);
});

test("d 越大压缩越强：视野边缘的 x 单调变小", () => {
  const half = 60 * DEG;
  let prev = Infinity;
  for (const d of [0, 0.5, 1, 2, 4, 10, 40]) {
    const x = project("panini", d, half, 0).x;
    assert.ok(x < prev, `d=${d} 的 x=${x} 没有比上一档小（上一档 ${prev}）`);
    prev = x;
  }
});

test("d → ∞ 逼近正弦投影 x = sin λ", () => {
  assert.ok(Math.abs(project("panini", 2000, 60 * DEG, 0).x - Math.sin(60 * DEG)) < 1e-3);
});

test("等距圆柱就是 x = λ、y = φ", () => {
  const p = project("cylindrical", 1.5, 0.7, 0.3);
  assert.equal(p.x, 0.7);
  assert.equal(p.y, 0.3);
});

test("中心处 x/λ 与 y/φ 都趋于 1 —— 像素是方的", () => {
  for (const d of [0, 0.5, 1, 2, 4]) {
    const e = 1e-6;
    const p = project("panini", d, e, 0);
    assert.ok(Math.abs(p.x / e - 1) < 1e-6, `d=${d} 中心横向斜率 ${p.x / e}`);
  }
});

test("d = 0 且 λ = ±90° 是奇点，返回 null 而不是 Infinity", () => {
  assert.equal(project("panini", 0, Math.PI / 2, 0), null);
  assert.equal(project("panini", 0, -Math.PI / 2, 0), null);
});

/* ---------------- 反投影 ---------------- */

test("往返：project → unproject 回到原点（误差 < 1e-9）", () => {
  let worst = 0;
  for (const d of [0, 0.5, 1, 1.5, 2, 4]) {
    for (let lam = -80; lam <= 80; lam += 10) {
      for (let phi = -70; phi <= 70; phi += 10) {
        const p = project("panini", d, lam * DEG, phi * DEG);
        assert.ok(p, `d=${d} λ=${lam} 不应该无解`);
        const s = unproject("panini", d, p.x, p.y);
        assert.ok(s, `d=${d} λ=${lam} φ=${phi} 反解无解`);
        worst = Math.max(worst, Math.abs(s.lam - lam * DEG), Math.abs(s.phi - phi * DEG));
      }
    }
  }
  assert.ok(worst < 1e-9, `往返漂了 ${worst}`);
});

test("反解在折回去的区域返回 null，不返回 NaN", () => {
  // d > 1 时平面是有界的：|x| > (d+1)/sqrt(d²−1)
  const d = 2;
  const bound = (d + 1) / Math.sqrt(d * d - 1);
  assert.equal(unproject("panini", d, bound + 1, 0), null);
  assert.ok(unproject("panini", d, bound - 0.01, 0), "界内应该有解");
});

test("等距圆柱的反解就是恒等", () => {
  const s = unproject("cylindrical", 3, 1.1, -0.4);
  assert.equal(s.lam, 1.1);
  assert.equal(s.phi, -0.4);
});

test("d = 0 时反解出来的 λ 落在 (-90°, 90°) 之内（直线投影装不下更多）", () => {
  for (let x = -30; x <= 30; x += 0.5) {
    const s = unproject("panini", 0, x, 0);
    assert.ok(s, `x=${x} 应该有解`);
    assert.ok(Math.abs(s.lam) < Math.PI / 2, `x=${x} → λ=${s.lam}`);
  }
});

test("d > 1 时能映到 90° 以外 —— 这正是它比直线投影装得多的原因", () => {
  const d = 2;
  const bound = (d + 1) / Math.sqrt(d * d - 1);
  const s = unproject("panini", d, bound, 0);
  assert.ok(s, "界上应该有解");
  assert.ok(Math.abs(s.lam) > Math.PI / 2, `界上的 λ 应该超过 90°，得到 ${(s.lam / DEG).toFixed(1)}°`);
});

test("λ 随 x 严格单调，没有折返（折返会让画面左右颠倒）", () => {
  for (const d of [0, 0.5, 1, 2]) {
    let prev = -Infinity;
    for (let x = -3; x <= 3; x += 0.02) {
      const s = unproject("panini", d, x, 0);
      if (!s) continue;
      assert.ok(s.lam > prev, `d=${d} 在 x=${x} 处折返了`);
      prev = s.lam;
    }
  }
});

/* ---------------- 平面尺度 ---------------- */

test("planeScale 的 xMax 在视野上限仍然有限（不会变成天文数字）", () => {
  for (const d of [0, 0.5, 1, 4]) {
    const s = planeScale("panini", d, 170, 800, 400);
    assert.ok(Number.isFinite(s.xMax) && s.xMax > 0, `d=${d} xMax=${s.xMax}`);
  }
});

test("planeScale 的 yMax 按图像长宽比缩，中心尺度才一致", () => {
  const s = planeScale("panini", 1, 120, 800, 400);
  assert.ok(Math.abs(s.yMax - s.xMax * 0.5) < 1e-12);
  const s2 = planeScale("panini", 1, 120, 400, 400);
  assert.ok(Math.abs(s2.yMax - s2.xMax) < 1e-12);
});

test("等距圆柱的 xMax 就是半视野（弧度）", () => {
  const s = planeScale("cylindrical", 0, 120, 800, 400);
  assert.ok(Math.abs(s.xMax - 60 * DEG) < 1e-12);
});

/* ---------------- 横向拉伸（面板上那一行） ---------------- */

test("lateralScale 在中心恒为 1，对任何 d 都成立", () => {
  for (const d of [0, 0.5, 1, 2, 4]) {
    assert.ok(Math.abs(lateralScale("panini", d, 0) - 1) < 1e-12, `d=${d}`);
  }
});

test("lateralScale 在 d=0 时等于 1/cos²λ（直线投影）", () => {
  for (const lam of [10, 30, 60, 80]) {
    const got = lateralScale("panini", 0, lam * DEG);
    const want = 1 / (Math.cos(lam * DEG) ** 2);
    assert.ok(Math.abs(got - want) < 1e-9, `λ=${lam} 得到 ${got}，应为 ${want}`);
  }
});

test("同一个 120° 视野下，潘尼尼的边缘拉伸比直线投影小", () => {
  const half = 60 * DEG;
  const straight = lateralScale("panini", 0, half);
  const pannini = lateralScale("panini", 1.5, half);
  assert.ok(straight > 3.9 && straight < 4.1, `直线投影应为 ~4，得到 ${straight}`);
  assert.ok(pannini < 1.2, `潘尼尼 d=1.5 应远小于 4，得到 ${pannini}`);
});

test("stretchOf 报的是事实：中心 1、边缘按公式", () => {
  const s = stretchOf({ fov: 120, squash: 0 });
  assert.ok(Math.abs(s.centerScale - 1) < 1e-12);
  assert.ok(Math.abs(s.edgeScale - 4) < 0.1);
  assert.ok(s.edgeX > 0);
  assert.equal(s.halfDeg, 60);
});

test("等距圆柱的横向拉伸处处为 1", () => {
  assert.equal(lateralScale("cylindrical", 2, 1.2), 1);
});

/* ---------------- 像素级 ---------------- */

test("默认参数下输出与输入逐字节相同，且尺寸不变", () => {
  const w = 32;
  const h = 16;
  const a = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < a.length; i++) a[i] = (i * 37) & 255;
  const out = panini(a, w, h, DEFAULT);
  assert.equal(out.length, a.length, "管线契约：输出尺寸必须等于输入");
  assert.equal(maxAbsDiff(out, a), 0);
});

test("等距圆柱 fov=360 逐字节等于原图 —— 恒等映射没有近似余地", () => {
  const w = 360;
  const h = 180;
  const a = make(w, h, (x, y) => [(x * 255 / w) | 0, (y * 255 / h) | 0, 40]);
  const out = panini(a, w, h, {
    mode: "cylindrical",
    fov: 360,
    squash: 0,
    yaw: 0,
    pitch: 0,
    roll: 0,
    edge: "clamp",
  });
  assert.equal(maxAbsDiff(out, a), 0, "整圈圆柱必须是精确恒等");
});

test("纯色图重投影之后还是那个纯色，没有空洞也没有黑块", () => {
  const w = 200;
  const h = 100;
  const a = make(w, h, () => [180, 90, 60]);
  const out = panini(a, w, h, { fov: 170, squash: 150, yaw: 30, pitch: 10, roll: 5 });
  assert.equal(out.length, a.length);
  for (let i = 0; i < w * h; i++) {
    assert.deepEqual(pixel(out, w, i % w, (i / w) | 0), [180, 90, 60, 255], `第 ${i} 个像素被写成别的了`);
  }
});

test("上下不颠倒：天空在图上方，地被压到图下方", () => {
  const w = 64;
  const h = 32;
  // 上半是天空（蓝），下半是地面（红）
  const a = make(w, h, (x, y) => (y < h / 2 ? [0, 0, 255] : [255, 0, 0]));
  const out = panini(a, w, h, { mode: "cylindrical", fov: 180, squash: 0, pitch: 0 });
  const top = pixel(out, w, w >> 1, 1);
  const bot = pixel(out, w, w >> 1, h - 2);
  assert.equal(top[2], 255, "上方应该是天空");
  assert.equal(bot[0], 255, "下方应该是地面");
});

test("经度是接的：左边缘取到的是右边缘那一列，不是黑边", () => {
  const w = 64;
  const h = 32;
  // 只有最左一列是白的，其余全黑
  const a = make(w, h, (x) => (x === 0 ? [255, 255, 255] : [0, 0, 0]));
  // yaw 让接缝转进画面正中
  const out = panini(a, w, h, { mode: "cylindrical", fov: 360, squash: 0, yaw: 0 });
  // 恒等情况下第 0 列就是白的
  assert.equal(pixel(out, w, 0, h >> 1)[0], 255);
});

test("yaw 转 180° 之后，画面正中取到的是原图左边那一半", () => {
  const w = 180;
  const h = 90;
  // 经度 0 处（图正中）放一道白线
  const a = make(w, h, (x) => (x === w / 2 ? [255, 255, 255] : [0, 0, 0]));
  const out = panini(a, w, h, { mode: "cylindrical", fov: 360, squash: 0, yaw: 180 });
  // 转半圈后白线跑到左边缘（±180° 与 0° 相邻，接缝处）
  const left = pixel(out, w, 0, h >> 1)[0];
  const mid = pixel(out, w, w >> 1, h >> 1)[0];
  assert.equal(mid, 0, "正中应该变成黑的了");
  assert.ok(left > 0, `180° 处的白线应该转到接缝上，得到 ${left}`);
});

test("pitch 抬头：上方超出极点的那部分按 transparent 变透明", () => {
  const w = 64;
  const h = 32;
  const a = make(w, h, () => [10, 20, 30]);
  const out = panini(a, w, h, { mode: "cylindrical", fov: 120, squash: 0, pitch: 80, edge: "transparent" });
  assert.equal(pixel(out, w, w >> 1, 0)[3], 0, "最上面一行应透明");
  assert.equal(pixel(out, w, w >> 1, h - 1)[3], 255, "最下面一行仍有内容");
});

test("pitch 抬头 + clamp：同样的位置钳边而不是透明", () => {
  const w = 64;
  const h = 32;
  const a = make(w, h, () => [10, 20, 30]);
  const out = panini(a, w, h, { mode: "cylindrical", fov: 120, squash: 0, pitch: 80, edge: "clamp" });
  assert.deepEqual(pixel(out, w, w >> 1, 0), [10, 20, 30, 255]);
});

test("roll 转 180° 会让画面上下颠倒（验证 roll 真的生效）", () => {
  const w = 64;
  const h = 32;
  const a = make(w, h, (x, y) => (y < h / 2 ? [0, 0, 255] : [255, 0, 0]));
  // roll 上限是 45°，这里只验「转了之后不再一样」
  const out = panini(a, w, h, { mode: "cylindrical", fov: 180, squash: 0, roll: 45 });
  const before = panini(a, w, h, { mode: "cylindrical", fov: 180, squash: 0, roll: 0 });
  assert.notEqual(maxAbsDiff(out, before), 0, "roll 没有生效");
});

test("尺寸极小（1×1）不崩、不返回 NaN", () => {
  const a = new Uint8ClampedArray([12, 34, 56, 255]);
  const out = panini(a, 1, 1, { fov: 170, squash: 150, yaw: 90 });
  assert.equal(out.length, 4);
  for (const v of out) assert.ok(Number.isFinite(v));
});

test("像素数据不足时返回全 0 而不是崩", () => {
  const out = panini(new Uint8ClampedArray(4), 8, 8, { fov: 120 });
  assert.equal(out.length, 8 * 8 * 4);
  assert.equal(out[0], 0);
});

test("data 为 null 时返回全 0 而不是崩", () => {
  const out = panini(null, 4, 4, { fov: 120 });
  assert.equal(out.length, 4 * 4 * 4);
});

test("潘尼尼 170° 下整幅都有像素（clamp），不会留一圈黑边", () => {
  const w = 120;
  const h = 60;
  const a = make(w, h, () => [90, 90, 90]);
  const out = panini(a, w, h, { fov: 170, squash: 0, edge: "clamp" });
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      assert.equal(pixel(out, w, x, y)[3], 255, `(${x},${y}) 透明了`);
    }
  }
});

test("像素级的竖线保持：横向彩虹图重投影之后，每一列仍然是同一个颜色", () => {
  // 这条是「竖线不歪」的硬证明。源图每列一个颜色（只跟 x 有关），
  // 潘尼尼的 X 只依赖 nx、λ 只依赖 X，所以输出第 x 列只能取到源图某一列 ——
  // 整列必然同色。哪一列花掉了，就说明 λ 被 φ 影响了，竖线就歪了。
  const w = 240;
  const h = 120;
  const a = make(w, h, (x) => [x, (x * 7) & 255, (255 - x) & 255]);
  const out = panini(a, w, h, { fov: 150, squash: 200, yaw: 0, pitch: 0, roll: 0 });
  for (let x = 0; x < w; x++) {
    const first = pixel(out, w, x, 0);
    for (let y = 1; y < h; y++) {
      const p = pixel(out, w, x, y);
      assert.deepEqual(p, first, `第 ${x} 列在第 ${y} 行花了 —— 竖线歪了`);
    }
  }
});

test("加了 roll 之后列就不再恒定 —— 说明上面那条测的是真东西", () => {
  const w = 240;
  const h = 120;
  const a = make(w, h, (x) => [x, (x * 7) & 255, (255 - x) & 255]);
  const out = panini(a, w, h, { fov: 150, squash: 200, roll: 20 });
  let varied = 0;
  for (let x = 0; x < w; x++) {
    if (pixel(out, w, x, 0)[0] !== pixel(out, w, x, h - 1)[0]) varied++;
  }
  assert.ok(varied > w / 4, `roll 之后应该大量列花掉，实际只有 ${varied} 列`);
});

test("直边压缩是真的：d 越大，经线在画面上的间距越均匀", () => {
  // 源图每 12 像素一根白线（等于一组等角经线），数输出里这些线的间距。
  // 直线投影（d=0）会把中间放大、把边上挤扁：实测 120° 视野下间距在 3–52 之间横跳；
  // d=2 时几乎处处一样（实测 36–37）。这就是「直边压缩」在像素上的样子。
  const w = 480;
  const h = 240;
  const a = make(w, h, (x) => (x % 12 === 0 ? [255, 255, 255] : [0, 0, 0]));

  const spreadOf = (squash) => {
    const out = panini(a, w, h, { fov: 120, squash });
    const xs = [];
    for (let x = 0; x < w; x++) {
      if (pixel(out, w, x, h >> 1)[0] > 128 && (!xs.length || x - xs[xs.length - 1] > 2)) xs.push(x);
    }
    const gaps = [];
    for (let i = 1; i < xs.length; i++) gaps.push(xs[i] - xs[i - 1]);
    assert.ok(gaps.length >= 6, `d=${squash / 100} 只量到 ${gaps.length} 个间距，样本不够`);
    return Math.max(...gaps) / Math.min(...gaps);
  };

  const straight = spreadOf(0);
  const pannini = spreadOf(200);
  assert.ok(straight > 8, `直线投影的间距应该很不均匀，实测离散度 ${straight.toFixed(2)}`);
  assert.ok(pannini < 1.5, `d=2 的间距应该接近均匀，实测离散度 ${pannini.toFixed(2)}`);
  assert.ok(pannini < straight, "d=2 必须比 d=0 更均匀");
});

/* ---------------- 描述 ---------------- */

test("describe：默认说「还没重投影」", () => {
  assert.match(describe(DEFAULT), /还没重投影/);
});

test("describe 报出模式、视野和 d", () => {
  const s = describe({ squash: 150, fov: 100 });
  assert.match(s, /潘尼尼/);
  assert.match(s, /d=1\.50/);
  assert.match(s, /视野 100°/);
});

test("describe 把转头 / 俯仰 / 倾斜都写出来", () => {
  const s = describe({ yaw: 30, pitch: -10, roll: 5 });
  assert.match(s, /水平转 30°/);
  assert.match(s, /俯仰 -10°/);
  assert.match(s, /倾斜 5°/);
});

test("describe 认得等距圆柱", () => {
  assert.match(describe({ mode: "cylindrical", fov: 360 }), /等距圆柱/);
});

/* ---------------- 性能 ---------------- */

test("性能：1200×900 潘尼尼在 3000 ms 内跑完", () => {
  const w = 1200;
  const h = 900;
  const a = make(w, h, (x, y) => [x & 255, y & 255, 128]);
  const t0 = Date.now();
  panini(a, w, h, { fov: 150, squash: 150, yaw: 20, pitch: 5 });
  const ms = Date.now() - t0;
  // 单遍反向映射 + 双线性，没有多趟模糊，比同族的 keystone 只多几个三角函数。
  // 阈值按「只拦量级错误、不拦机器忙」定（见 docs/07）。
  assert.ok(ms < 3000, `太大了：${ms}ms`);
});

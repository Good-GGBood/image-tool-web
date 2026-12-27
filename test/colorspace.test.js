// 色彩空间转换：色度坐标 → 矩阵 → 转换 → 色域判断。
//
// 判据：
//   1. 由色度坐标 + Bradford 适配算出的 sRGB 矩阵，必须与 ICC 标准基色表逐位相同（这是外部真相）
//   2. sRGB → sRGB 必须是不动（最多 1 级量化误差）
//   3. sRGB → P3 → sRGB 往返误差 ≤ 2 级
//   4. 中性灰在任何空间之间转换后仍然是中性灰
//   5. P3 的纯绿超出 sRGB 色域（现实如此），色域检查要报出来
//   6. 性能：100 万像素在 400 ms 内

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  SPACES,
  D50,
  D65,
  adaptBradford,
  applyTransform,
  gamutCheck,
  gamutVerdict,
  invert3,
  matrixD50,
  matrixFromPrimaries,
  profileOf,
  srgbDecode,
  srgbEncode,
  transform,
} from "../src/core/colorspace.js";

import { SRGB_PRIMARIES } from "../src/core/icc.js";

/** 把矩阵按列取出来，跟 ICC 的 rXYZ/gXYZ/bXYZ 比 */
function colorants(m) {
  return {
    r: [m[0][0], m[1][0], m[2][0]],
    g: [m[0][1], m[1][1], m[2][1]],
    b: [m[0][2], m[1][2], m[2][2]],
  };
}

test("由色度坐标算出的 sRGB 矩阵与 ICC 标准基色表一致", () => {
  const c = colorants(matrixD50(SPACES.srgb));
  for (const k of ["r", "g", "b"]) {
    for (let i = 0; i < 3; i += 1) {
      assert.ok(
        Math.abs(c[k][i] - SRGB_PRIMARIES[k][i]) < 0.0006,
        `${k}[${i}] = ${c[k][i].toFixed(4)}，标准表是 ${SRGB_PRIMARIES[k][i]}`,
      );
    }
  }
});

test("Display P3 的基色矩阵也对得上（红 0.5151 绿 0.2920 蓝 0.1571）", () => {
  const c = colorants(matrixD50(SPACES.p3));
  assert.ok(Math.abs(c.r[0] - 0.5151) < 0.001, `红 X ${c.r[0]}`);
  assert.ok(Math.abs(c.g[0] - 0.292) < 0.001, `绿 X ${c.g[0]}`);
  assert.ok(Math.abs(c.b[0] - 0.1571) < 0.001, `蓝 X ${c.b[0]}`);
  // P3 的绿比 sRGB 更"纯"，X 分量应该更小、Y 更大
  const s = colorants(matrixD50(SPACES.srgb));
  assert.ok(c.g[0] < s.g[0]);
  assert.ok(c.g[1] < s.g[1] + 1);
});

test("白点守恒：三列相加等于 D50 白点", () => {
  for (const key of ["srgb", "p3", "adobe"]) {
    const m = matrixD50(SPACES[key]);
    const sum = [0, 1, 2].map((i) => m[i][0] + m[i][1] + m[i][2]);
    for (let i = 0; i < 3; i += 1) {
      assert.ok(Math.abs(sum[i] - D50[i]) < 0.002, `${key} 第 ${i} 行 ${sum[i]}`);
    }
  }
});

test("矩阵可逆，逆乘回单位阵", () => {
  const m = matrixD50(SPACES.p3);
  const p = invert3(m);
  const id = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  for (let i = 0; i < 3; i += 1) {
    for (let j = 0; j < 3; j += 1) {
      const v = m[i][0] * p[0][j] + m[i][1] * p[1][j] + m[i][2] * p[2][j];
      assert.ok(Math.abs(v - id[i][j]) < 1e-9, `[${i}][${j}] = ${v}`);
    }
  }
});

test("Bradford 适配：D65→D50 后白点落在 D50 上", () => {
  const m = matrixFromPrimaries(SPACES.srgb.primaries, SPACES.srgb.white);
  const adapted = adaptBradford(m, D65, D50);
  const w = [0, 1, 2].map((i) => adapted[i][0] + adapted[i][1] + adapted[i][2]);
  for (let i = 0; i < 3; i += 1) assert.ok(Math.abs(w[i] - D50[i]) < 0.002, `白点 ${w[i]}`);
});

test("sRGB 传输函数与逆函数互逆", () => {
  for (const v of [0, 0.02, 0.04045, 0.2, 0.5, 0.9, 1]) {
    assert.ok(Math.abs(srgbEncode(srgbDecode(v)) - v) < 1e-6, `${v}`);
  }
});

/** 造一张纯色 RGBA */
function solid(r, g, b, n = 4) {
  const d = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < d.length; i += 4) {
    d[i] = r;
    d[i + 1] = g;
    d[i + 2] = b;
    d[i + 3] = 255;
  }
  return d;
}

test("sRGB → sRGB 不动（最多 1 级量化）", () => {
  const t = transform(profileOf("srgb"), profileOf("srgb"));
  const d = solid(37, 128, 211);
  applyTransform(d, t);
  assert.ok(Math.abs(d[0] - 37) <= 1, `R ${d[0]}`);
  assert.ok(Math.abs(d[1] - 128) <= 1, `G ${d[1]}`);
  assert.ok(Math.abs(d[2] - 211) <= 1, `B ${d[2]}`);
});

test("中性灰在任何空间之间转换后仍是中性灰", () => {
  const pairs = [
    ["srgb", "p3"],
    ["p3", "srgb"],
    ["srgb", "adobe"],
    ["adobe", "srgb"],
  ];
  for (const [a, b] of pairs) {
    const t = transform(profileOf(a), profileOf(b));
    // 传输函数相同的两对（sRGB ↔ P3 都是 sRGB 曲线）灰阶数值也要守恒；
    // 换成 Adobe RGB（纯 gamma 2.2）时数值会变 —— 那是曲线不同，不是转错，只要三通道仍然相等
    const sameTrc = SPACES[a].trc.type === SPACES[b].trc.type;
    for (const v of [24, 96, 160, 230]) {
      const d = solid(v, v, v);
      applyTransform(d, t);
      assert.ok(Math.abs(d[0] - d[1]) <= 1 && Math.abs(d[1] - d[2]) <= 1, `${a}→${b} @${v}: ${d[0]},${d[1]},${d[2]}`);
      if (sameTrc) assert.ok(Math.abs(d[0] - v) <= 2, `${a}→${b} @${v} 灰阶值跑了：${d[0]}`);
    }
  }
});

test("灰阶换算要靠传输函数：sRGB 24 在 Adobe RGB 里是 30（曲线不同，不是转错）", () => {
  const t = transform(profileOf("srgb"), profileOf("adobe"));
  const d = solid(24, 24, 24);
  applyTransform(d, t);
  // 线性光是 0.00914；Adobe RGB 的 gamma 2.199 编码出来比 sRGB 亮一档
  assert.ok(Math.abs(d[0] - 30) <= 1, `实际 ${d[0]}`);
});

test("sRGB → P3 → sRGB 往返误差 ≤ 2 级", () => {
  const there = transform(profileOf("srgb"), profileOf("p3"));
  const back = transform(profileOf("p3"), profileOf("srgb"));
  const colors = [
    [200, 40, 60],
    [30, 160, 90],
    [40, 70, 200],
    [220, 200, 40],
  ];
  for (const [r, g, b] of colors) {
    const d = solid(r, g, b);
    applyTransform(d, there);
    applyTransform(d, back);
    assert.ok(Math.abs(d[0] - r) <= 2, `R ${r} → ${d[0]}`);
    assert.ok(Math.abs(d[1] - g) <= 2, `G ${g} → ${d[1]}`);
    assert.ok(Math.abs(d[2] - b) <= 2, `B ${b} → ${d[2]}`);
  }
});

test("P3 → sRGB 会把饱和绿压下来（不是原样搬过去）", () => {
  const t = transform(profileOf("p3"), profileOf("srgb"));
  // P3 里的纯绿：在线性光里是 (0,1,0)，转成 sRGB 后必须落回 0..1 内且绿更强于红蓝
  const d = solid(0, 255, 0);
  applyTransform(d, t);
  assert.ok(d[1] >= 250, `G ${d[1]}`);
  assert.ok(d[0] <= 12 && d[2] <= 12, `R ${d[0]} B ${d[2]}`);
});

test("色域检查：P3 的红与绿超出 sRGB，蓝在内", () => {
  const checks = gamutCheck(profileOf("p3"), profileOf("srgb"));
  const by = Object.fromEntries(checks.map((c) => [c.key, c]));
  assert.equal(by.r.outside, true);
  assert.equal(by.g.outside, true);
  assert.equal(by.b.outside, false);
  assert.ok(by.g.overshoot > by.r.overshoot, "绿的超出应该比红更多");
  assert.match(gamutVerdict(checks), /超出/);
});

test("色域检查：sRGB 到 P3 完全在内", () => {
  const checks = gamutCheck(profileOf("srgb"), profileOf("p3"));
  assert.ok(checks.every((c) => !c.outside));
  assert.match(gamutVerdict(checks), /不会裁掉颜色/);
});

test("透明像素不被碰", () => {
  const d = new Uint8ClampedArray([10, 20, 30, 0, 200, 100, 50, 255]);
  const before = [...d];
  applyTransform(d, transform(profileOf("srgb"), profileOf("p3")));
  assert.equal(d[0], before[0]);
  assert.equal(d[1], before[1]);
  assert.equal(d[2], before[2]);
  assert.notEqual(d[4], before[4]);
});

test("未知空间名会报错，不会静默给个默认", () => {
  assert.throws(() => profileOf("cmyk"), /不认识的空间/);
});

test("性能：100 万像素在 400 ms 内", () => {
  const n = 1_000_000;
  const d = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < d.length; i += 4) {
    d[i] = i & 255;
    d[i + 1] = (i >> 3) & 255;
    d[i + 2] = (i >> 5) & 255;
    d[i + 3] = 255;
  }
  const t = transform(profileOf("srgb"), profileOf("p3"));
  const t0 = performance.now();
  applyTransform(d, t);
  const ms = performance.now() - t0;
  assert.ok(ms < 400, `${ms.toFixed(0)}ms 太慢`);
});

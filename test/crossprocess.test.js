import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MAX_CAST,
  MIN_CONTRAST,
  STYLES,
  buildLuts,
  crossProcess,
  isIdentity,
  normalize,
  toneCurve,
} from "../src/core/crossprocess.js";

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** 造一张图：paint(x,y) 返回灰阶或 [r,g,b] / [r,g,b,a] */
function image(width, height, paint) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const v = paint(x, y);
      const p = (y * width + x) * 4;
      if (Array.isArray(v)) {
        data[p] = v[0];
        data[p + 1] = v[1];
        data[p + 2] = v[2];
        data[p + 3] = v.length > 3 ? v[3] : 255;
      } else {
        data[p] = v;
        data[p + 1] = v;
        data[p + 2] = v;
        data[p + 3] = 255;
      }
    }
  }
  return data;
}

const at = (data, width, x, y) => {
  const p = (y * width + x) * 4;
  return [data[p], data[p + 1], data[p + 2], data[p + 3]];
};

/** 灰度斜坡：x=0 是黑、x=width-1 是白 */
const ramp = (w = 256, h = 8) => image(w, h, (x) => Math.round((x / (w - 1)) * 255));

/** 一张纯灰（中性）图 */
const gray = (w, h, v) => image(w, h, () => v);

const luma = (px) => 0.299 * px[0] + 0.587 * px[1] + 0.114 * px[2];

test("normalize 把值夹回允许范围", () => {
  const o = normalize({ amount: 999, contrast: -20, cast: 500, fade: -3, style: "xxx" });
  assert.equal(o.amount, 100);
  assert.equal(o.contrast, MIN_CONTRAST);
  assert.equal(o.cast, MAX_CAST);
  assert.equal(o.fade, 0);
  assert.equal(o.style, "slide");
});

test("normalize 对空值、空串、不传参都回落到默认", () => {
  assert.deepEqual(normalize(), normalize(DEFAULT));
  assert.deepEqual(normalize({}), normalize(DEFAULT));
  const o = normalize({ amount: null, contrast: "", cast: undefined, fade: "" });
  assert.equal(o.amount, DEFAULT.amount);
  assert.equal(o.contrast, DEFAULT.contrast);
  assert.equal(o.cast, DEFAULT.cast);
  assert.equal(o.fade, DEFAULT.fade);
});

test("normalize 认得 negative 这个风格", () => {
  assert.equal(normalize({ style: "negative" }).style, "negative");
  assert.equal(normalize({ style: "slide" }).style, "slide");
});

test("isIdentity 只看强度", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity({ amount: 0 }), true);
  assert.equal(isIdentity({ amount: 0.4 }), true);
  assert.equal(isIdentity({ amount: 1 }), false);
  assert.equal(isIdentity({ amount: 60 }), false);
});

test("toneCurve 在 0 与 255 处不动，且全程单调不减", () => {
  for (const k of [0, 0.3, 0.7, 1]) {
    assert.equal(Math.round(toneCurve(0, k)), 0);
    assert.equal(Math.round(toneCurve(255, k)), 255);
    let prev = -1;
    for (let v = 0; v <= 255; v += 1) {
      const y = toneCurve(v, k);
      assert.ok(y >= prev - 1e-9, `k=${k} 在 ${v} 处回落`);
      prev = y;
    }
  }
});

test("toneCurve 的 k=0 就是直线", () => {
  for (let v = 0; v <= 255; v += 17) {
    assert.ok(Math.abs(toneCurve(v, 0) - v) < 1e-6);
  }
});

test("toneCurve 在中间调把对比拉出去：暗部更暗、亮部更亮", () => {
  const k = 0.8;
  assert.ok(toneCurve(64, k) < 64);
  assert.ok(toneCurve(192, k) > 192);
});

test("正片负冲：暗部偏青（蓝多于红），亮部偏黄（红多于蓝）", () => {
  const { r, b } = buildLuts({ ...DEFAULT, amount: 100, cast: 100, contrast: 55 });
  const dark = 40;
  const light = 215;
  assert.ok(b[dark] > r[dark] + 20, `暗部没偏青：r=${r[dark]} b=${b[dark]}`);
  assert.ok(r[light] > b[light] + 20, `亮部没偏黄：r=${r[light]} b=${b[light]}`);
});

test("红蓝两条曲线在中间调交叉（差值的符号翻转）", () => {
  const { r, b } = buildLuts({ ...DEFAULT, amount: 100, cast: 100 });
  let crossings = 0;
  for (let v = 1; v < 256; v += 1) {
    const prev = Math.sign(b[v - 1] - r[v - 1]);
    const now = Math.sign(b[v] - r[v]);
    if (prev !== 0 && now !== 0 && prev !== now) crossings += 1;
  }
  assert.ok(crossings >= 1, `红蓝没有交叉，crossings=${crossings}`);
});

test("casting 0 时三个通道几乎重合（只剩对比）", () => {
  const { r, g, b } = buildLuts({ ...DEFAULT, amount: 100, cast: 0, contrast: 50 });
  for (const v of [0, 32, 96, 160, 224, 255]) {
    assert.ok(Math.abs(r[v] - g[v]) <= 1);
    assert.ok(Math.abs(g[v] - b[v]) <= 1);
  }
});

test("负片正冲比正片负冲平：中间调离 128 更近", () => {
  const slide = buildLuts({ ...DEFAULT, amount: 100, style: "slide", contrast: 100 });
  const neg = buildLuts({ ...DEFAULT, amount: 100, style: "negative", contrast: 100 });
  const dev = (lut) => Math.abs(lut.r[40] - 40) + Math.abs(lut.r[215] - 215);
  assert.ok(dev(neg) < dev(slide), `neg=${dev(neg)} slide=${dev(slide)}`);
});

test("抬黑位让最暗处不再纯黑", () => {
  const plain = buildLuts({ ...DEFAULT, amount: 100, fade: 0 });
  const faded = buildLuts({ ...DEFAULT, amount: 100, fade: 100 });
  assert.equal(plain.r[0], buildLuts({ ...DEFAULT, amount: 100, fade: 0 }).r[0]);
  assert.ok(faded.r[0] > plain.r[0] + 10, `fade 没抬黑位：${plain.r[0]} -> ${faded.r[0]}`);
});

test("强度 0 一个字节都不动", () => {
  const data = ramp();
  const copy = Uint8ClampedArray.from(data);
  const res = crossProcess(data, 256, 8, DEFAULT);
  assert.equal(res.touched, 0);
  assert.deepEqual(Array.from(data), Array.from(copy));
});

test("强度 100 时中性灰被染上偏色", () => {
  const data = gray(16, 16, 128);
  crossProcess(data, 16, 16, { ...DEFAULT, amount: 100, cast: 100 });
  const px = at(data, 16, 8, 8);
  assert.notEqual(px[0], px[2]);
});

test("强度是比例：50% 的结果夹在 0% 与 100% 之间", () => {
  const make = () => gray(8, 8, 96);
  const a = make();
  const b = make();
  const c = make();
  crossProcess(a, 8, 8, { ...DEFAULT, amount: 0 });
  crossProcess(b, 8, 8, { ...DEFAULT, amount: 50, cast: 100 });
  crossProcess(c, 8, 8, { ...DEFAULT, amount: 100, cast: 100 });
  const pa = at(a, 8, 4, 4);
  const pb = at(b, 8, 4, 4);
  const pc = at(c, 8, 4, 4);
  const mid = (pa[2] + pc[2]) / 2;
  assert.ok(Math.abs(pb[2] - mid) <= 2, `50% 不在中间：${pa[2]} / ${pb[2]} / ${pc[2]}`);
});

test("斜坡走完一趟，暗部到亮部的色偏方向真的翻过来", () => {
  const data = ramp(256, 8);
  crossProcess(data, 256, 8, { ...DEFAULT, amount: 100, cast: 100, contrast: 40, fade: 0 });
  const dark = at(data, 256, 12, 4);
  const light = at(data, 256, 243, 4);
  assert.ok(dark[2] > dark[0], `暗部应偏蓝：${dark}`);
  assert.ok(light[0] > light[2], `亮部应偏红：${light}`);
});

test("透明像素原样保留，alpha 不改", () => {
  const data = image(4, 1, () => [120, 90, 60, 0]);
  const copy = Uint8ClampedArray.from(data);
  const res = crossProcess(data, 4, 1, { ...DEFAULT, amount: 100, cast: 100 });
  assert.equal(res.touched, 0);
  assert.deepEqual(Array.from(data), Array.from(copy));
});

test("半透明像素会被改色，但 alpha 保持", () => {
  const data = image(4, 1, () => [120, 90, 60, 128]);
  crossProcess(data, 4, 1, { ...DEFAULT, amount: 100, cast: 100 });
  const px = at(data, 4, 0, 0);
  assert.equal(px[3], 128);
  assert.notDeepEqual(px.slice(0, 3), [120, 90, 60]);
});

test("纯黑与纯白不会被推成负值或溢出", () => {
  const data = image(4, 2, (x, y) => (y === 0 ? 0 : 255));
  crossProcess(data, 4, 2, { ...DEFAULT, amount: 100, cast: 100, contrast: 100, fade: 100 });
  for (let i = 0; i < data.length; i += 1) {
    assert.ok(data[i] >= 0 && data[i] <= 255, `越界：${data[i]}`);
  }
});

test("两种风格出来的结果不一样", () => {
  const slide = gray(8, 8, 140);
  const neg = gray(8, 8, 140);
  crossProcess(slide, 8, 8, { ...DEFAULT, amount: 100, style: "slide", cast: 80 });
  crossProcess(neg, 8, 8, { ...DEFAULT, amount: 100, style: "negative", cast: 80 });
  assert.notDeepEqual(at(slide, 8, 4, 4), at(neg, 8, 4, 4));
});

test("负片正冲整体往品红走：红蓝都高于绿", () => {
  const data = gray(8, 8, 128);
  crossProcess(data, 8, 8, { ...DEFAULT, amount: 100, style: "negative", cast: 100, contrast: 0 });
  const px = at(data, 8, 4, 4);
  assert.ok(px[0] > px[1], `红应高于绿：${px}`);
  assert.ok(px[2] > px[1], `蓝应高于绿：${px}`);
});

test("同一个输入跑两次结果一致", () => {
  const a = ramp();
  const b = ramp();
  crossProcess(a, 256, 8, { ...DEFAULT, amount: 70, cast: 80, contrast: 60, fade: 20 });
  crossProcess(b, 256, 8, { ...DEFAULT, amount: 70, cast: 80, contrast: 60, fade: 20 });
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("空输入与 1×1 不崩", () => {
  assert.equal(crossProcess(new Uint8ClampedArray(0), 0, 0, DEFAULT).touched, 0);
  const one = image(1, 1, () => 128);
  const res = crossProcess(one, 1, 1, { ...DEFAULT, amount: 100 });
  assert.equal(one.length, 4);
  assert.equal(res.amount, 100);
});

test("返回值带上实际生效的强度与风格", () => {
  const data = ramp();
  const res = crossProcess(data, 256, 8, { ...DEFAULT, amount: 40, style: "negative" });
  assert.equal(res.amount, 40);
  assert.equal(res.style, "negative");
  assert.ok(res.touched > 0);
});

test("STYLES 常量自洽", () => {
  assert.equal(STYLES.length, 2);
  assert.deepEqual(STYLES.map((s) => s.key), ["slide", "negative"]);
});

test("对比滑杆越高，暗部被压得越狠", () => {
  const low = buildLuts({ ...DEFAULT, amount: 100, contrast: 0, cast: 60 });
  const high = buildLuts({ ...DEFAULT, amount: 100, contrast: 100, cast: 60 });
  assert.ok(high.g[70] < low.g[70], `对比 100 的暗部应更暗：${low.g[70]} -> ${high.g[70]}`);
});

test("抬黑位同时把亮位往下压：最亮处不再 255", () => {
  const { r } = buildLuts({ ...DEFAULT, amount: 100, fade: 100, cast: 0 });
  assert.ok(r[255] < 255, `亮位没被压：${r[255]}`);
});

test("色偏滑杆是线性比例：100 的偏移约是 50 的两倍", () => {
  const half = buildLuts({ ...DEFAULT, amount: 100, cast: 50, contrast: 50 });
  const full = buildLuts({ ...DEFAULT, amount: 100, cast: 100, contrast: 50 });
  const base = buildLuts({ ...DEFAULT, amount: 100, cast: 0, contrast: 50 });
  const dHalf = half.b[32] - base.b[32];
  const dFull = full.b[32] - base.b[32];
  assert.ok(dFull > 0 && dHalf > 0);
  assert.ok(dFull / dHalf > 1.6 && dFull / dHalf < 2.4, `比例不对：${dHalf} -> ${dFull}`);
});

test("偏色本身不太改亮度：对比关掉后，中性图前后亮度差小于 8", () => {
  const data = gray(16, 16, 150);
  const before = luma(at(data, 16, 8, 8));
  crossProcess(data, 16, 16, { ...DEFAULT, amount: 100, cast: 60, contrast: 0 });
  const after = luma(at(data, 16, 8, 8));
  assert.ok(Math.abs(after - before) < 8, `亮度跑太远：${before} -> ${after}`);
});

test("clamp 行为与实现一致（越界不溢出）", () => {
  assert.equal(clamp(300, 0, 255), 255);
  assert.equal(clamp(-5, 0, 255), 0);
});

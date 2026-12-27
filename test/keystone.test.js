// 梯形校正：把拍歪的矩形拉正。
//
// 这个模块最容易错的地方：
//   1. 正反映射搞反 —— 遍历源像素写输出，拉伸的地方会留下没写过的空洞
//   2. 直线变弯 —— 用双线性而不是射影变换，边上是直线但内部会有轻微弯曲，
//      测「竖线在每一行的位置一致」能抓住真正掰弯的实现
//   3. 角滑杆和边滑杆重复计算 —— 同一份位移算两次，滑杆手感翻倍
//   4. 四角拖成交叉（自交）时输出一片黑 —— 该退回原图

import test from "node:test";
import assert from "node:assert/strict";

import {
  CORNERS,
  DEFAULT,
  cornersOf,
  describe,
  isDegenerate,
  isIdentity,
  keystone,
  normalize,
  outputSize,
  skewOf,
} from "../src/core/keystone.js";

/* ---------------- 造图 ---------------- */

/** 竖条纹图。条纹做宽（7px），免得 1px 线被双线性插值摊没。 */
function stripes(w = 80, h = 60) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const j = (y * w + x) * 4;
      const band = (x >= 18 && x <= 24) || (x >= 38 && x <= 44) || (x >= 58 && x <= 64);
      data[j] = data[j + 1] = data[j + 2] = band ? 255 : 20;
      data[j + 3] = 255;
    }
  }
  return { data, w, h };
}

/** 取某行里所有亮像素的 x。 */
function litRow(img, W, y) {
  const out = [];
  for (let x = 0; x < W; x++) if (img[(y * W + x) * 4] > 128) out.push(x);
  return out;
}

/** 取某列里所有亮像素的 y。 */
function litCol(img, W, H, x) {
  const out = [];
  for (let y = 0; y < H; y++) if (img[(y * W + x) * 4] > 128) out.push(y);
  return out;
}

/* ---------------- 枚举与归一化 ---------------- */

test("CORNERS 四个角都在", () => {
  assert.deepEqual(CORNERS, ["tl", "tr", "br", "bl"]);
});

test("DEFAULT 必须是恒等 —— 它会进工作区初始状态", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(DEFAULT.rotate, 0);
  for (const k of ["tl", "tr", "br", "bl", "top", "bottom", "left", "right"]) {
    assert.equal(DEFAULT[k], 0, `${k} 该是 0`);
  }
});

test("normalize 把越界值夹到 ±50", () => {
  const o = normalize({ top: 999, bottom: -999, tl: 60, rotate: 90 });
  assert.equal(o.top, 50);
  assert.equal(o.bottom, -50);
  assert.equal(o.tl, 50);
  assert.equal(o.rotate, 15);
});

test("normalize 认不出的 keep / edge 回落默认", () => {
  const o = normalize({ keep: "zzz", edge: "nope" });
  assert.equal(o.keep, "stretch");
  assert.equal(o.edge, "clamp");
});

test("normalize 吃空字符串和 null", () => {
  const o = normalize({ top: "", bottom: null, left: undefined, rotate: "abc" });
  assert.equal(o.top, 0);
  assert.equal(o.bottom, 0);
  assert.equal(o.left, 0);
  assert.equal(o.rotate, 0);
});

test("isIdentity 任一非零就不是恒等", () => {
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity({ top: 1 }), false);
  assert.equal(isIdentity({ rotate: 0.5 }), false);
  assert.equal(isIdentity({ br: -2 }), false);
});

/* ---------------- 四角坐标 ---------------- */

test("不动时四角正好是画面四角", () => {
  const c = cornersOf(80, 60, DEFAULT);
  assert.deepEqual(c.tl, { x: 0, y: 0 });
  assert.deepEqual(c.tr, { x: 80, y: 0 });
  assert.deepEqual(c.br, { x: 80, y: 60 });
  assert.deepEqual(c.bl, { x: 0, y: 60 });
});

test("按短边折算：80×60 的图收 10% 是 6 像素", () => {
  const c = cornersOf(80, 60, { top: 10 });
  assert.equal(c.tl.y, 6, "短边 60 的 10% = 6");
  assert.equal(c.tr.y, 6);
  assert.equal(c.tl.x, 0, "上边不该动左右");
});

test("横图和竖图的手感一致（都按短边）", () => {
  const wide = cornersOf(200, 100, { top: 10 });
  const tall = cornersOf(100, 200, { top: 10 });
  assert.equal(wide.tl.y, 10, "短边 100 的 10% = 10");
  assert.equal(tall.tl.y, 10, "短边 100 的 10% = 10");
});

test("角滑杆和边滑杆是相加的，不是各算一半", () => {
  // 第一版把角的量摊进边里再补一次，同一份位移算了两遍
  const onlyEdge = cornersOf(100, 100, { top: 10 });
  const both = cornersOf(100, 100, { top: 10, tl: 10 });
  assert.equal(onlyEdge.tl.y, 10);
  assert.equal(both.tl.y, 20, `边 10 + 角 10 该是 20，得到 ${both.tl.y}`);
  assert.equal(both.tl.x, 10, "左上角的 x 也该动");
  assert.equal(both.tr.y, 10, "右上角只受上边影响");
});

test("left 只动左边两个角", () => {
  const c = cornersOf(100, 100, { left: 20 });
  assert.equal(c.tl.x, 20);
  assert.equal(c.bl.x, 20);
  assert.equal(c.tr.x, 100, "右边不该动");
  assert.equal(c.br.x, 100);
});

test("四个角滑杆各自独立", () => {
  const c = cornersOf(100, 100, { tl: 10, tr: 20, br: 30, bl: 40 });
  assert.equal(c.tl.x, 10);
  assert.equal(c.tr.x, 80, `100-20=${80}`);
  assert.equal(c.br.x, 70, `100-30=${70}`);
  assert.equal(c.bl.x, 40);
});

/* ---------------- 退化检测 ---------------- */

test("正常四边形不算退化", () => {
  assert.equal(isDegenerate(cornersOf(100, 100, DEFAULT)), false);
  assert.equal(isDegenerate(cornersOf(100, 100, { top: 30 })), false);
});

test("角拖成交叉算退化", () => {
  // 左上收到右边、右上收到左边 —— 自交
  const c = cornersOf(100, 100, { tl: 50, tr: 50, bl: 50, br: 50 });
  // 收到 50% 短边 = 50px，tl.x=50, tr.x=50，x 相等已经退化
  assert.equal(isDegenerate(c), true, JSON.stringify(c));
});

test("退化成线也算退化", () => {
  const line = { tl: { x: 0, y: 0 }, tr: { x: 0, y: 0 }, br: { x: 0, y: 0 }, bl: { x: 0, y: 0 } };
  assert.equal(isDegenerate(line), true);
});

/* ---------------- 输出尺寸 ---------------- */

test("不动时输出尺寸等于原图", () => {
  const s = outputSize(80, 60, DEFAULT);
  assert.deepEqual(s, { width: 80, height: 60 });
});

test("输出尺寸恒等于输入尺寸 —— 管线里的效果都不改画布大小", () => {
  // 第一版让输出跟着校正后的四边形变（上边收 30% 高度就从 60 变成 42），
  // 结果接不进 pipeline：px 链是 (d, w, h) => 原地改 d，尺寸固定。
  // 想改尺寸要走 state.resize，那是另一套东西。
  for (const o of [
    { top: 30 },
    { left: 20, right: 20 },
    { top: 30, keep: "crop" },
    { tl: 40, br: 40 },
  ]) {
    assert.deepEqual(outputSize(80, 60, o), { width: 80, height: 60 }, JSON.stringify(o));
    assert.deepEqual(outputSize(100, 100, o), { width: 100, height: 100 }, JSON.stringify(o));
  }
});

test("outputSize 也吃不带参数", () => {
  assert.deepEqual(outputSize(80, 60), { width: 80, height: 60 });
});

test("keep=crop 与 stretch 输出的尺寸相同，只是内容铺法不同", () => {
  const { data, w, h } = stripes();
  const a = keystone(data, w, h, { ...DEFAULT, top: 20, keep: "stretch" });
  const b = keystone(data, w, h, { ...DEFAULT, top: 20, keep: "crop" });
  assert.equal(a.length, b.length, "两种策略输出一样大");
  assert.notDeepEqual(Array.from(a), Array.from(b), "内容该不一样");
});

/* ---------------- 校正本身 ---------------- */

test("不动时输出等于输入（逐字节）", () => {
  const { data, w, h } = stripes();
  const out = keystone(data, w, h, DEFAULT);
  assert.deepEqual(Array.from(out), Array.from(data));
});

test("不动传入的数组", () => {
  const { data, w, h } = stripes();
  const before = Array.from(data);
  keystone(data, w, h, { top: 30 });
  assert.deepEqual(Array.from(data), before);
});

test("**竖线校正后仍然是竖线** —— 这是「校正」不是「掰弯」的判据", () => {
  const { data, w, h } = stripes();
  const o = { ...DEFAULT, top: 30 };
  const out = keystone(data, w, h, o);
  const rows = [1, 10, 20, 30, 55].filter((y) => y < h);
  const first = litRow(out, w, rows[0]).join(",");
  assert.ok(first.length > 0, "该有亮像素");
  for (const y of rows) {
    assert.equal(litRow(out, w, y).join(","), first, `第 ${y} 行的亮位置跟第 ${rows[0]} 行不一致`);
  }
});

test("竖线在正确的 x 上（没被平移）", () => {
  const { data, w, h } = stripes();
  const o = { ...DEFAULT, top: 30 };
  const out = keystone(data, w, h, o);
  const row = litRow(out, w, Math.floor(h / 2));
  // 原图三条带：18-24、38-44、58-64
  assert.ok(row.includes(20), `该有 x=20，得到 ${row.join(",")}`);
  assert.ok(row.includes(40), `该有 x=40`);
  assert.ok(row.includes(60), `该有 x=60`);
});

test("左收 20% 后画面仍然铺满，没有空洞", () => {
  const { data, w, h } = stripes();
  const o = { ...DEFAULT, left: 20 };
  const out = keystone(data, w, h, o);
  // 每一行都该有非背景色
  let empty = 0;
  for (let y = 0; y < h; y++) {
    let any = false;
    for (let x = 0; x < w; x++) {
      if (out[(y * w + x) * 4] > 128) {
        any = true;
        break;
      }
    }
    if (!any) empty += 1;
  }
  assert.equal(empty, 0, `${empty} 行是空的 —— 反向映射写错了`);
});

test("alpha 保持不透明", () => {
  const { data, w, h } = stripes();
  const o = { ...DEFAULT, top: 20 };
  const out = keystone(data, w, h, o);
  for (let i = 0; i < w * h; i++) {
    assert.equal(out[i * 4 + 3], 255, `像素 ${i} 的 alpha 变了`);
  }
});

test("rotate 会让横线倾斜", () => {
  const w = 60;
  const h = 60;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const j = (y * w + x) * 4;
      const band = y >= 25 && y <= 34;
      data[j] = data[j + 1] = data[j + 2] = band ? 255 : 20;
      data[j + 3] = 255;
    }
  }
  const o = { ...DEFAULT, rotate: 10 };
  const out = keystone(data, w, h, o);
  // 转 10 度后，每列里亮像素的 y 中心应该随 x 变化
  const centers = [];
  for (const x of [5, 30, 55]) {
    const col = litCol(out, w, h, x);
    if (col.length) centers.push(col.reduce((a, b) => a + b, 0) / col.length);
  }
  assert.ok(centers.length >= 2, `该采到至少两列，得到 ${JSON.stringify(centers)}`);
  assert.ok(Math.abs(centers[0] - centers[centers.length - 1]) > 2, `倾斜后各列中心该不同：${JSON.stringify(centers)}`);
});

test("反向映射不该采出界 —— 每一行都没有透明像素", () => {
  const { data, w, h } = stripes();
  const o = { ...DEFAULT, top: 45, edge: "transparent" };
  const out = keystone(data, w, h, o);
  // 遍历的是输出像素、采的是四边形内部，本来就不该越界。
  // 第一版在最后一列全变透明：u 算出 80.0000001，被判成越界。
  let transparent = 0;
  for (let i = 0; i < w * h; i++) if (out[i * 4 + 3] === 0) transparent += 1;
  assert.equal(transparent, 0, `${transparent} 个像素越界了（边界容差没加）`);
});

test("数据比尺寸短时返回空而不是抛", () => {
  const out = keystone(new Uint8ClampedArray(10), 80, 60, { top: 30 });
  assert.ok(out instanceof Uint8ClampedArray);
  assert.equal(out.length, 80 * 60 * 4);
});

test("退化时不输出一片黑", () => {
  const { data, w, h } = stripes();
  const o = { ...DEFAULT, tl: 50, tr: 50, bl: 50, br: 50 };
  const out = keystone(data, w, h, o);
  let lit = 0;
  for (let i = 0; i < out.length; i += 4) if (out[i] > 128) lit += 1;
  assert.ok(lit > 0, "退化时该退回原图，不该全黑");
});

/* ---------------- 统计与文案 ---------------- */

test("skewOf 不动时四条边就是原尺寸", () => {
  const s = skewOf(80, 60, DEFAULT);
  assert.equal(s.topLen, 80);
  assert.equal(s.botLen, 80);
  assert.equal(s.leftLen, 60);
  assert.equal(s.rightLen, 60);
  assert.equal(s.sideSkew, 0, "上下等长 = 没有侧倒");
  assert.equal(s.topSkew, 0, "左右等高 = 没有前后倒");
  assert.equal(s.aspect, 80 / 60);
});

test("skewOf：收 top 时左右边一起变短，上下边长度不变", () => {
  // 这一点第一版说错了：我拿 leftLen/rightLen 当「歪了多少」，收 top 时它恒等于 1，
  // 看起来像没歪，实际上画面已经被切掉一条了。现在只报事实。
  const s = skewOf(80, 60, { top: 30 });
  assert.equal(s.topLen, 80, "上边长度不变 —— 收的是 y 不是 x");
  assert.equal(s.botLen, 80);
  assert.equal(s.leftLen, 42, "60-18=42");
  assert.equal(s.rightLen, 42);
  assert.equal(s.sideSkew, 0, "上下边等长，所以不算侧倒");
  assert.equal(s.topSkew, 0, "左右边也等长");
});

test("skewOf：只收左上角，上边变短、侧倒量出现", () => {
  const s = skewOf(100, 100, { tl: 20 });
  // 左上角的 x 和 y 各收 20，所以上边是 (20,20)→(100,0)，
  // 长度 √(80²+20²) = 82.46 —— 不是 100-20=80。
  assert.ok(Math.abs(s.topLen - Math.hypot(80, 20)) < 1e-6, `上边 ${s.topLen}`);
  assert.equal(s.botLen, 100, "下边不动");
  assert.ok(s.sideSkew > 17 && s.sideSkew < 18, `侧倒量 ${s.sideSkew}`);
});

test("skewOf：只收左边，上边变短但上下仍等长", () => {
  const s = skewOf(100, 100, { left: 20 });
  assert.equal(s.topLen, 80);
  assert.equal(s.botLen, 80);
  assert.equal(s.sideSkew, 0);
});

test("describe：没校正时说原样", () => {
  assert.match(describe(DEFAULT), /原样/);
  assert.match(describe({}), /原样/);
});

test("describe：说清楚收了哪条边", () => {
  const t = describe({ top: 20, rotate: 5 });
  assert.match(t, /上边收 20%/);
  assert.match(t, /旋转 5°/);
});

test("describe：角也说得出来", () => {
  const t = describe({ tl: 10 });
  assert.match(t, /TL/);
  assert.match(t, /10%/);
});

/* ---------------- 跟已有几项对表 ---------------- */

test("跟 meshwarp 的分工：那边是网格控制点，这边是四角透视", async () => {
  const fs = await import("node:fs");
  const mw = fs.readFileSync(new URL("../src/core/meshwarp.js", import.meta.url), "utf8");
  assert.ok(mw.includes("PRESETS"), "meshwarp 该有预设网格");
  assert.ok(mw.includes("NODES"), "meshwarp 该有多节点");
  const self = fs.readFileSync(new URL("../src/core/keystone.js", import.meta.url), "utf8");
  assert.ok(!self.includes("PRESETS"), "本模块不该有网格预设");
  assert.ok(self.includes("CORNERS"), "本模块该是四角");
});

test("keystone.js 的 DEFAULT 全是零 —— 它会进工作区初始状态", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("../src/core/keystone.js", import.meta.url), "utf8");
  const m = src.match(/export const DEFAULT = \{([\s\S]*?)\};/);
  assert.ok(m, "该有 DEFAULT");
  // 除了字符串字段，数字字段都该是 0
  for (const k of ["tl", "tr", "br", "bl", "top", "bottom", "left", "right", "rotate"]) {
    const re = new RegExp(`\\b${k}:\\s*([-\\d.]+)`);
    const hit = m[1].match(re);
    assert.ok(hit, `DEFAULT 里该有 ${k}`);
    assert.equal(Number(hit[1]), 0, `${k} 该是 0，得到 ${hit[1]}`);
  }
});

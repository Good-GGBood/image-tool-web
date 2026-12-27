// 「套用到全部」的纯计算部分。
//
// 这个模块要钉死三件事：
//   1. 哪些参数不能跨图复用（位置类）—— 多套一个就是套错地方，少套一个就是漏功能
//   2. 每张图的 state 怎么重建 —— crop 必须按本图全幅，缩放只给宽度时高度必须留空
//   3. 「调过没有」怎么判断 —— amount>0 这个启发式是错的，有真实反例

import test from "node:test";
import assert from "node:assert/strict";

import {
  POSITION_BOUND,
  POSITION_LABELS,
  describeActive,
  differsFromDefault,
  overridesForAll,
  stateFor,
} from "../src/core/applyall.js";

/* ---------------- 位置类表 ---------------- */

test("位置类参数表包含全部已知的「按图存坐标」项", () => {
  const expected = [
    "regions",
    "annotate",
    "clone",
    "inpaint",
    "liquify",
    "mask",
    "meshwarp",
    "loupe",
    "radialfilter",
    "shape",
    "typeset",
  ];
  for (const k of expected) assert.ok(POSITION_BOUND.includes(k), `POSITION_BOUND 缺 ${k}`);
  assert.equal(POSITION_BOUND.length, expected.length, "POSITION_BOUND 多了没有对应功能的键");
  assert.equal(new Set(POSITION_BOUND).size, POSITION_BOUND.length, "有重复项");
});

test("位置类表与面板上那句说明一一对应", () => {
  assert.equal(POSITION_LABELS.length, POSITION_BOUND.length, "标签数量跟键数量不一致，面板会漏说一个");
});

test("位置类表里不含纯参数型效果", () => {
  for (const k of ["adjust", "toning", "grain", "tilt", "separation", "sharpen", "curves"]) {
    assert.ok(!POSITION_BOUND.includes(k), `${k} 不该被当成位置类屏蔽掉`);
  }
});

test("overridesForAll 把位置类全设为 null，不多不少", () => {
  const o = overridesForAll();
  for (const k of POSITION_BOUND) {
    assert.ok(k in o, `overridesForAll 漏了 ${k}`);
    assert.equal(o[k], null, `${k} 应该是 null`);
  }
  assert.equal(Object.keys(o).length, POSITION_BOUND.length, "多写了键会强制覆盖用户调好的参数");
});

/* ---------------- 每张图的 state ---------------- */

test("stateFor：crop 用这张图自己的全幅", () => {
  assert.deepEqual(stateFor({ width: 4000, height: 3000 }, null).crop, { x: 0, y: 0, w: 4000, h: 3000 });
});

test("stateFor：crop 绝不沿用上一张的矩形", () => {
  const cur = { crop: { x: 100, y: 50, w: 400, h: 300 }, rotate: 0 };
  assert.deepEqual(stateFor({ width: 4000, height: 3000 }, cur).crop, { x: 0, y: 0, w: 4000, h: 3000 });
});

test("stateFor：旋转/翻转沿用当前设置", () => {
  const s = stateFor({ width: 100, height: 80 }, { rotate: 90, flipH: true, flipV: false });
  assert.equal(s.rotate, 90);
  assert.equal(s.flipH, true);
  assert.equal(s.flipV, false);
});

test("stateFor：旋转归一化到 0–359", () => {
  assert.equal(stateFor({ width: 10, height: 10 }, { rotate: -90 }).rotate, 270);
  assert.equal(stateFor({ width: 10, height: 10 }, { rotate: 450 }).rotate, 90);
  assert.equal(stateFor({ width: 10, height: 10 }, { rotate: 360 }).rotate, 0);
});

test("stateFor：只给宽度的缩放保留宽度、高度留空", () => {
  // 留空 -> outputSize 按这张图的比例算；留着绝对高度 -> 所有图被拉成同一高度
  assert.deepEqual(stateFor({ width: 4000, height: 3000 }, { resize: { w: 1200, h: 0 } }).resize, { w: 1200 });
});

test("stateFor：宽高都给时原样保留", () => {
  assert.deepEqual(stateFor({ width: 4000, height: 3000 }, { resize: { w: 1200, h: 900 } }).resize, {
    w: 1200,
    h: 900,
  });
});

test("stateFor：没有缩放时 resize 是 null", () => {
  assert.equal(stateFor({ width: 10, height: 10 }, {}).resize, null);
  assert.equal(stateFor({ width: 10, height: 10 }, { resize: null }).resize, null);
  assert.equal(stateFor({ width: 10, height: 10 }, { resize: { w: 0 } }).resize, null);
});

test("stateFor：退化尺寸不会产生 0 或负数的 crop", () => {
  for (const doc of [{ width: 0, height: 0 }, { width: -5, height: 3 }, {}, null]) {
    const s = stateFor(doc, null);
    assert.ok(s.crop.w >= 1 && s.crop.h >= 1, `crop 尺寸非法: ${JSON.stringify(s.crop)}`);
    assert.ok(Number.isFinite(s.crop.w) && Number.isFinite(s.crop.h));
  }
});

test("stateFor：小数尺寸取整", () => {
  const s = stateFor({ width: 100.6, height: 80.2 }, null);
  assert.equal(s.crop.w, 101);
  assert.equal(s.crop.h, 80);
});

/* ---------------- 跟默认值比 ---------------- */

test("differsFromDefault：同一个引用算没变", () => {
  const d = { amount: 0 };
  assert.equal(differsFromDefault(d, d), false);
});

test("differsFromDefault：数值不同算变", () => {
  assert.equal(differsFromDefault({ amount: 5 }, { amount: 0 }), true);
  assert.equal(differsFromDefault({ amount: 0 }, { amount: 0 }), false);
});

test("differsFromDefault：嵌套对象逐层比", () => {
  const def = { amount: 0, curve: { a: 1, b: [1, 2, 3] } };
  assert.equal(differsFromDefault({ amount: 0, curve: { a: 1, b: [1, 2, 3] } }, def), false);
  assert.equal(differsFromDefault({ amount: 0, curve: { a: 1, b: [1, 2, 4] } }, def), true);
  assert.equal(differsFromDefault({ amount: 0, curve: { a: 2, b: [1, 2, 3] } }, def), true);
});

test("differsFromDefault：数组长度不同算变", () => {
  assert.equal(differsFromDefault([1, 2], [1, 2, 3]), true);
});

test("differsFromDefault：键多了少了都算变", () => {
  assert.equal(differsFromDefault({ a: 1, b: 2 }, { a: 1 }), true);
  assert.equal(differsFromDefault({ a: 1 }, { a: 1, b: 2 }), true);
});

test("differsFromDefault：null/undefined 不炸", () => {
  assert.equal(differsFromDefault(null, null), false);
  assert.equal(differsFromDefault(undefined, undefined), false);
  assert.equal(differsFromDefault(null, { a: 1 }), true);
});

/* ---------------- 「调过没有」 ---------------- */

test("describeActive：全默认时报「什么都没调」", () => {
  const ws = {
    state: { crop: { x: 0, y: 0, w: 10, h: 10 }, rotate: 0, flipH: false, flipV: false, resize: null },
    adjust: { brightness: 1, contrast: 1, saturation: 1, warmth: 0, vignette: 0 },
    wb: { r: 1, g: 1, b: 1 },
    hue: { rotate: 0, band: null },
    curves: { points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] },
    sharpen: { amount: 0 },
    clahe: { amount: 0 },
    toning: { amount: 0 },
    grain: { amount: 0 },
    watermark: { text: "" },
  };
  const defaults = {
    toning: { amount: 0 },
    grain: { amount: 0 },
    adjust: { brightness: 1, contrast: 1, saturation: 1, warmth: 0, vignette: 0 },
    wb: { r: 1, g: 1, b: 1 },
    hue: { rotate: 0, band: null },
    sharpen: { amount: 0 },
    clahe: { amount: 0 },
    curves: { points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] },
  };
  const r = describeActive(ws, defaults);
  assert.deepEqual(r.labels, []);
  assert.equal(r.effectCount, 0);
});

test("describeActive：认得每一个基础项", () => {
  // 默认值用各模块真实的 DEFAULT 形状 —— 用 {amount:0} 去比 adjust 是错的，
  // adjust 根本没有 amount 字段（它是 brightness/contrast/saturation/warmth/vignette）
  const D = {
    adjust: { brightness: 1, contrast: 1, saturation: 1, warmth: 0, vignette: 0 },
    wb: { r: 1, g: 1, b: 1 },
    hue: { rotate: 0, band: null },
    sharpen: { amount: 0 },
    clahe: { amount: 0 },
    curves: { points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] },
  };
  const cases = [
    [{ state: { rotate: 90 } }, "旋转/翻转/缩放"],
    [{ state: { flipH: true } }, "旋转/翻转/缩放"],
    [{ state: { resize: { w: 100 } } }, "旋转/翻转/缩放"],
    [{ adjust: { brightness: 1.3, contrast: 1, saturation: 1, warmth: 0, vignette: 0 } }, "调色"],
    [{ wb: { r: 1.2, g: 1, b: 1 } }, "白平衡"],
    [{ hue: { rotate: 40, band: null } }, "色相"],
    [{ curves: { points: [{ x: 0, y: 0 }, { x: 0.5, y: 0.6 }, { x: 1, y: 1 }] } }, "曲线"],
    [{ sharpen: { amount: 30 } }, "锐化"],
    [{ clahe: { amount: 30 } }, "局部对比"],
    [{ watermark: { text: "样张" } }, "水印"],
  ];
  for (const [ws, label] of cases) {
    assert.deepEqual(describeActive(ws, D).labels, [label], `没认出 ${label}`);
  }
});

test("describeActive：adjust 的默认值就是恒等，不该被认成调过", () => {
  // 真实形状 {brightness:1,...}，不是 {amount:0}
  const D = { adjust: { brightness: 1, contrast: 1, saturation: 1, warmth: 0, vignette: 0 } };
  const same = { adjust: { brightness: 1, contrast: 1, saturation: 1, warmth: 0, vignette: 0 } };
  assert.deepEqual(describeActive(same, D).labels, []);
  const moved = { adjust: { brightness: 1, contrast: 1, saturation: 1.4, warmth: 0, vignette: 0 } };
  assert.deepEqual(describeActive(moved, D).labels, ["调色"]);
});

test("describeActive：默认直线不计为效果", () => {
  const D = { curves: { points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] } };
  assert.deepEqual(describeActive({ curves: { points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] } }, D).labels, []);
});

test("describeActive：效果按「跟默认不一样」计数", () => {
  const defaults = { toning: { amount: 0 }, grain: { amount: 0 }, tilt: { amount: 0 } };
  const ws = { toning: { amount: 40 }, grain: { amount: 10 }, tilt: { amount: 0 } };
  const r = describeActive(ws, defaults);
  assert.equal(r.effectCount, 2);
  assert.deepEqual(r.changed, ["toning", "grain"]);
  assert.deepEqual(r.labels, ["效果 2 项"]);
});

test("describeActive：channel 默认 amount=1，没调过时必须算「没调」", () => {
  // 这是真实反例：channel 的恒等值是 1，不是 0。
  // 按 amount>0 判断的话，一张没动过的图会被认成「调过 channel」。
  const defaults = { channel: { amount: 1, r: 1, g: 1, b: 1 } };
  const same = { channel: { amount: 1, r: 1, g: 1, b: 1 } };
  assert.deepEqual(describeActive(same, defaults).labels, [], "channel 的默认值被误判成调过了");
  const moved = { channel: { amount: 1, r: 1.4, g: 1, b: 1 } };
  assert.equal(describeActive(moved, defaults).effectCount, 1);
});

test("describeActive：channel 的 matrix 变了才算调过（默认 matrix 是 null）", () => {
  const D = { channel: { matrix: null, amount: 1 } };
  assert.deepEqual(describeActive({ channel: { matrix: null, amount: 1 } }, D).labels, []);
  const moved = { channel: { matrix: [[0, 0, 100], [0, 100, 0], [100, 0, 0]], amount: 1 } };
  assert.equal(describeActive(moved, D).effectCount, 1);
});

test("describeActive：位置类不进效果计数（它们在「不套」那一栏）", () => {
  const defaults = { annotate: { items: [] }, clone: { amount: 0 } };
  const ws = { annotate: { items: [{ x: 1 }] }, clone: { amount: 5 } };
  const r = describeActive(ws, defaults);
  assert.equal(r.effectCount, 0, "位置类不该算进「效果 N 项」");
  assert.deepEqual(r.changed, []);
});

test("describeActive：水印只有空白字符时不算", () => {
  assert.deepEqual(describeActive({ watermark: { text: "   " } }, {}).labels, []);
  assert.deepEqual(describeActive({ watermark: { text: null } }, {}).labels, []);
});

test("describeActive：多项同时调过时全部列出，顺序稳定", () => {
  const ws = {
    state: { rotate: 90 },
    adjust: { brightness: 1.2, contrast: 1, saturation: 1, warmth: 0, vignette: 0 },
    sharpen: { amount: 10 },
    toning: { amount: 50 },
  };
  const D = {
    toning: { amount: 0 },
    adjust: { brightness: 1, contrast: 1, saturation: 1, warmth: 0, vignette: 0 },
    sharpen: { amount: 0 },
  };
  const r = describeActive(ws, D);
  assert.deepEqual(r.labels, ["旋转/翻转/缩放", "调色", "锐化", "效果 1 项"]);
});

test("describeActive：空工作区不抛异常", () => {
  for (const ws of [null, undefined, {}, { state: null }]) {
    const r = describeActive(ws, {});
    assert.deepEqual(r.labels, []);
    assert.equal(r.effectCount, 0);
  }
});

/* ---------------- 跟真实代码对表 ---------------- */

test("POSITION_BOUND 里的键在 workspace.js 上真的存在", async () => {
  const fs = await import("node:fs");
  const ws = fs.readFileSync(new URL("../src/studio/workspace.js", import.meta.url), "utf8");
  for (const k of POSITION_BOUND) {
    assert.ok(new RegExp(`\\b${k}\\b`).test(ws), `workspace.js 里找不到 ${k}，POSITION_BOUND 抄错了`);
  }
});

test("真实编辑器默认参数覆盖单图管线的所有效果，每份嵌套参数彼此独立", async () => {
  const { effectDefaults, restoreEffects } = await import("../src/studio/editor.js");
  const { effectOptsOf } = await import("../src/studio/workspace.js");
  const { CUSTOM_ONLY } = await import("../src/core/applyall.js");
  const defaults = effectDefaults();
  const ws = effectDefaults();
  const output = effectOptsOf(ws, {});
  for (const k of ["format", "quality", "targetBytes", "regions", "dither", "denoise"]) delete output[k];
  assert.ok(Object.keys(output).length > 100);
  assert.deepEqual(Object.keys(defaults).sort(), [...Object.keys(output), ...CUSTOM_ONLY].sort());
  assert.deepEqual(describeActive(ws, defaults).labels, []);
  ws.selective.red.cyan = 37;
  ws.curves.points[0].y = 105;
  ws.mask.strokes.push({ x: 7, y: 23 });
  assert.deepEqual(effectDefaults(), defaults);
  restoreEffects(ws, defaults);
  assert.deepEqual(ws, defaults);
  ws.selective.red.cyan = 78;
  assert.notDeepEqual(ws.selective, defaults.selective);
});

test("色相、反相曲线和之前缺失的效果可以单独触发套用，独立画布的工具不会误报", async () => {
  const { effectDefaults } = await import("../src/studio/editor.js");
  const defs = effectDefaults();
  for (const k of ["hsl", "gradient", "mono", "channel", "levels", "colorbalance", "scanline", "vintage", "bokeh", "woodcut", "watercolor", "toning"]) {
    const ws = effectDefaults();
    ws[k] = { ...ws[k], modified: true };
    assert.deepEqual(describeActive(ws, defs).changed, [k]);
  }
  const ws = effectDefaults();
  ws.hue.rotate = 35;
  ws.curves.points = [{ x: 0, y: 255 }, { x: 255, y: 0 }];
  ws.kaleido.sectors = 8;
  assert.deepEqual(describeActive(ws, defs).labels, ["色相", "曲线"]);
});

test("水印不会重复计数，辅助素材仅在实际参与导出时列出", async () => {
  const { effectDefaults } = await import("../src/studio/editor.js");
  const defs = effectDefaults();
  const ws = effectDefaults();
  ws.watermark.opacity = 0.65;
  ws.stamp.scale = 0.5;
  assert.deepEqual(describeActive(ws, defs).labels, []);
  ws.watermark.text = "test";
  ws.stamp.src = {};
  ws.double.src = {};
  ws.double.opacity = 90;
  assert.deepEqual(describeActive(ws, defs).labels, ["水印", "图片水印", "双重曝光"]);
  assert.deepEqual(describeActive(ws, defs, { forCopy: true }).labels, ["水印"]);
});

test("真实 DEFAULT 里有 amount 不是 0 的模块 —— 这就是不能用 amount>0 的原因", async () => {
  // 把「为什么不能用 amount>0」这个事实钉在测试里，防止以后有人改回去。
  // channel 的恒等值是 amount:1，adjust 连 amount 字段都没有。
  const { DEFAULT: CHANNEL } = await import("../src/core/channel.js");
  const { DEFAULT: ADJUST } = await import("../src/core/adjust.js");
  assert.equal(CHANNEL.amount, 1, "channel 的默认 amount 变了，describeActive 的注释要跟着改");
  assert.ok(!("amount" in ADJUST), "adjust 现在有 amount 字段了，describeActive 的实现可以简化");
  // 用真实 DEFAULT 当基准，channel 的默认状态必须判成「没调」
  assert.deepEqual(describeActive({ channel: { ...CHANNEL } }, { channel: CHANNEL }).labels, []);
  assert.deepEqual(describeActive({ adjust: { ...ADJUST } }, { adjust: ADJUST }).labels, []);
});

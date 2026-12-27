import test from "node:test";
import assert from "node:assert/strict";

import {
  DEVICES,
  DEFAULT,
  MIN_BEZEL,
  MAX_BEZEL,
  MIN_RADIUS,
  MAX_RADIUS,
  MIN_PAD,
  MAX_PAD,
  MAX_GLARE,
  MAX_SHADOW,
  normalize,
  isIdentity,
  geomOf,
  mockupSize,
  paintMockup,
} from "../src/core/mockup.js";

/** 一个只记录调用顺序的假 ctx —— 样机是纯绘制，不需要真的光栅化 */
function stubCtx() {
  const log = [];
  const ctx = {
    log,
    fillStyle: "",
    shadowColor: "",
    shadowBlur: 0,
    shadowOffsetY: 0,
    clearRect: () => log.push("clearRect"),
    save: () => log.push("save"),
    restore: () => log.push("restore"),
    beginPath: () => log.push("beginPath"),
    moveTo: () => log.push("moveTo"),
    arcTo: () => log.push("arcTo"),
    closePath: () => log.push("closePath"),
    fill: () => log.push("fill"),
    rect: () => log.push("rect"),
    clip: () => log.push("clip"),
    fillRect: () => log.push("fillRect"),
    arc: () => log.push("arc"),
    drawImage: () => log.push("drawImage"),
    createLinearGradient: () => {
      log.push("gradient");
      return { addColorStop: () => log.push("stop") };
    },
  };
  return ctx;
}

test("设备清单四种且 key 不重复", () => {
  assert.equal(DEVICES.length, 4);
  const keys = DEVICES.map(([k]) => k);
  assert.deepEqual(keys, ["phone", "tablet", "browser", "laptop"]);
  assert.equal(new Set(keys).size, 4);
  for (const [, label] of DEVICES) assert.ok(label.length > 0);
});

test("滑杆上下限把默认值夹在中间", () => {
  assert.ok(MIN_BEZEL <= DEFAULT.bezel && DEFAULT.bezel <= MAX_BEZEL);
  assert.ok(MIN_RADIUS <= DEFAULT.radius && DEFAULT.radius <= MAX_RADIUS);
  assert.ok(MIN_PAD <= DEFAULT.pad && DEFAULT.pad <= MAX_PAD);
  assert.ok(DEFAULT.glare <= MAX_GLARE);
  assert.ok(DEFAULT.shadow <= MAX_SHADOW);
});

test("normalize 把越界值夹回范围", () => {
  const o = normalize({ bezel: 999, radius: -50, pad: 900, glare: 400, shadow: -8 });
  assert.equal(o.bezel, MAX_BEZEL);
  assert.equal(o.radius, MIN_RADIUS);
  assert.equal(o.pad, MAX_PAD);
  assert.equal(o.glare, MAX_GLARE);
  assert.equal(o.shadow, 0);
});

test("normalize 遇到空值回落到默认", () => {
  for (const bad of [null, undefined, "", "abc", NaN]) {
    const o = normalize({ bezel: bad, radius: bad, pad: bad, glare: bad, shadow: bad });
    assert.equal(o.bezel, DEFAULT.bezel);
    assert.equal(o.radius, DEFAULT.radius);
    assert.equal(o.pad, DEFAULT.pad);
    assert.equal(o.glare, DEFAULT.glare);
    assert.equal(o.shadow, DEFAULT.shadow);
  }
});

test("normalize 不传参数也给出完整对象", () => {
  const o = normalize();
  assert.deepEqual(o, normalize(DEFAULT));
  assert.equal(normalize(null).device, "phone");
});

test("不认识的设备名回落到手机", () => {
  assert.equal(normalize({ device: "watch" }).device, "phone");
  assert.equal(normalize({ device: "browser" }).device, "browser");
});

test("壳色留空回落到默认深灰", () => {
  assert.equal(normalize({ body: "" }).body, DEFAULT.body);
  assert.equal(normalize({ body: "#ffffff" }).body, "#ffffff");
});

test("isIdentity 四项全关才算原样", () => {
  assert.equal(isIdentity({ bezel: 0, pad: 0, glare: 0, shadow: 0 }), true);
  assert.equal(isIdentity({ bezel: 1, pad: 0, glare: 0, shadow: 0 }), false);
  assert.equal(isIdentity({ bezel: 0, pad: 1, glare: 0, shadow: 0 }), false);
  assert.equal(isIdentity({ bezel: 0, pad: 0, glare: 1, shadow: 0 }), false);
  assert.equal(isIdentity({ bezel: 0, pad: 0, glare: 0, shadow: 1 }), false);
});

test("屏幕的宽高严格等于输入宽高", () => {
  for (const [device] of DEVICES) {
    for (const [w, h] of [[320, 240], [300, 400], [1, 1], [1600, 900]]) {
      const g = geomOf(w, h, { device, bezel: 22, pad: 8 });
      assert.equal(g.screen.w, w, `${device} ${w}x${h} 宽被改了`);
      assert.equal(g.screen.h, h, `${device} ${w}x${h} 高被改了`);
    }
  }
});

test("外壳包住屏幕：左右各一个边框，上面再多一条标题栏", () => {
  for (const [device] of DEVICES) {
    const g = geomOf(320, 240, { device, bezel: 22, pad: 8 });
    assert.equal(g.screen.x - g.shell.x, g.bezel);
    assert.equal(g.shell.x + g.shell.w - (g.screen.x + g.screen.w), g.bezel);
    assert.equal(g.screen.y - g.shell.y, g.bezel + g.bar);
    assert.equal(g.shell.y + g.shell.h - (g.screen.y + g.screen.h), g.bezel);
  }
});

test("边框、留白、反光、投影全关时输出就是原图", () => {
  const flat = { bezel: 0, pad: 0, glare: 0, shadow: 0 };
  for (const [device] of DEVICES) {
    const g = geomOf(320, 240, { ...flat, device });
    assert.equal(g.width, 320, `${device} 宽度变了`);
    assert.equal(g.height, 240, `${device} 高度变了`);
    assert.deepEqual(g.screen, { x: 0, y: 0, w: 320, h: 240 });
  }
});

test("留白按短边算：横图竖图框一样厚", () => {
  const opts = { bezel: 20, pad: 10 };
  const a = geomOf(400, 300, opts);
  const b = geomOf(300, 400, opts);
  assert.equal(a.bezel, b.bezel);
  assert.equal(a.pad, b.pad);
});

test("浏览器多一条标题栏，手机没有", () => {
  const browser = geomOf(320, 240, { device: "browser", bezel: 22 });
  const phone = geomOf(320, 240, { device: "phone", bezel: 22 });
  assert.ok(browser.bar > 0);
  assert.equal(phone.bar, 0);
  assert.ok(browser.height > phone.height);
});

test("笔记本多一截底座，别的设备没有", () => {
  const laptop = geomOf(320, 240, { device: "laptop", bezel: 22, pad: 8 });
  assert.ok(laptop.base);
  assert.ok(laptop.base.h > 0);
  for (const device of ["phone", "tablet", "browser"]) {
    assert.equal(geomOf(320, 240, { device, bezel: 22 }).base, null);
  }
});

test("笔记本的底座不与外壳重叠", () => {
  const g = geomOf(320, 240, { device: "laptop", bezel: 22, pad: 8 });
  assert.ok(g.base.y >= g.shell.y + g.shell.h);
  assert.ok(g.base.y + g.base.h <= g.height);
});

test("笔记本左右要为底座留出宽度，留白至少等于底座侧边", () => {
  const g = geomOf(320, 240, { device: "laptop", bezel: 22, pad: 0 });
  assert.ok(g.baseSide > 0);
  assert.ok(g.pad >= g.baseSide);
  assert.ok(g.base.x <= g.shell.x);
  assert.ok(g.base.x + g.base.w >= g.shell.x + g.shell.w);
});

test("mockupSize 与 geomOf 报的尺寸一致", () => {
  for (const [device] of DEVICES) {
    const opts = { device, bezel: 18, radius: 30, pad: 6 };
    const g = geomOf(320, 240, opts);
    const s = mockupSize(320, 240, opts);
    assert.deepEqual(s, { width: g.width, height: g.height });
  }
});

test("边框越粗，画出来的壳越厚", () => {
  const thin = geomOf(320, 240, { bezel: 6 });
  const thick = geomOf(320, 240, { bezel: 40 });
  assert.ok(thick.bezel > thin.bezel);
  assert.ok(thick.width > thin.width);
  assert.ok(thick.height > thin.height);
});

test("画的时候先把画布擦干净，屏幕内容有画进去", () => {
  const ctx = stubCtx();
  paintMockup(ctx, {}, 320, 240, 400, 320, { device: "phone" });
  assert.equal(ctx.log[0], "clearRect");
  assert.ok(ctx.log.includes("drawImage"));
});

test("屏幕内容在玻璃反光之前画，反光压在画面上", () => {
  const ctx = stubCtx();
  paintMockup(ctx, {}, 320, 240, 400, 320, { device: "phone", glare: 60 });
  const draw = ctx.log.indexOf("drawImage");
  const grad = ctx.log.indexOf("gradient");
  assert.ok(draw >= 0, "没画屏幕内容");
  assert.ok(grad >= 0, "没画反光");
  assert.ok(grad > draw, "反光应该压在画面之上");
});

test("底座画在外壳之前，外壳才压得住它", () => {
  const ctx = stubCtx();
  paintMockup(ctx, {}, 320, 240, 400, 380, { device: "laptop", bezel: 24 });
  const fills = ctx.log.reduce((acc, name, i) => (name === "fill" ? acc.concat(i) : acc), []);
  assert.ok(fills.length >= 3, "应该至少有投影、底座、外壳三次填充");
  const draw = ctx.log.indexOf("drawImage");
  const draws = fills.filter((i) => i < draw);
  assert.ok(draws.length >= 2, "屏幕之前应该有底座与外壳");
});

test("反光关掉就不画渐变", () => {
  const ctx = stubCtx();
  paintMockup(ctx, {}, 320, 240, 400, 320, { device: "phone", glare: 0 });
  assert.equal(ctx.log.indexOf("gradient"), -1);
});

test("投影关掉就不设阴影", () => {
  const ctx = stubCtx();
  paintMockup(ctx, {}, 320, 240, 400, 320, { device: "phone", shadow: 0 });
  assert.equal(ctx.shadowColor, "");
  const ctx2 = stubCtx();
  paintMockup(ctx2, {}, 320, 240, 400, 320, { device: "phone", shadow: 80 });
  assert.match(ctx2.shadowColor, /^rgba\(0,0,0,/);
  assert.ok(ctx2.shadowBlur > 0);
});

test("边框太细时设备记号不画，避免出现噪点", () => {
  const thin = stubCtx();
  paintMockup(thin, {}, 320, 240, 400, 320, { device: "phone", bezel: 1, glare: 0, shadow: 0 });
  const thick = stubCtx();
  paintMockup(thick, {}, 320, 240, 400, 320, { device: "phone", bezel: 30, glare: 0, shadow: 0 });
  assert.equal(thin.log.includes("arc"), false, "细边框不该出现手势条的圆角");
  assert.ok(thick.log.filter((n) => n === "arcTo").length > 4, "粗边框应该多出灵动岛的圆角");
});

test("四种设备画出来的调用序列互不相同", () => {
  const seq = (device) => {
    const ctx = stubCtx();
    paintMockup(ctx, {}, 320, 240, 400, 360, { device, bezel: 26, glare: 0, shadow: 0 });
    return ctx.log.join(",");
  };
  const all = DEVICES.map(([d]) => seq(d));
  assert.equal(new Set(all).size, 4);
});

test("极细与极大的画布都不崩", () => {
  for (const [w, h] of [[1, 1], [2, 300], [1600, 24]]) {
    const ctx = stubCtx();
    const g = paintMockup(ctx, {}, w, h, w, h, { device: "browser", bezel: 40, pad: 20 });
    assert.ok(g.width > 0 && g.height > 0);
    assert.ok(Number.isFinite(g.screen.x) && Number.isFinite(g.screen.y));
  }
});

test("屏幕圆角比外壳半径小，但不会变成负数", () => {
  // 半径拉满、边框很细时，屏幕圆角还得留一点，不能把画面四角整个切掉
  const g = geomOf(320, 240, { radius: MAX_RADIUS, bezel: 2 });
  const inner = g.radius - g.bezel * 0.55;
  assert.ok(inner > 0);
  assert.ok(inner < g.radius);
  // 边框极粗时内圆角可以先归零
  const g2 = geomOf(320, 240, { radius: 10, bezel: MAX_BEZEL });
  assert.ok(Math.max(0, g2.radius - g2.bezel * 0.55) === 0);
});

test("同参数连画两次结果一样", () => {
  const run = () => {
    const ctx = stubCtx();
    const g = paintMockup(ctx, {}, 320, 240, 400, 320, { device: "browser" });
    return `${ctx.log.join(",")}|${g.width}x${g.height}|${g.screen.x},${g.screen.y}`;
  };
  assert.equal(run(), run());
});

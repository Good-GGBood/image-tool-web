import test from "node:test";
import assert from "node:assert/strict";

import {
  BAND,
  DEFAULT,
  KINDS,
  MAX_CLEARANCE,
  MAX_DPI,
  MAX_FLAP,
  MAX_GLUE,
  MAX_SIZE,
  MIN_CLEARANCE,
  MIN_DPI,
  MIN_FLAP,
  MIN_GLUE,
  MIN_SIZE,
  MODES,
  PRESETS,
  drawDieline,
  layoutBox,
  normalize,
  presetOf,
  pxOf,
} from "../src/core/dieline.js";

/** 记账式假 ctx：只关心「画了哪些命令、参数落在哪」，不真光栅化 */
function stubCtx() {
  const calls = [];
  const ctx = {
    calls,
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    font: "",
    textAlign: "",
    textBaseline: "",
    setLineDash(arr) {
      calls.push(["setLineDash", Array.isArray(arr) ? arr.length : 0]);
    },
    save() {
      calls.push(["save"]);
    },
    restore() {
      calls.push(["restore"]);
    },
    beginPath() {
      calls.push(["beginPath"]);
    },
    closePath() {
      calls.push(["closePath"]);
    },
    rect(...a) {
      calls.push(["rect", ...a]);
    },
    clip() {
      calls.push(["clip"]);
    },
    moveTo(...a) {
      calls.push(["moveTo", ...a]);
    },
    lineTo(...a) {
      calls.push(["lineTo", ...a]);
    },
    stroke() {
      calls.push(["stroke"]);
    },
    fill() {
      calls.push(["fill"]);
    },
    fillRect(...a) {
      calls.push(["fillRect", ...a]);
    },
    drawImage(...a) {
      calls.push(["drawImage", ...a]);
    },
    fillText(...a) {
      calls.push(["fillText", ...a]);
    },
  };
  return ctx;
}

const names = (ctx) => ctx.calls.map((c) => c[0]);
const countOf = (ctx, name) => names(ctx).filter((n) => n === name).length;

test("三种盒型与两种版面都摆在明面上", () => {
  assert.deepEqual(
    KINDS.map(([k]) => k),
    ["tube", "tray", "mailer"],
  );
  assert.deepEqual(
    MODES.map(([k]) => k),
    ["wrap", "repeat"],
  );
});

test("默认档位是一个立式管盒", () => {
  const o = normalize();
  assert.equal(o.kind, "tube");
  assert.equal(o.mode, "wrap");
  assert.equal(o.width, DEFAULT.width);
  assert.equal(o.dpi, DEFAULT.dpi);
  assert.equal(o.mark, 1);
});

test("normalize 夹值", () => {
  const o = normalize({
    kind: "cube",
    mode: "tile",
    width: 1,
    depth: 9999,
    height: -5,
    glue: 0,
    flap: 999,
    clearance: 99,
    dpi: 5,
    line: "red",
    fold: "#123456",
    paper: "#abcdef",
  });
  assert.equal(o.kind, "tube");
  assert.equal(o.mode, "wrap");
  assert.equal(o.width, MIN_SIZE);
  assert.equal(o.depth, MAX_SIZE);
  assert.equal(o.height, MIN_SIZE);
  assert.equal(o.glue, MIN_GLUE);
  assert.equal(o.flap, MAX_FLAP);
  assert.equal(o.clearance, MAX_CLEARANCE);
  assert.equal(o.dpi, MIN_DPI);
  assert.equal(o.line, DEFAULT.line);
  assert.equal(o.fold, "#123456");
  assert.equal(o.paper, "#abcdef");
});

test("空值与坏值都回落，不抛错", () => {
  for (const bad of [undefined, null, 0, "", [], { width: null, dpi: "x" }]) {
    const o = normalize(bad);
    assert.equal(o.kind, DEFAULT.kind);
    assert.equal(o.width, DEFAULT.width);
    assert.equal(o.dpi, DEFAULT.dpi);
  }
});

test("mark 只有显式关掉才关", () => {
  assert.equal(normalize({}).mark, 1);
  assert.equal(normalize({ mark: 0 }).mark, 0);
  assert.equal(normalize({ mark: true }).mark, 1);
  assert.equal(normalize({ mark: null }).mark, 1);
});

test("预设换尺寸但不换盒型以外的外观", () => {
  const p = presetOf("flat");
  assert.equal(p.width, 120);
  assert.equal(p.height, 30);
  assert.equal(p.line, DEFAULT.line);
  assert.equal(presetOf("none").width, DEFAULT.width);
  assert.equal(PRESETS.length, 4);
});

test("毫米换像素只有一个入口", () => {
  assert.equal(pxOf(25.4, 300), 300);
  assert.equal(pxOf(0, 300), 0);
  assert.equal(pxOf(12, 150), 71);
});

test("管盒展开宽度 = 粘口 + 两个宽 + 两个深", () => {
  const L = layoutBox({ kind: "tube", width: 60, depth: 40, height: 120, glue: 12, dpi: 150 });
  assert.equal(L.width, pxOf(12 + 60 * 2 + 40 * 2, 150));
  assert.equal(L.height, pxOf(20 + 120 + 20, 150) + BAND);
});

test("管盒有四个主体面、一个粘口、八个折翼", () => {
  const L = layoutBox(DEFAULT);
  assert.equal(L.faces.length, 4);
  assert.equal(L.glues.length, 1);
  assert.equal(L.panels.filter((p) => p.role === "flap").length, 8);
  assert.deepEqual(
    L.faces.map((f) => f.label),
    ["正面", "右侧", "背面", "左侧"],
  );
});

test("相邻面共享一条边界，中间不留缝", () => {
  const L = layoutBox(DEFAULT);
  const f = L.faces;
  for (let i = 0; i < f.length - 1; i += 1) {
    assert.equal(f[i + 1].x, f[i].x + f[i].w, `第 ${i} 与第 ${i + 1} 面没接上`);
    assert.equal(f[i + 1].y, f[i].y);
    assert.equal(f[i + 1].h, f[i].h);
  }
});

test("相邻面共享的边是折线、只属于一个面的边是刀线", () => {
  const L = layoutBox(DEFAULT);
  // 竖直折线：四块主体面之间 3 条 + 粘口那条 1 条 + 上下折翼之间各 3 条
  const vertical = L.folds.filter(([x1, y1, x2]) => x1 === x2);
  assert.equal(vertical.length, 10);
  // 面的上下沿是刀线（折翼外面那圈）
  assert.ok(L.cuts.length >= 8, `刀线只有 ${L.cuts.length} 条`);
  // 每条折线的中点落在某个面的边界上
  for (const [x1, y1, x2, y2] of L.folds) {
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    const onEdge = L.panels.some((p) => {
      const insideX = mx >= p.x - 1 && mx <= p.x + p.w + 1;
      const insideY = my >= p.y - 1 && my <= p.y + p.h + 1;
      const onBorder =
        Math.abs(mx - p.x) <= 1 ||
        Math.abs(mx - (p.x + p.w)) <= 1 ||
        Math.abs(my - p.y) <= 1 ||
        Math.abs(my - (p.y + p.h)) <= 1;
      return insideX && insideY && onBorder;
    });
    assert.ok(onEdge, `折线 (${x1},${y1})-(${x2},${y2}) 不在任何面的边上`);
  }
});

test("粘口加宽，展开跟着变宽", () => {
  const a = layoutBox({ ...DEFAULT, glue: MIN_GLUE });
  const b = layoutBox({ ...DEFAULT, glue: MAX_GLUE });
  assert.ok(b.width > a.width);
  // 毫米先加再换算，两次取整最多差 1 像素
  assert.ok(Math.abs(b.width - a.width - pxOf(MAX_GLUE - MIN_GLUE, DEFAULT.dpi)) <= 1);
});

test("折翼变深，展开跟着变高", () => {
  const a = layoutBox({ ...DEFAULT, flap: MIN_FLAP });
  const b = layoutBox({ ...DEFAULT, flap: MAX_FLAP });
  assert.equal(b.height - a.height, pxOf(MAX_FLAP - MIN_FLAP, DEFAULT.dpi) * 2);
});

test("dpi 翻倍，尺寸大致翻倍", () => {
  const a = layoutBox({ ...DEFAULT, dpi: 150 });
  const b = layoutBox({ ...DEFAULT, dpi: 300 });
  assert.ok(Math.abs(b.width - a.width * 2) <= 2, `${a.width} → ${b.width}`);
});

test("浅盘是五个面、没有粘口与折翼", () => {
  const L = layoutBox({ kind: "tray", width: 100, depth: 70, height: 40, dpi: 150 });
  assert.equal(L.faces.length, 5);
  assert.equal(L.glues.length, 0);
  assert.equal(L.panels.filter((p) => p.role === "flap").length, 0);
});

test("邮寄盒底与盖各五个面，盖比底大", () => {
  const L = layoutBox({ kind: "mailer", width: 80, depth: 50, height: 40, clearance: 3, dpi: 150 });
  assert.equal(L.faces.length, 10);
  assert.equal(L.panels.filter((p) => p.label.startsWith("盖")).length, 5);
  const base = L.panels.find((p) => p.label === "底底");
  const lid = L.panels.find((p) => p.label === "盖底");
  assert.ok(lid.w > base.w);
  assert.ok(Math.abs(lid.w - base.w - pxOf(3 * 2, 150)) <= 1, `盖比底宽 ${lid.w - base.w}`);
  assert.ok(lid.x > base.x + base.w, "盖应排在底的右边");
});

test("邮寄盒留空为 0 时，盖与底一样大", () => {
  const L = layoutBox({ kind: "mailer", width: 80, depth: 50, height: 40, clearance: 0, dpi: 150 });
  const base = L.panels.find((p) => p.label === "底底");
  const lid = L.panels.find((p) => p.label === "盖底");
  assert.equal(lid.w, base.w);
  assert.equal(lid.h, base.h);
});

test("所有面都落在画布内、互不越界", () => {
  for (const [kind] of KINDS) {
    for (const size of [MIN_SIZE, 100, MAX_SIZE]) {
      const L = layoutBox({ kind, width: size, depth: size, height: size, dpi: 150 });
      for (const p of L.panels) {
        assert.ok(p.w > 0 && p.h > 0, `${kind} 有零宽面 ${p.key}`);
        assert.ok(p.x >= 0 && p.y >= 0, `${kind} 有负面坐标 ${p.key}`);
        assert.ok(p.x + p.w <= L.width, `${kind} ${p.key} 右边越界`);
        assert.ok(p.y + p.h <= L.height, `${kind} ${p.key} 下边越界`);
      }
    }
  }
});

test("标注条开关只改高度，不改主体", () => {
  const on = layoutBox({ ...DEFAULT, mark: 1 });
  const off = layoutBox({ ...DEFAULT, mark: 0 });
  assert.equal(on.height - off.height, BAND);
  assert.equal(on.width, off.width);
  assert.equal(on.bodyH, off.bodyH);
});

test("画一版：先铺纸色，再描折线与刀线", () => {
  const L = layoutBox(DEFAULT);
  const ctx = stubCtx();
  const stats = drawDieline(ctx, L, null);
  assert.equal(stats.cuts, L.cuts.length);
  assert.equal(stats.folds, L.folds.length);
  const list = names(ctx);
  assert.ok(list.indexOf("fillRect") >= 0);
  assert.ok(list.indexOf("stroke") >= 0);
  // 铺纸色必须发生在第一笔描线之前
  assert.ok(list.indexOf("fillRect") < list.lastIndexOf("stroke"));
});

test("折线是虚线，刀线是实线", () => {
  const L = layoutBox(DEFAULT);
  const ctx = stubCtx();
  drawDieline(ctx, L, null);
  const dashes = ctx.calls.filter((c) => c[0] === "setLineDash");
  // 至少出现过一次非空虚线（折线）与一次空虚线（刀线）
  assert.ok(dashes.some(([, n]) => n > 0), "没有虚线段");
  assert.ok(dashes.some(([, n]) => n === 0), "没有实线段");
});

test("有源图时整幅铺满只画一次，每面放一张就画面数次", () => {
  const L = layoutBox(DEFAULT);
  const src = { width: 400, height: 300 };
  const wrap = stubCtx();
  drawDieline(wrap, L, src);
  assert.equal(countOf(wrap, "drawImage"), 1);

  const L2 = layoutBox({ ...DEFAULT, mode: "repeat" });
  const repeat = stubCtx();
  drawDieline(repeat, L2, src);
  assert.equal(countOf(repeat, "drawImage"), L2.faces.length);
});

test("每面放一张时只画主体面，折翼与粘口留白", () => {
  const L = layoutBox({ ...DEFAULT, mode: "repeat" });
  const ctx = stubCtx();
  drawDieline(ctx, L, { width: 200, height: 200 });
  // 每个面先按自己的矩形裁一刀再铺图，铺图本身是 cover（可能溢出，被裁掉）
  const boxes = ctx.calls.filter((c) => c[0] === "rect").map((c) => c.slice(1));
  for (const f of L.faces) {
    const hit = boxes.some(([x, y, w, h]) => x === f.x && y === f.y && w === f.w && h === f.h);
    assert.ok(hit, `面 ${f.label} 没有按自己的矩形裁一刀`);
  }
});

test("粘口画了斜纹并单独描一圈", () => {
  const L = layoutBox(DEFAULT);
  const ctx = stubCtx();
  drawDieline(ctx, L, null);
  assert.ok(countOf(ctx, "clip") >= 1, "粘口没用裁剪，斜纹会画到成品面上");
  const rects = ctx.calls.filter((c) => c[0] === "rect");
  const glue = L.glues[0];
  const hit = rects.some(([, x, y, w, h]) => x === glue.x && y === glue.y && w === glue.w && h === glue.h);
  assert.ok(hit, "没在粘口位置画矩形");
});

test("尺寸标注写在底部条里", () => {
  const L = layoutBox(DEFAULT);
  const ctx = stubCtx();
  drawDieline(ctx, L, null);
  const texts = ctx.calls.filter((c) => c[0] === "fillText");
  assert.equal(texts.length, 1);
  const [, text, x, y] = texts[0];
  assert.match(text, /60 × 40 × 120 mm/);
  assert.ok(y > L.height - BAND, `标注 y=${y} 不在底部条里`);
  assert.ok(x > 0 && x < L.width);
});

test("关掉标注就一个字都不写", () => {
  const L = layoutBox({ ...DEFAULT, mark: 0 });
  const ctx = stubCtx();
  drawDieline(ctx, L, null);
  assert.equal(countOf(ctx, "fillText"), 0);
});

test("同一组参数两跑结果一致", () => {
  const a = layoutBox(DEFAULT);
  const b = layoutBox(DEFAULT);
  assert.deepEqual(a.cuts, b.cuts);
  assert.deepEqual(a.folds, b.folds);
  assert.equal(a.width, b.width);
  assert.equal(a.height, b.height);
});

test("极端尺寸不崩", () => {
  for (const [kind] of KINDS) {
    for (const [w, d, h] of [
      [MIN_SIZE, MIN_SIZE, MIN_SIZE],
      [MAX_SIZE, MAX_SIZE, MAX_SIZE],
      [MAX_SIZE, MIN_SIZE, MIN_SIZE],
    ]) {
      const L = layoutBox({ kind, width: w, depth: d, height: h, dpi: MAX_DPI });
      assert.ok(L.width > 0 && L.height > 0);
      const ctx = stubCtx();
      drawDieline(ctx, L, null);
      assert.ok(countOf(ctx, "stroke") >= 2);
    }
  }
});

test("没有源图也能画出一张空展开图", () => {
  const L = layoutBox(DEFAULT);
  const ctx = stubCtx();
  const stats = drawDieline(ctx, L, null);
  assert.ok(stats.folds > 0 && stats.cuts > 0);
});

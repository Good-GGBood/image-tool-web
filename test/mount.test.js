import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  FILM_BASE,
  FILM_HOLE,
  MAX_DEPTH,
  MAX_FAT,
  MAX_LINE,
  MAX_SIZE,
  MIN_DEPTH,
  MIN_FAT,
  MIN_LINE,
  MIN_SIZE,
  MOUNTS,
  geomOf,
  isIdentity,
  mountSize,
  normalize,
  paintMount,
} from "../src/core/mount.js";

/** 记录调用顺序的 2D 上下文桩，只实现 paintMount 用到的那些 */
function stubCtx() {
  const calls = [];
  const grad = {
    stops: [],
    addColorStop(pos, color) {
      this.stops.push([pos, color]);
    },
  };
  const ctx = {
    calls,
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    beginPath() {
      calls.push(["beginPath"]);
    },
    rect(...a) {
      calls.push(["rect", ...a]);
    },
    moveTo(...a) {
      calls.push(["moveTo", ...a]);
    },
    arcTo(...a) {
      calls.push(["arcTo", ...a]);
    },
    closePath() {
      calls.push(["closePath"]);
    },
    fill() {
      calls.push(["fill"]);
    },
    fillRect(...a) {
      calls.push(["fillRect", ...a, ctx.fillStyle]);
    },
    strokeRect(...a) {
      calls.push(["strokeRect", ...a, ctx.strokeStyle, ctx.lineWidth]);
    },
    drawImage(...a) {
      calls.push(["drawImage", ...a]);
    },
    createLinearGradient(...a) {
      calls.push(["gradient", ...a]);
      return grad;
    },
    save() {},
    restore() {},
  };
  return { ctx, calls, grad };
}

function countOf(calls, name) {
  return calls.filter((c) => c[0] === name).length;
}

test("normalize 给空值时用默认", () => {
  assert.deepEqual(normalize(), normalize(DEFAULT));
  assert.deepEqual(normalize(null), normalize(DEFAULT));
  assert.deepEqual(normalize({}), normalize(DEFAULT));
});

test("normalize 把越界的值夹回范围", () => {
  const a = normalize({ size: 99, fat: 99, line: 99, depth: 999 });
  assert.equal(a.size, MAX_SIZE);
  assert.equal(a.fat, MAX_FAT);
  assert.equal(a.line, MAX_LINE);
  assert.equal(a.depth, MAX_DEPTH);
  const b = normalize({ size: -5, fat: -5, line: -5, depth: -99 });
  assert.equal(b.size, MIN_SIZE);
  assert.equal(b.fat, MIN_FAT);
  assert.equal(b.line, MIN_LINE);
  assert.equal(b.depth, MIN_DEPTH);
});

test("normalize 对 null 尺寸回落而不是当成 0", () => {
  // Number(null) 是 0，不加判断的话 null 会被读成「留白 0」
  assert.equal(normalize({ size: null }).size, DEFAULT.size);
  assert.equal(normalize({ size: "" }).size, DEFAULT.size);
  assert.equal(normalize({ size: undefined }).size, DEFAULT.size);
});

test("normalize 遇到不认识的样式回落拍立得", () => {
  assert.equal(normalize({ style: "zzz" }).style, "polaroid");
  assert.equal(normalize({ style: 42 }).style, "polaroid");
  for (const [key] of MOUNTS) assert.equal(normalize({ style: key }).style, key);
});

test("留白按短边比例算，换朝向框一样厚", () => {
  const a = geomOf(400, 300, { size: 5, fat: 1 });
  const b = geomOf(300, 400, { size: 5, fat: 1 });
  assert.equal(a.side, b.side);
  assert.equal(a.side, 15);
});

test("fat 只加在下边，另外三边不受影响", () => {
  const one = geomOf(400, 300, { size: 5, fat: 1 });
  const fat = geomOf(400, 300, { size: 5, fat: 2.4 });
  assert.equal(fat.side, one.side);
  assert.equal(fat.bottomPad, Math.round(fat.side * 2.4));
  assert.equal(fat.width, one.width);
  assert.equal(fat.height - one.height, fat.bottomPad - one.bottomPad);
});

test("输出尺寸 = 原尺寸 + 四边留白", () => {
  const g = geomOf(400, 300, { size: 10, fat: 2 });
  assert.equal(g.width, 400 + g.side * 2);
  assert.equal(g.height, 300 + g.side + g.bottomPad);
  assert.deepEqual(g.box, { x: g.side, y: g.side, w: 400, h: 300 });
});

test("mountSize 和 geomOf 说的是同一件事", () => {
  const g = geomOf(640, 480, { size: 7, fat: 1.6 });
  const s = mountSize(640, 480, { size: 7, fat: 1.6 });
  assert.deepEqual(s, { width: g.width, height: g.height });
});

test("isIdentity 只在留白为 0 时为真", () => {
  assert.equal(isIdentity({ size: 0 }), true);
  assert.equal(isIdentity({ size: 0, fat: 4 }), true);
  assert.equal(isIdentity({}), false);
  assert.equal(isIdentity({ size: 3, fat: 1 }), false);
});

test("衬线宽度跟着短边走", () => {
  assert.equal(geomOf(1000, 800, { size: 6, line: 1 }).line, 8);
  assert.equal(geomOf(500, 400, { size: 6, line: 1 }).line, 4);
  assert.equal(geomOf(1000, 800, { size: 6, line: 0 }).line, 0);
});

test("paintMount 先铺满底色再画照片", () => {
  const { ctx, calls } = stubCtx();
  paintMount(ctx, {}, 400, 300, 430, 351, { size: 5 });
  const first = calls.find((c) => c[0] === "fillRect");
  assert.ok(first, "应该有一次整幅填充");
  assert.deepEqual(first.slice(1, 5), [0, 0, 430, 351]);
  const img = calls.filter((c) => c[0] === "drawImage");
  assert.equal(img.length, 1);
  assert.deepEqual(img[0].slice(2), [15, 15, 400, 300]);
});

test("paintMount 把照片放在偏上的位置（下边更宽）", () => {
  const { ctx, calls } = stubCtx();
  paintMount(ctx, {}, 400, 300, 430, 351, { size: 5, fat: 2.4 });
  const img = calls.find((c) => c[0] === "drawImage");
  const [, , x, y, w, h] = img;
  assert.equal(x, 15);
  assert.equal(y, 15);
  assert.equal(w, 400);
  assert.equal(h, 300);
  const bottomGap = 351 - (y + h);
  assert.ok(bottomGap > y, `下边留白应该更宽：${bottomGap} vs ${y}`);
});

test("胶片片基的底色是黑的，不受 color 影响", () => {
  const { ctx, calls } = stubCtx();
  paintMount(ctx, {}, 400, 300, 430, 351, { style: "film", size: 5, color: "#ff0000" });
  const fill = calls.find((c) => c[0] === "fillRect");
  assert.equal(fill[5], FILM_BASE);
});

test("其它样式用给定底色", () => {
  const { ctx, calls } = stubCtx();
  paintMount(ctx, {}, 400, 300, 430, 351, { style: "polaroid", size: 5, color: "#ff0000" });
  const fill = calls.find((c) => c[0] === "fillRect");
  assert.equal(fill[5], "#ff0000");
});

test("齿孔只在胶片样式下画，且随画宽变多", () => {
  const narrow = stubCtx();
  paintMount(narrow.ctx, {}, 400, 300, 430, 351, { style: "film", size: 5 });
  const wide = stubCtx();
  paintMount(wide.ctx, {}, 1600, 1200, 1720, 1404, { style: "film", size: 5 });
  const n = countOf(narrow.calls, "fill");
  const w = countOf(wide.calls, "fill");
  assert.ok(n > 0, "胶片应该有齿孔");
  assert.ok(w > n, `宽图齿孔应该更多：${w} vs ${n}`);

  const plain = stubCtx();
  paintMount(plain.ctx, {}, 400, 300, 430, 351, { style: "polaroid", size: 5 });
  assert.equal(countOf(plain.calls, "fill"), 0, "拍立得不该有齿孔");
});

test("齿孔用的是片基孔的米白，不是边框色", () => {
  const { ctx } = stubCtx();
  const out = paintMount(ctx, {}, 400, 300, 430, 351, { style: "film", size: 6, color: "#00ff00" });
  assert.ok(out.holes > 0);
  assert.equal(out.base, FILM_BASE);

  // 齿孔填充色应当是 FILM_HOLE
  const seen = [];
  const probe = {
    fillStyle: "",
    fillRect() {},
    drawImage() {},
    beginPath() {},
    rect() {},
    moveTo() {},
    arcTo() {},
    closePath() {},
    strokeRect() {},
    createLinearGradient: () => ({ addColorStop() {} }),
    fill() {
      seen.push(this.fillStyle);
    },
  };
  paintMount(probe, {}, 400, 300, 430, 351, { style: "film", size: 6 });
  assert.ok(seen.length > 0);
  assert.ok(
    seen.every((c) => c === FILM_HOLE),
    `齿孔应该都是米白：${seen.slice(0, 3).join(",")}`
  );
});

test("卡纸斜面只在选中卡纸且深度大于 0 时出现", () => {
  const mat = stubCtx();
  paintMount(mat.ctx, {}, 400, 300, 430, 351, { style: "mat", size: 8, depth: 50 });
  assert.equal(countOf(mat.calls, "gradient"), 4, "四条边各一道渐变");

  const flat = stubCtx();
  paintMount(flat.ctx, {}, 400, 300, 430, 351, { style: "mat", size: 8, depth: 0 });
  assert.equal(countOf(flat.calls, "gradient"), 0);

  const polaroid = stubCtx();
  paintMount(polaroid.ctx, {}, 400, 300, 430, 351, { style: "polaroid", size: 8, depth: 80 });
  assert.equal(countOf(polaroid.calls, "gradient"), 0);
});

test("衬线只在线宽大于 0 时画，并且压在框内侧", () => {
  const off = stubCtx();
  paintMount(off.ctx, {}, 400, 300, 430, 351, { size: 8, line: 0 });
  assert.equal(countOf(off.calls, "strokeRect"), 0);

  const on = stubCtx();
  const out = paintMount(on.ctx, {}, 400, 300, 430, 351, { size: 8, line: 1, lineColor: "#123456" });
  const stroke = on.calls.find((c) => c[0] === "strokeRect");
  assert.ok(stroke);
  assert.equal(stroke[5], "#123456");
  assert.ok(stroke[6] >= 1, `线宽应该至少 1 像素：${stroke[6]}`);
  assert.equal(out.line, 3, "短边 300 的百分之一是 3 像素");
});

test("留白为 0 时照片铺满整幅", () => {
  const { ctx, calls } = stubCtx();
  paintMount(ctx, {}, 400, 300, 400, 300, { size: 0 });
  const img = calls.find((c) => c[0] === "drawImage");
  assert.deepEqual(img.slice(2), [0, 0, 400, 300]);
});

test("预览缩放不影响观感：几何量按比例缩", () => {
  const big = stubCtx();
  paintMount(big.ctx, {}, 400, 300, 430, 351, { size: 5, fat: 2.4 });
  const small = stubCtx();
  // 预览时常把 430 宽的成品塞进 215 宽的画布
  paintMount(small.ctx, {}, 400, 300, 215, 176, { size: 5, fat: 2.4 });
  const b = big.calls.find((c) => c[0] === "drawImage");
  const s = small.calls.find((c) => c[0] === "drawImage");
  assert.ok(Math.abs(s[2] - b[2] / 2) < 0.01, `横向起点应成比例：${s[2]} vs ${b[2] / 2}`);
  assert.ok(Math.abs(s[3] - b[3] / 2) < 0.01, `纵向起点应成比例：${s[3]} vs ${b[3] / 2}`);
  assert.ok(Math.abs(s[4] - b[4] / 2) < 0.01, `宽应成比例：${s[4]} vs ${b[4] / 2}`);
});

test("坏输入不崩", () => {
  const { ctx } = stubCtx();
  assert.doesNotThrow(() => paintMount(ctx, {}, 1, 1, 1, 1, {}));
  assert.doesNotThrow(() => paintMount(ctx, {}, 0, 0, 0, 0, { size: 9 }));
  assert.doesNotThrow(() => geomOf(1, 1, { size: 14, fat: 4, line: 3 }));
});

test("返回值把缩放后的尺寸和样式一起带出来", () => {
  const { ctx } = stubCtx();
  const out = paintMount(ctx, {}, 400, 300, 430, 351, { style: "mat", size: 5, fat: 2.4 });
  assert.equal(out.style, "mat");
  assert.equal(out.side, 15);
  assert.equal(out.bottomPad, 36);
  assert.equal(out.holes, 0);
  assert.equal(out.width, 430);
  assert.equal(out.height, 351);
});

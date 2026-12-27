import test from "node:test";
import assert from "node:assert/strict";

import {
  ALIGNS,
  DEFAULT,
  MAX_DIM,
  MAX_SIZE,
  MAX_TRACKING,
  MAX_ZOOM,
  MIN_SIZE,
  MIN_TRACKING,
  OUTSIDES,
  isIdentity,
  layoutMask,
  normalize,
  paintTextMask,
  slugOf,
} from "../src/core/textmask.js";

const r2 = (v) => Math.round(v * 100) / 100;

/**
 * 一个只记录调用的假画布环境：measureText 用线性模型（汉字 1em、西文 0.55em、空格 0.3em），
 * 所以行宽、换行位置、对齐位置都能反推出来验证。
 */
function makeEnv() {
  let idx = 0;
  const op = [];
  const canvases = [];
  const env = {
    op,
    canvases,
    makeCanvas(w, h) {
      const c = { index: idx++, width: w, height: h, ops: [] };
      canvases.push(c);
      return c;
    },
    ctx2d(c) {
      const st = {
        font: "10px sans-serif",
        fillStyle: "#000",
        strokeStyle: "#000",
        lineWidth: 1,
        textBaseline: "alphabetic",
        globalCompositeOperation: "source-over",
      };
      const ctx = { canvas: c, state: st };
      ctx.measureText = (t) => {
        const px = Number(/(\d+(?:\.\d+)?)px/.exec(st.font)?.[1] ?? 10);
        let units = 0;
        for (const ch of String(t)) {
          if (/^\s$/.test(ch)) units += 0.3;
          else if (/[\u2e80-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(ch)) units += 1;
          else units += 0.55;
        }
        return { width: units * px };
      };
      ctx.fillText = (t, x, y) => c.ops.push(["fillText", t, r2(x), r2(y)]);
      ctx.strokeText = (t, x, y) => c.ops.push(["strokeText", t, r2(x), r2(y)]);
      ctx.fillRect = (x, y, w, h) => c.ops.push(["fillRect", r2(x), r2(y), r2(w), r2(h)]);
      ctx.drawImage = (img, ...rest) =>
        c.ops.push([
          "drawImage",
          img && img.index !== undefined ? `c${img.index}` : String(img),
          ...rest.map(r2),
        ]);
      for (const key of Object.keys(st)) {
        Object.defineProperty(ctx, key, {
          get: () => st[key],
          set: (v) => {
            st[key] = v;
            c.ops.push([key, typeof v === "number" ? r2(v) : String(v)]);
          },
        });
      }
      return ctx;
    },
  };
  return env;
}

const SRC = { index: undefined, toString: () => "src" };

function opsOf(canvas, name) {
  return canvas.ops.filter((o) => o[0] === name);
}

test("三档字外处理与三种对齐都在", () => {
  assert.equal(OUTSIDES.length, 3);
  assert.deepEqual(OUTSIDES.map((o) => o[0]), ["solid", "dim", "clear"]);
  assert.deepEqual(ALIGNS.map((o) => o[0]), ["left", "center", "right"]);
});

test("默认有字，所以默认不是不动", () => {
  assert.ok(DEFAULT.text.length > 0);
  assert.equal(isIdentity(DEFAULT), false);
  assert.equal(isIdentity({ text: "" }), true);
  assert.equal(isIdentity({ text: "   " }), true);
  assert.equal(isIdentity(null), false); // 空值回落到默认文字
});

test("normalize 把值夹回范围", () => {
  const o = normalize({ size: 9, tracking: 9, lineGap: 9, zoom: 9, dim: 999, stroke: 999 });
  assert.equal(o.size, MAX_SIZE);
  assert.equal(o.tracking, MAX_TRACKING);
  assert.equal(o.lineGap, 2.4);
  assert.equal(o.zoom, MAX_ZOOM);
  assert.equal(o.dim, MAX_DIM);
  assert.equal(o.stroke, 100);
  const low = normalize({ size: 0.001, tracking: -9 });
  assert.equal(low.size, MIN_SIZE);
  assert.equal(low.tracking, MIN_TRACKING);
});

test("normalize 把字重对齐到百位，坏值回落", () => {
  assert.equal(normalize({ weight: 733 }).weight, 700);
  assert.equal(normalize({ weight: 12 }).weight, 100);
  assert.equal(normalize({ weight: 5000 }).weight, 900);
  assert.equal(normalize({ weight: null }).weight, DEFAULT.weight);
});

test("normalize 不认的档位回落，空字符串颜色回落", () => {
  assert.equal(normalize({ align: "justify" }).align, "center");
  assert.equal(normalize({ outside: "blur" }).outside, "solid");
  assert.equal(normalize({ color: "" }).color, DEFAULT.color);
  assert.equal(normalize({ strokeColor: null }).strokeColor, DEFAULT.strokeColor);
});

test("normalize 拦掉过长的文字", () => {
  assert.equal(normalize({ text: "a".repeat(500) }).text.length, 400);
});

test("没字就排不出东西", () => {
  const ctx = makeEnv().ctx2d(makeEnv().makeCanvas(1, 1));
  assert.equal(layoutMask(ctx, { text: "" }, 400, 300), null);
  assert.equal(layoutMask(ctx, { text: " \n " }, 400, 300), null);
});

test("字号按短边算，不按宽", () => {
  const env = makeEnv();
  const ctx = env.ctx2d(env.makeCanvas(1, 1));
  const wide = layoutMask(ctx, { text: "山", size: 0.2 }, 800, 400);
  const tall = layoutMask(ctx, { text: "山", size: 0.2 }, 400, 800);
  assert.equal(wide.px, 80);
  assert.equal(tall.px, 80);
});

test("换行按实测宽度断，不按字数", () => {
  const env = makeEnv();
  const ctx = env.ctx2d(env.makeCanvas(1, 1));
  const plan = layoutMask(ctx, { text: "一二三四五六七八", size: 0.2, width: 0.4 }, 400, 300);
  // 字号 60，画幅宽 400 的 40% = 160 → 一行最多两个汉字
  assert.equal(plan.px, 60);
  assert.ok(plan.rows.length >= 3);
  for (const row of plan.rows) assert.ok(row.glyphs.length <= 2);
});

test("手写的换行也认，且不超过六行", () => {
  const env = makeEnv();
  const ctx = env.ctx2d(env.makeCanvas(1, 1));
  const plan = layoutMask(ctx, { text: "一\n二\n三", size: 0.1, width: 1 }, 400, 300);
  assert.equal(plan.rows.length, 3);
  const many = layoutMask(ctx, { text: "1\n2\n3\n4\n5\n6\n7\n8", size: 0.05, width: 1 }, 400, 300);
  assert.equal(many.rows.length, 6);
});

test("字距拉大，行就更宽", () => {
  const env = makeEnv();
  const ctx = env.ctx2d(env.makeCanvas(1, 1));
  const tight = layoutMask(ctx, { text: "山与海", tracking: -0.05, width: 1 }, 400, 300);
  const loose = layoutMask(ctx, { text: "山与海", tracking: 0.4, width: 1 }, 400, 300);
  assert.ok(loose.rows[0].width > tight.rows[0].width + 10);
});

test("汉字逐字成为原子，西文也拆成字母", () => {
  const env = makeEnv();
  const ctx = env.ctx2d(env.makeCanvas(1, 1));
  const plan = layoutMask(ctx, { text: "山ab", width: 1 }, 400, 300);
  assert.deepEqual(plan.rows[0].glyphs, ["山", "a", "b"]);
});

test("slugOf 去掉空白", () => {
  assert.equal(slugOf("字 中 画"), "字中画");
});

test("没字时一张画布都不建", () => {
  const env = makeEnv();
  assert.equal(paintTextMask(env, SRC, 300, 200, { text: "" }), null);
  assert.equal(env.canvases.length, 0);
});

test("输出尺寸跟着传入的宽高走", () => {
  const env = makeEnv();
  const res = paintTextMask(env, SRC, 320, 240, { text: "山" });
  assert.equal(res.canvas.width, 320);
  assert.equal(res.canvas.height, 240);
  assert.equal(res.lines, 1);
  assert.ok(res.px > 0);
});

test("纯色底：整幅先铺一层底色，再盖上笔画", () => {
  const env = makeEnv();
  const res = paintTextMask(env, SRC, 300, 200, { text: "山", outside: "solid", color: "#123456" });
  const out = res.canvas;
  assert.deepEqual(opsOf(out, "fillRect"), [["fillRect", 0, 0, 300, 200]]);
  assert.ok(out.ops.some((o) => o[0] === "fillStyle" && o[1] === "#123456"));
  // 底色先铺、笔画后盖
  const lastFill = out.ops.findIndex((o) => o[0] === "fillRect");
  const cover = out.ops.findIndex((o) => o[0] === "drawImage" && o[1] !== "src");
  assert.ok(cover > lastFill);
});

test("原图压暗：先画照片，再盖一层半透明", () => {
  const env = makeEnv();
  const res = paintTextMask(env, SRC, 300, 200, { text: "山", outside: "dim", dim: 62 });
  const out = res.canvas;
  const first = out.ops.findIndex((o) => o[0] === "drawImage" && o[1] === "src");
  const shade = out.ops.findIndex((o) => o[0] === "fillRect");
  assert.ok(first >= 0 && shade > first);
  assert.ok(out.ops.some((o) => o[0] === "fillStyle" && /rgba\(8, 10, 14, 0\.620\)/.test(o[1])));
});

test("透明底：一个字外都不画", () => {
  const env = makeEnv();
  const res = paintTextMask(env, SRC, 300, 200, { text: "山", outside: "clear" });
  assert.equal(opsOf(res.canvas, "fillRect").length, 0);
  assert.equal(res.canvas.ops.filter((o) => o[0] === "drawImage" && o[1] === "src").length, 0);
});

test("笔画里的照片是按蒙版裁出来的", () => {
  const env = makeEnv();
  const res = paintTextMask(env, SRC, 300, 200, { text: "山" });
  const inside = env.canvases[2];
  const modes = inside.ops.filter((o) => o[0] === "globalCompositeOperation").map((o) => o[1]);
  assert.deepEqual(modes, ["destination-in"]);
  assert.deepEqual(opsOf(inside, "drawImage").map((o) => o[1]), ["src", "c1"]);
});

test("蒙版画的是白字，逐字一画", () => {
  const env = makeEnv();
  const res = paintTextMask(env, SRC, 300, 200, { text: "字中画" });
  const mask = env.canvases[1];
  assert.ok(mask.ops.some((o) => o[0] === "fillStyle" && o[1] === "#ffffff"));
  assert.deepEqual(opsOf(mask, "fillText").map((o) => o[1]), ["字", "中", "画"]);
  assert.equal(res.lines, 1);
});

test("放大取景：照片画得比画布大，且居中", () => {
  const env = makeEnv();
  paintTextMask(env, SRC, 300, 200, { text: "山", zoom: 2 });
  const inside = env.canvases[2];
  const draw = opsOf(inside, "drawImage").find((o) => o[1] === "src");
  assert.deepEqual(draw.slice(2), [-150, -100, 600, 400]);
});

test("描边默认不画，拉满才逐字描", () => {
  const env = makeEnv();
  const off = paintTextMask(env, SRC, 300, 200, { text: "山", stroke: 0 });
  assert.equal(opsOf(off.canvas, "strokeText").length, 0);
  const env2 = makeEnv();
  const on = paintTextMask(env2, SRC, 300, 200, { text: "山", stroke: 100, strokeColor: "#f7f3ea" });
  const strokes = opsOf(on.canvas, "strokeText");
  assert.equal(strokes.length, 1);
  assert.ok(on.canvas.ops.some((o) => o[0] === "strokeStyle" && o[1] === "#f7f3ea"));
  assert.ok(on.canvas.ops.some((o) => o[0] === "lineWidth" && o[1] > 0));
});

test("三种对齐给出三个不同的起点", () => {
  const env = makeEnv();
  const xOf = (align) => {
    const e = makeEnv();
    const res = paintTextMask(e, SRC, 400, 300, { text: "山海", align, width: 0.9, size: 0.1 });
    const mask = e.canvases[1];
    return opsOf(mask, "fillText")[0][2];
  };
  const left = xOf("left");
  const center = xOf("center");
  const right = xOf("right");
  assert.ok(left < center && center < right);
  assert.equal(env.canvases.length, 0);
});

test("画之前先把字号换上去，和量的那一档一致", () => {
  const env = makeEnv();
  const res = paintTextMask(env, SRC, 400, 300, { text: "山", size: 0.2 });
  // 字号 60：画的这一趟必须真的用 60 号字，不能还是默认的 10 号
  const mask = env.canvases[1];
  const fontOps = mask.ops.filter((o) => o[0] === "font").map((o) => o[1]);
  assert.ok(fontOps.some((f) => /^900 60px /.test(f)), `画字用的字号不对：${JSON.stringify(fontOps)}`);
  const sizes = opsOf(mask, "fillText").map((o) => o[1]);
  assert.deepEqual(sizes, ["山"]);
  assert.equal(res.px, 60);
});

test("两跑一模一样", () => {
  const a = makeEnv();
  const b = makeEnv();
  paintTextMask(a, SRC, 320, 240, { text: "字中画", tracking: 0.1 });
  paintTextMask(b, SRC, 320, 240, { text: "字中画", tracking: 0.1 });
  assert.deepEqual(a.canvases.map((c) => c.ops.length), b.canvases.map((c) => c.ops.length));
});

test("极端尺寸与坏输入都不炸", () => {
  for (const [w, h] of [[1, 1], [1, 40], [40, 1], [7, 9]]) {
    const env = makeEnv();
    const res = paintTextMask(env, SRC, w, h, { text: "山" });
    assert.equal(res.canvas.width, w);
    assert.equal(res.canvas.height, h);
  }
  const env = makeEnv();
  assert.doesNotThrow(() => paintTextMask(env, SRC, 200, 100, { text: "山", size: null, color: 5 }));
  assert.doesNotThrow(() => paintTextMask(env, SRC, 200, 100, null));
});

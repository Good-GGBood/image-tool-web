import assert from "node:assert/strict";
import test from "node:test";
import {
  BINDINGS,
  DEFAULT,
  FLIPS,
  MAX_PAGES,
  MIN_SIGNATURE,
  MODES,
  PAPERS,
  blankCount,
  fitInto,
  mmToPx,
  normalize,
  paperOf,
  planPrint,
  sheetCount,
  sheetSize,
  sideCount,
} from "../src/core/imposition.js";

// 把一面的槽位读成 "1f:8,1" 这样的短标签，方便断言页序
const label = (side) => `${side.sheet}${side.side === "front" ? "f" : "b"}:${side.slots.map((s) => (s.page === null ? "_" : s.page)).join(",")}`;
const labels = (plan) => plan.map(label);
// 把所有非空白页抓出来，用来验证「每页恰好出现一次」
const realPages = (plan) => plan.flatMap((s) => s.slots.map((x) => x.page)).filter((p) => p !== null).sort((a, b) => a - b);

test("默认不动：页数不是真的一页都不排，但默认参数必须合法", () => {
  assert.equal(DEFAULT.mode, "booklet");
  assert.equal(DEFAULT.paper, "a4");
  assert.ok(DEFAULT.signature >= MIN_SIGNATURE);
  const n = normalize(null);
  assert.equal(n.mode, DEFAULT.mode);
  assert.equal(n.paper, DEFAULT.paper);
});

test("8 页小册子的页序是 8,1 / 2,7 / 6,3 / 4,5", () => {
  // 这是整个功能的核心契约。排错一位，订出来就是乱页。
  assert.deepEqual(labels(planPrint(8, DEFAULT)), ["1f:8,1", "1b:2,7", "2f:6,3", "2b:4,5"]);
});

test("16 页恰好一叠，嵌套顺序完整", () => {
  assert.deepEqual(labels(planPrint(16, DEFAULT)), [
    "1f:16,1",
    "1b:2,15",
    "2f:14,3",
    "2b:4,13",
    "3f:12,5",
    "3b:6,11",
    "4f:10,7",
    "4b:8,9",
  ]);
});

test("每页恰好出现一次，不重不漏", () => {
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 12, 16, 17, 20, 31, 32, 33]) {
    const plan = planPrint(n, DEFAULT);
    const pages = realPages(plan);
    assert.equal(pages.length, n, `${n} 页：实际排出 ${pages.length} 页`);
    assert.deepEqual(pages, Array.from({ length: n }, (_, i) => i + 1), `${n} 页：页码必须是 1..${n} 且各一次`);
  }
});

test("补到 4 的倍数：空白页数 = ceil(n/4)*4 - n", () => {
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) {
    const expect = Math.ceil(n / 4) * 4 - n;
    assert.equal(blankCount(planPrint(n, DEFAULT)), expect, `${n} 页该有 ${expect} 个空白`);
  }
});

test("1 页也能排：4 面里只有 1 面有内容", () => {
  // 对折一本 1 页的小册子，物理上就是 3 个空白面 —— 不是 bug
  const plan = planPrint(1, DEFAULT);
  assert.equal(sideCount(plan), 2, "一叠 = 一张纸 = 正反两面");
  assert.equal(sheetCount(plan), 1);
  assert.equal(blankCount(plan), 3);
  assert.deepEqual(realPages(plan), [1]);
});

test("签名册分批：每叠独立补齐，页码接着编", () => {
  const plan = planPrint(20, { ...DEFAULT, signature: 8 });
  // 第一叠 1–8，第二叠 9–16，第三叠 17–20（补到 24，所以 4 个白）
  assert.deepEqual(realPages(plan), Array.from({ length: 20 }, (_, i) => i + 1));
  // 20 = 8 + 8 + 4，第三叠正好 4 页 —— 不需要补白
  assert.equal(blankCount(plan), 0, "20 页按 8 分叠：8+8+4，没有空白");
  assert.equal(sheetCount(plan), 5, "8+8+4 页 = 2+2+1 张纸");
  // 叠号要真的递增
  const sigs = [...new Set(plan.map((s) => s.signature))];
  assert.deepEqual(sigs, [1, 2, 3]);
  // 每叠自己的第一张纸，正面左边是本叠最后一页
  const first = plan.filter((s) => s.signature === 2 && s.side === "front")[0];
  assert.equal(first.slots[0].page, 16, "第二叠第一张正面左边该是第 16 页");
  assert.equal(first.slots[1].page, 9);
  // 换成 18 页：8 + 8 + 2，最后一叠 2 页要补到 4 —— 这才会出现空白
  const p18 = planPrint(18, { ...DEFAULT, signature: 8 });
  assert.equal(blankCount(p18), 2, "18 页按 8 分叠：最后 2 页补到 4 → 2 个白");
  assert.deepEqual(realPages(p18), Array.from({ length: 18 }, (_, i) => i + 1));
});

test("右装订是左装订的镜像", () => {
  const l = planPrint(8, { ...DEFAULT, binding: "left" });
  const r = planPrint(8, { ...DEFAULT, binding: "right" });
  assert.equal(l.length, r.length);
  for (let i = 0; i < l.length; i += 1) {
    const lx = l[i].slots.map((s) => s.page);
    const rx = r[i].slots.map((s) => s.page);
    assert.deepEqual(rx, lx.slice().reverse(), `第 ${i} 面：右装订该是左装订左右互换`);
  }
  // 换完之后页码集合不变
  assert.deepEqual(realPages(r), realPages(l));
});

test("双面排版的正背两面都使用完整版心，中缝只影响小册子", () => {
  const plan = planPrint(2, { mode: "duplex", paper: "a4", margin: 10, gap: 8 });
  assert.equal(plan.length, 2);
  for (const { slots } of plan) {
    assert.equal(slots.length, 1);
    assert.equal(slots[0].w, 277);
    assert.equal(slots[0].x, 10);
    assert.equal(slots[0].h, 190);
  }
});

test("每叠不足 4 的倍数时独立补白，不能提前使用下一叠的页", () => {
  for (const signature of [5, 6, 7, 9, 10, 15]) {
    const plan = planPrint(37, { signature });
    const pages = plan.flatMap(p => p.slots.map(s => s.page)).filter(Boolean).sort((a, b) => a - b);
    assert.deepEqual(pages, Array.from({ length: 37 }, (_, i) => i + 1));
  }
});

test("双面：奇数页时背面是空白，不拿最后一张图顶上", () => {
  const plan = planPrint(5, { ...DEFAULT, mode: "duplex" });
  assert.deepEqual(labels(plan), ["1f:1", "1b:2", "2f:3", "2b:4", "3f:5", "3b:_"]);
  // 偶数页不该有空白
  assert.equal(blankCount(planPrint(4, { ...DEFAULT, mode: "duplex" })), 0);
});

test("单面：一页一张纸，不补白", () => {
  const plan = planPrint(3, { ...DEFAULT, mode: "simplex" });
  assert.deepEqual(labels(plan), ["1f:1", "2f:2", "3f:3"]);
  assert.equal(plan[0].slots.length, 1, "单面只有一个槽");
  assert.equal(sheetCount(plan), 3);
});

test("短边翻转只给背面加 180°，正面不动", () => {
  const long = planPrint(4, { ...DEFAULT, flip: "long-edge" });
  const short = planPrint(4, { ...DEFAULT, flip: "short-edge" });
  assert.ok(long.every((s) => s.slots.every((x) => x.rotation === 0)), "长边翻转所有槽都是 0°");
  for (const side of short) {
    for (const s of side.slots) {
      assert.equal(s.rotation, side.side === "back" ? 180 : 0, `${label(side)} 的旋转不对`);
    }
  }
});

test("纸张方向：小册子/双面横放，单面竖放", () => {
  const wide = sheetSize(normalize({ ...DEFAULT, paper: "a4", mode: "booklet" }));
  assert.deepEqual(wide, { w: 297, h: 210 }, "A4 横放");
  const tall = sheetSize(normalize({ ...DEFAULT, paper: "a4", mode: "simplex" }));
  assert.deepEqual(tall, { w: 210, h: 297 }, "A4 竖放");
  assert.equal(paperOf("a5")[1], "A5");
  assert.equal(paperOf("不存在")[0], PAPERS[0][0], "未知纸张回落到第一档");
});

test("槽位几何：都在版心内，左右不重叠", () => {
  const o = normalize({ ...DEFAULT, margin: 8, gap: 0 });
  const plan = planPrint(8, o);
  const { w: SW, h: SH } = sheetSize(o);
  for (const side of plan) {
    for (const s of side.slots) {
      assert.ok(s.x >= 8 - 1e-9, `左边界越界：${s.x}`);
      assert.ok(s.x + s.w <= SW - 8 + 1e-9, `右边界越界：${s.x + s.w} > ${SW - 8}`);
      assert.ok(s.y >= 8 - 1e-9);
      assert.ok(s.y + s.h <= SH - 8 + 1e-9);
    }
    if (side.slots.length === 2) {
      const [a, b] = side.slots;
      assert.ok(a.x + a.w <= b.x + 1e-9, "左右两个槽不该重叠");
      assert.ok(Math.abs(a.w - b.w) < 1e-9, "两个槽该一样宽");
    }
  }
});

test("对折缝：gap 会把两槽推开，版心总宽不变", () => {
  const g0 = planPrint(8, { ...DEFAULT, gap: 0 });
  const g6 = planPrint(8, { ...DEFAULT, gap: 6 });
  const [a0, b0] = g0[0].slots;
  const [a6, b6] = g6[0].slots;
  assert.equal(a0.x, a6.x, "左槽起点不动");
  assert.ok(b6.x > b0.x, "右槽要往右挪");
  assert.ok(Math.abs(b6.x - (a6.x + a6.w) - 6) < 1e-9, "缝宽该是 6mm");
  assert.ok(a6.w < a0.w, "留了缝，每页就窄一点");
  // 两槽加缝，总宽还是版心
  assert.ok(Math.abs(a6.w + 6 + b6.w - (a0.w + b0.w)) < 1e-9, "版心总宽不变");
});

test("fitInto：等比塞进槽里，不拉伸", () => {
  const box = { w: 100, h: 140 };
  const wide = fitInto(400, 200, box);
  assert.ok(Math.abs(wide.w - 100) < 1e-9, "横图顶到宽度");
  assert.ok(wide.h < box.h + 1e-9, "横图高度不超");
  assert.ok(Math.abs((wide.w / wide.h) - 2) < 1e-9, "比例必须保住");

  const tall = fitInto(200, 400, box);
  assert.ok(Math.abs(tall.h - 140) < 1e-9, "竖图顶到高度");
  assert.ok(Math.abs((tall.w / tall.h) - 0.5) < 1e-9, "比例必须保住");

  // 居中对齐
  assert.ok(Math.abs(wide.x + wide.w / 2 - box.w / 2) < 1e-9, "水平居中");
  assert.ok(Math.abs(wide.y + wide.h / 2 - box.h / 2) < 1e-9, "垂直居中");

  // 旋转以后长宽互换
  const rot = fitInto(400, 200, box, true);
  assert.ok(Math.abs(rot.h - 140) < 1e-9, "转 90° 后 400×200 变成竖的，该顶到高度");
  assert.equal(rot.rotated, true);

  assert.equal(fitInto(0, 100, box), null, "零尺寸返回 null");
  assert.equal(fitInto(100, 100, { w: 0, h: 0 }), null);
});

test("mm 换算像素按 DPI，四舍五入到整像素", () => {
  assert.equal(mmToPx(25.4, 300), 300, "1 英寸 @300dpi = 300px");
  assert.equal(mmToPx(25.4, 72), 72);
  assert.equal(mmToPx(210, 150), Math.round((210 / 25.4) * 150));
  assert.equal(mmToPx(0, 300), 0);
});

test("normalize 夹住越界值，非法枚举回落默认", () => {
  const n = normalize({ mode: "乱写", paper: "不存在", signature: 999, margin: 500, gap: -5, dpi: 5000, binding: "x", flip: "y" });
  assert.equal(n.mode, DEFAULT.mode);
  assert.equal(n.paper, DEFAULT.paper);
  assert.ok(n.signature <= 64);
  assert.equal(n.margin, 40);
  assert.equal(n.gap, 0);
  assert.ok(n.dpi <= 600);
  assert.equal(n.binding, DEFAULT.binding);
  assert.equal(n.flip, DEFAULT.flip);
  // 三档枚举都在
  assert.equal(MODES.length, 3);
  assert.equal(BINDINGS.length, 2);
  assert.equal(FLIPS.length, 2);
  assert.equal(normalize({ signature: 3 }).signature, 4, "签名册下限 4");
});

test("退化输入不炸", () => {
  assert.equal(planPrint(0, DEFAULT).length, 0);
  assert.equal(planPrint(-5, DEFAULT).length, 0);
  assert.equal(planPrint(null, DEFAULT).length, 0);
  assert.equal(planPrint("x", DEFAULT).length, 0);
  // 页数上限夹住
  assert.ok(planPrint(MAX_PAGES + 100, DEFAULT).length > 0);
  // 页边距大到吃掉整个版心时返回空，不产出负宽度的槽
  const huge = normalize({ ...DEFAULT, margin: 40, paper: "a5" });
  const plan = planPrint(4, huge);
  for (const s of plan) for (const x of s.slots) assert.ok(x.w > 0 && x.h > 0, "槽位必须正尺寸");
});

test("确定性：同样输入跑两遍结果一样", () => {
  const a = JSON.stringify(planPrint(13, { ...DEFAULT, signature: 8, gap: 3 }));
  const b = JSON.stringify(planPrint(13, { ...DEFAULT, signature: 8, gap: 3 }));
  assert.equal(a, b);
});

test("性能：200 页排版在 100ms 以内", () => {
  const t0 = Date.now();
  const plan = planPrint(MAX_PAGES, DEFAULT);
  const ms = Date.now() - t0;
  assert.ok(plan.length > 0);
  assert.ok(ms < 100, `200 页排版花了 ${ms}ms`);
});

import test from "node:test";
import assert from "node:assert/strict";
import { createHistory, LIMIT, UNNAMED } from "../src/core/history.js";

const h = () => createHistory(5);

test("重复状态不会再次生成缩略图，也不会截断重做", () => {
  const s = h();
  let calls = 0;
  const thumb = () => "thumb-" + ++calls;
  s.push(1, "第一步", thumb);
  s.push(2, "第二步", thumb);
  s.undo();
  assert.equal(s.push(1, "重绘", thumb), false);
  assert.equal(calls, 2);
  assert.equal(s.entries()[0].thumb, "thumb-1");
  assert.ok(s.canRedo());
});

test("空栈什么都没有", () => {
  const s = h();
  assert.equal(s.canUndo(), false);
  assert.equal(s.canRedo(), false);
  assert.equal(s.undo(), null);
  assert.equal(s.redo(), null);
  assert.equal(s.current(), null);
  assert.equal(s.size(), 0);
});

test("压一步之后能撤回，撤回之后能再前进", () => {
  const s = h();
  s.push({ a: 1 });
  assert.equal(s.size(), 1);
  assert.equal(s.canUndo(), false); // 只有一步，没有"之前"可回
  s.push({ a: 2 });
  assert.equal(s.canUndo(), true);
  assert.deepEqual(s.undo(), { value: { a: 1 } });
  assert.deepEqual(s.current(), { a: 1 });
  assert.equal(s.canRedo(), true);
  assert.deepEqual(s.redo(), { value: { a: 2 } });
  assert.equal(s.canRedo(), false);
});

test("重复状态不占步数：拖滑杆连发同一个值只算一次", () => {
  const s = h();
  s.push({ v: 1 });
  assert.equal(s.push({ v: 1 }), false);
  assert.equal(s.push({ v: 1 }), false);
  assert.equal(s.size(), 1);
  // 对象引用不同但内容相同也算同一个
  assert.equal(s.push(JSON.parse('{"v":1}')), false);
  assert.equal(s.push({ v: 2 }), true);
  assert.equal(s.size(), 2);
});

test("撤回中间再改，会砍掉旧分支", () => {
  const s = h();
  s.push({ v: 1 });
  s.push({ v: 2 });
  s.push({ v: 3 });
  s.undo(); // 回到 2
  assert.deepEqual(s.current(), { v: 2 });
  s.push({ v: 9 });
  assert.equal(s.canRedo(), false);
  assert.equal(s.size(), 3);
  assert.deepEqual(s.undo(), { value: { v: 2 } });
});

test("超过上限丢最老的，最新的永远留着", () => {
  const s = h();
  for (let i = 0; i < 9; i++) s.push({ v: i });
  assert.equal(s.size(), 5);
  assert.deepEqual(s.current(), { v: 8 });
  // 一路撤到底应该是第 4 步（0..3 已被丢掉）
  let cur = null;
  let r;
  while ((r = s.undo())) cur = r.value;
  assert.deepEqual(cur, { v: 4 });
  assert.equal(s.canUndo(), false);
});

test("换图重置：栈清空，历史不能跨图", () => {
  const s = h();
  s.push({ v: 1 });
  s.push({ v: 2 });
  s.reset({ v: 0 });
  assert.equal(s.size(), 1);
  assert.equal(s.canUndo(), false);
  assert.deepEqual(s.current(), { v: 0 });
  s.reset();
  assert.equal(s.size(), 0);
  assert.equal(s.current(), null);
});

test("上限至少能装一步，默认值是 40", () => {
  assert.equal(LIMIT, 40);
  const s = createHistory(1);
  s.push({ v: 1 });
  s.push({ v: 2 });
  assert.equal(s.size(), 1);
  assert.equal(s.canUndo(), false);
});

test("每步可以带名字，没带就用兜底标签", () => {
  const s = h();
  s.push({ v: 1 }, "打开图片");
  s.push({ v: 2 });
  s.push({ v: 3 }, "调色");
  assert.deepEqual(s.entries(), [
    { index: 0, label: "打开图片", current: false, thumb: null },
    { index: 1, label: UNNAMED, current: false, thumb: null },
    { index: 2, label: "调色", current: true, thumb: null },
  ]);
});

test("标签不参与「重复状态不占步」的判断", () => {
  const s = h();
  s.push({ v: 1 }, "A");
  assert.equal(s.push({ v: 1 }, "B"), false);
  assert.equal(s.size(), 1);
  assert.equal(s.entries()[0].label, "A");
});

test("goto 能一步跳到任意历史，越界和原地都不动", () => {
  const s = h();
  s.push({ v: 0 }, "起点");
  s.push({ v: 1 }, "第二步");
  s.push({ v: 2 }, "第三步");
  assert.deepEqual(s.goto(0), { value: { v: 0 } });
  assert.equal(s.index(), 0);
  assert.deepEqual(s.goto(2), { value: { v: 2 } });
  assert.equal(s.index(), 2);
  assert.equal(s.goto(2), null); // 原地
  assert.equal(s.goto(9), null);
  assert.equal(s.goto(-1), null);
  assert.equal(s.goto(1.5), null);
  // 跳过去之后还能继续撤/重做
  assert.deepEqual(s.undo(), { value: { v: 1 } });
  assert.deepEqual(s.redo(), { value: { v: 2 } });
});

test("entries 里 current 一直指着当前位置", () => {
  const s = h();
  s.push({ v: 0 }, "打开");
  s.push({ v: 1 }, "裁剪");
  s.push({ v: 2 }, "调色");
  s.undo();
  assert.deepEqual(s.entries().map((e) => e.current), [false, true, false]);
  s.undo();
  assert.deepEqual(s.entries().map((e) => e.current), [true, false, false]);
  assert.equal(s.entries()[1].label, "裁剪");
});

test("reset 也能带标签：换图之后第一步叫「打开图片」", () => {
  const s = h();
  s.push({ v: 1 }, "调色");
  s.reset({ v: 0 }, "打开图片");
  assert.deepEqual(s.entries(), [{ index: 0, label: "打开图片", current: true, thumb: null }]);
  // 不给标签就退回兜底值，不会留下空字符串
  s.reset({ v: 9 });
  assert.equal(s.entries()[0].label, UNNAMED);
});

test("序列化不了的值也不丢步（宁可多存，不静默丢撤销）", () => {
  const s = h();
  const cyclic = { n: 1 };
  cyclic.self = cyclic;
  assert.equal(s.push(cyclic), true);
  assert.equal(s.size(), 1);
  assert.equal(s.push({ v: 1 }), true);
  assert.equal(s.size(), 2);
});

test("每步可以带缩略图，跟着 entries 出来", () => {
  const s = h();
  const tiny = "data:image/webp;base64,AAAA";
  s.push({ v: 0 }, "打开图片", tiny);
  s.push({ v: 1 }, "调色");
  assert.deepEqual(s.entries().map((e) => e.thumb), [tiny, null]);
  // 缩略图不参与"这一步是否重复"的判断：同样的参数换个缩略图还是同一步
  assert.equal(s.push({ v: 1 }, "调色", "data:image/webp;base64,BBBB"), false);
  assert.equal(s.entries()[1].thumb, null);
  assert.equal(s.size(), 2);
});

test("reset 带缩略图：换图之后第一步就有小图", () => {
  const s = h();
  s.push({ v: 1 }, "调色", "data:x");
  s.reset({ v: 0 }, "打开图片", "data:y");
  assert.deepEqual(s.entries(), [{ index: 0, label: "打开图片", current: true, thumb: "data:y" }]);
  // 空字符串 / undefined 都规整成 null，界面按"没有图"处理
  s.reset({ v: 3 }, "打开图片", "");
  assert.equal(s.entries()[0].thumb, null);
});

test("缩略图不会让栈变慢或变形：40 步全是字符串", () => {
  const s = createHistory(40);
  for (let i = 0; i < 40; i++) s.push({ v: i }, `第 ${i} 步`, `data:image/webp;base64,${i}`);
  assert.equal(s.size(), 40);
  const list = s.entries();
  assert.equal(list.length, 40);
  assert.equal(list[39].thumb, "data:image/webp;base64,39");
  // 撤到中间，缩略图仍然各归各位
  s.goto(10);
  assert.deepEqual(s.entries().map((e) => e.current).filter(Boolean).length, 1);
  assert.equal(s.entries()[10].thumb, "data:image/webp;base64,10");
});

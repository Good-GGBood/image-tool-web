import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_RECENT,
  STORAGE_KEY,
  VERSION,
  parseRecent,
  pushRecent,
  serializeRecent,
  withoutPins,
} from "../src/core/recent.js";

test("空值、坏 JSON、怪形状都读成空表，从不抛", () => {
  assert.deepEqual(parseRecent(null), []);
  assert.deepEqual(parseRecent(""), []);
  assert.deepEqual(parseRecent("这不是 json"), []);
  assert.deepEqual(parseRecent("123"), []);
  assert.deepEqual(parseRecent('{"v":1}'), []);
  assert.deepEqual(parseRecent('{"v":1,"recent":"crop"}'), []);
});

test("认 {v,recent} 和裸数组两种形状", () => {
  assert.deepEqual(parseRecent('{"v":1,"recent":["crop","compress"]}'), ["crop", "compress"]);
  assert.deepEqual(parseRecent('["crop"]'), ["crop"]);
});

test("读的时候顺手清掉重复项和非字符串", () => {
  assert.deepEqual(parseRecent('["crop","crop","",null,7,"resize"]'), ["crop", "resize"]);
});

test("valid 给了就丢掉已经不存在的工具", () => {
  const raw = '["crop","这个工具删了","resize"]';
  assert.deepEqual(parseRecent(raw, ["crop", "resize", "compress"]), ["crop", "resize"]);
  assert.deepEqual(parseRecent(raw), ["crop", "这个工具删了", "resize"]);
});

test("读的时候也按上限截断", () => {
  const many = JSON.stringify(Array.from({ length: MAX_RECENT + 5 }, (_, i) => `t${i}`));
  assert.equal(parseRecent(many).length, MAX_RECENT);
  assert.deepEqual(parseRecent(many)[0], "t0");
});

test("写出去的字符串能再读回来，形状是 {v,recent}", () => {
  const text = serializeRecent(["crop", "resize"]);
  assert.equal(JSON.parse(text).v, VERSION);
  assert.deepEqual(parseRecent(text), ["crop", "resize"]);
});

test("写的时候同样清重复、限长", () => {
  const text = serializeRecent(["crop", "crop", null, "resize"]);
  assert.deepEqual(JSON.parse(text).recent, ["crop", "resize"]);
  const long = serializeRecent(Array.from({ length: MAX_RECENT + 3 }, (_, i) => `t${i}`));
  assert.equal(JSON.parse(long).recent.length, MAX_RECENT);
});

test("新用过的排在最前面", () => {
  assert.deepEqual(pushRecent(["crop"], "resize"), ["resize", "crop"]);
  assert.deepEqual(pushRecent([], "crop"), ["crop"]);
});

test("已经在表里的会被挪到最前，不会出现两份", () => {
  assert.deepEqual(pushRecent(["crop", "resize", "compress"], "resize"), ["resize", "crop", "compress"]);
  assert.deepEqual(pushRecent(["crop"], "crop"), ["crop"]);
});

test("超出上限时从尾巴掉出去", () => {
  const list = ["a", "b", "c", "d", "e", "f"];
  const next = pushRecent(list, "g", 6);
  assert.deepEqual(next, ["g", "a", "b", "c", "d", "e"]);
  assert.equal(next.length, 6);
  assert.equal(next.includes("f"), false);
});

test("max 为 0 或负数时给出空表，空命令也不往表里塞", () => {
  assert.deepEqual(pushRecent(["crop"], "resize", 0), []);
  assert.deepEqual(pushRecent(["crop"], "", 6), ["crop"]);
  assert.deepEqual(pushRecent(null, "crop", 6), ["crop"]);
  assert.deepEqual(pushRecent(["crop"], null, 6), ["crop"]);
});

test("pushRecent 不改传进来的数组", () => {
  const list = ["crop", "resize"];
  const copy = list.slice();
  pushRecent(list, "compress");
  assert.deepEqual(list, copy);
});

test("「最近」里不重复画已经置顶的那几个", () => {
  assert.deepEqual(withoutPins(["crop", "resize", "compress"], ["resize"]), ["crop", "compress"]);
  assert.deepEqual(withoutPins(["crop"], []), ["crop"]);
  assert.deepEqual(withoutPins(["crop", "resize"], ["crop", "resize"]), []);
});

test("withoutPins 遇到怪输入不抛", () => {
  assert.deepEqual(withoutPins(null, null), []);
  assert.deepEqual(withoutPins(["crop", "crop"], "crop"), ["crop"]);
  assert.deepEqual(withoutPins(["crop"], null), ["crop"]);
});

test("常量自洽：键名不撞置顶，上限是个合理的小数", () => {
  assert.equal(STORAGE_KEY, "image-tool.recent");
  assert.equal(STORAGE_KEY.includes("pins"), false);
  assert.equal(Number.isInteger(VERSION) && VERSION >= 1, true);
  assert.equal(Number.isInteger(MAX_RECENT) && MAX_RECENT >= 3 && MAX_RECENT <= 8, true);
});

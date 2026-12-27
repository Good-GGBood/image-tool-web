import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_PINS,
  STORAGE_KEY,
  VERSION,
  isPinned,
  movePin,
  parsePins,
  serializePins,
  togglePin,
} from "../src/core/pins.js";

test("空值、坏 JSON、怪形状都读成空表，从不抛", () => {
  assert.deepEqual(parsePins(null), []);
  assert.deepEqual(parsePins(""), []);
  assert.deepEqual(parsePins("这不是 json"), []);
  assert.deepEqual(parsePins("123"), []);
  assert.deepEqual(parsePins('{"v":1}'), []);
  assert.deepEqual(parsePins('{"v":1,"pins":"crop"}'), []);
});

test("认 {v,pins} 和裸数组两种形状", () => {
  assert.deepEqual(parsePins('{"v":1,"pins":["crop","compress"]}'), ["crop", "compress"]);
  assert.deepEqual(parsePins('["crop"]'), ["crop"]);
});

test("读的时候顺手清掉重复项和非字符串", () => {
  assert.deepEqual(parsePins('["crop","crop","",null,7,"resize"]'), ["crop", "resize"]);
});

test("valid 给了就丢掉已经不存在的工具", () => {
  const raw = '["crop","这个工具删了","resize"]';
  assert.deepEqual(parsePins(raw, ["crop", "resize", "compress"]), ["crop", "resize"]);
  // 不给 valid 就原样保留（只做形状清洗）
  assert.deepEqual(parsePins(raw), ["crop", "这个工具删了", "resize"]);
});

test("读的时候也按上限截断", () => {
  const many = JSON.stringify(Array.from({ length: MAX_PINS + 5 }, (_, i) => `t${i}`));
  assert.equal(parsePins(many).length, MAX_PINS);
  assert.equal(parsePins(many)[0], "t0");
});

test("serialize → parse 是一趟往返", () => {
  const list = ["gradient", "crop"];
  const raw = serializePins(list);
  assert.equal(JSON.parse(raw).v, VERSION);
  assert.deepEqual(parsePins(raw), list);
  // 存的时候也清洗：重复项只留一个
  assert.deepEqual(parsePins(serializePins(["a", "a", "b"])), ["a", "b"]);
});

test("新钉的排最前面", () => {
  const r1 = togglePin([], "crop");
  assert.deepEqual(r1, { list: ["crop"], pinned: true, full: false });
  const r2 = togglePin(r1.list, "gradient");
  assert.deepEqual(r2.list, ["gradient", "crop"]);
  assert.equal(r2.pinned, true);
});

test("再点一次是取消，顺序不动别人", () => {
  const r = togglePin(["gradient", "crop", "resize"], "crop");
  assert.deepEqual(r.list, ["gradient", "resize"]);
  assert.equal(r.pinned, false);
  assert.equal(r.full, false);
});

test("钉满之后再钉不进去，但也不报错", () => {
  const full = Array.from({ length: MAX_PINS }, (_, i) => `t${i}`);
  const r = togglePin(full, "crop");
  assert.equal(r.full, true);
  assert.equal(r.pinned, false);
  assert.deepEqual(r.list, full);
  // 钉满的时候仍然可以取消
  const off = togglePin(full, "t0");
  assert.equal(off.pinned, false);
  assert.equal(off.list.length, MAX_PINS - 1);
});

test("怪参数不改列表", () => {
  const base = ["crop"];
  assert.deepEqual(togglePin(base, "").list, base);
  assert.deepEqual(togglePin(base, null).list, base);
  assert.deepEqual(togglePin(base, 42).list, base);
  assert.deepEqual(togglePin(null, "crop").list, ["crop"]);
  assert.deepEqual(base, ["crop"]); // 传入的数组不被改
});

test("movePin 左右挪、撞到两头就停", () => {
  const base = ["a", "b", "c"];
  assert.deepEqual(movePin(base, "b", -1), ["b", "a", "c"]);
  assert.deepEqual(movePin(base, "b", 1), ["a", "c", "b"]);
  assert.deepEqual(movePin(base, "a", -1), ["a", "b", "c"]); // 已经在最前
  assert.deepEqual(movePin(base, "c", 5), ["a", "b", "c"]); // 越界夹到末尾
  assert.deepEqual(movePin(base, "没有这个", 1), ["a", "b", "c"]);
  assert.deepEqual(movePin(base, "a", 0), ["a", "b", "c"]);
  assert.deepEqual(base, ["a", "b", "c"]); // 原数组不动
});

test("isPinned 认列表不认字符串", () => {
  assert.equal(isPinned(["crop"], "crop"), true);
  assert.equal(isPinned(["crop"], "resize"), false);
  assert.equal(isPinned(null, "crop"), false);
  assert.equal(isPinned("crop", "crop"), false);
});

test("存储键与版本号是约定好的常量", () => {
  assert.equal(STORAGE_KEY, "image-tool.pins");
  assert.equal(VERSION, 1);
  assert.equal(MAX_PINS, 8);
});

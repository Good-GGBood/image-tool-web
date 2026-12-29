import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { fullPinyin, hasLetter, initials } from "../src/core/pinyin.js";
import { rank } from "../src/core/fuzzy.js";

test("全拼覆盖工具名、侧栏别名和多音字，保留旧版简写", () => {
  assert.equal(fullPinyin("切图"), "qietu");
  assert.equal(fullPinyin("调整尺寸"), "tiaozhengchicun");
  assert.equal(fullPinyin("色彩调整"), "secaitiaozheng");
  assert.equal(fullPinyin("调色"), "tiaose");
  assert.equal(fullPinyin("色调匹配"), "sediaopipei");
  assert.equal(fullPinyin("双重曝光"), "shuangchongbaoguang");
  assert.equal(fullPinyin("JPEG 重编码"), "jpegchongbianma");
  assert.equal(initials("JPEG 重编码"), "jpegzbm");
  assert.equal(fullPinyin("长截图拼接"), "changjietupinjie");
  assert.equal(fullPinyin("套用参数"), "taoyongcanshu");
  assert.equal(fullPinyin("配色方案"), "peisefangan");
});

test("initials：常见工具名", () => {
  assert.equal(initials("切图"), "qt");
  assert.equal(initials("雪碧图"), "xbt");
  assert.equal(initials("拼接"), "pj");
  assert.equal(initials("压缩"), "ys");
  assert.equal(initials("证件照排版"), "zjzpb");
});

test("initials：多音字按工具里的读法", () => {
  // 长截图 / 长阴影 都是 chang，不是 zhang
  assert.equal(initials("长截图拼接"), "cjtpj");
  assert.equal(initials("长阴影"), "cyy");
  // 调色是 tiao，色调是 diao
  assert.equal(initials("调色"), "ts");
  assert.equal(initials("色调匹配"), "sdpp");
  // 双重曝光是 chong
  assert.equal(initials("双重曝光"), "scbg");
  // 查重是 cha zhong
  assert.equal(initials("查重"), "cz");
});

test("initials：拉丁与数字原样保留、空白丢掉", () => {
  assert.equal(initials("转 PDF"), "zpdf");
  assert.equal(initials("APNG 拆帧"), "apngcz");
  // 位 不在任何工具名里，按「表外的字丢掉」处理，只剩 8 + 色(s) + 深(s)
  assert.equal(initials("8 位色深"), "8ss");
  assert.equal(initials("16 位 PNG"), "16png");
  assert.equal(initials("  GIF   拆帧 "), "gifcz");
});

test("initials：表外的字丢掉，不会变成乱码", () => {
  const s = initials("切图齉");
  assert.equal(s, "qt");
  assert.equal(hasLetter("齉"), false);
});

test("initials：空值与纯拉丁", () => {
  assert.equal(initials(""), "");
  assert.equal(initials(null), "");
  assert.equal(initials(undefined), "");
  assert.equal(initials("gamutmap"), "gamutmap");
});

test("hasLetter：表里的字", () => {
  assert.equal(hasLetter("图"), true);
  assert.equal(hasLetter("a"), false);
});

test("app.js 里每个中文标签都能算出一串合法首字母（表没漏字）", () => {
  const app = readFileSync(new URL("../src/studio/app.js", import.meta.url), "utf8");
  const labels = [...app.matchAll(/(?:label|name|title):\s*"([^"]*)"/g)]
    .map((m) => m[1])
    .filter((s) => /[\u4e00-\u9fff]/.test(s));
  assert.ok(labels.length > 200, `只找到 ${labels.length} 个标签，正则是不是坏了`);
  const bad = labels.filter(s => [...s].some(ch => /[\u4e00-\u9fff]/.test(ch) && !hasLetter(ch)));
  assert.deepEqual(bad, []);
});

test("搜索：打 qt 命中「切图」，打 xbt 命中「雪碧图」", () => {
  const entries = [
    { cmd: "split", label: "切图", tab: "版式", group: "切开", pinyin: initials("切图") },
    { cmd: "sprite", label: "雪碧图", tab: "版式", group: "切开", pinyin: initials("雪碧图") },
    { cmd: "compress", label: "压缩", tab: "整批", group: "体积", pinyin: initials("压缩") },
  ];
  const fields = (e) => [
    [e.label, 3],
    [e.cmd, 2],
    [e.pinyin || "", 1.8],
    [`${e.tab} / ${e.group}`, 1.2],
  ];
  const top = (q) => rank(q, entries, { fields, limit: 3 })[0]?.item.label;

  assert.equal(top("qt"), "切图");
  assert.equal(top("xbt"), "雪碧图");
  assert.equal(top("ys"), "压缩");
  // 原文搜索不受影响
  assert.equal(top("切图"), "切图");
  assert.equal(top("sprite"), "雪碧图");
});

test("搜索：首字母全拼不会压过原文命中", () => {
  const entries = [
    { cmd: "sprite", label: "雪碧图", tab: "版式", group: "切开", pinyin: "xbt" },
    { cmd: "xbt", label: "某个东西", tab: "查看", group: "杂项", pinyin: "mgdx" },
  ];
  const fields = (e) => [
    [e.label, 3],
    [e.cmd, 2],
    [e.pinyin || "", 1.8],
    [`${e.tab} / ${e.group}`, 1.2],
  ];
  // 命令名精确等于查询，应当排第一
  assert.equal(rank("xbt", entries, { fields, limit: 2 })[0].item.cmd, "xbt");
});

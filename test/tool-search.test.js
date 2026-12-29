import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createToolSearch } from "../src/core/tool-search.js";
import { fullPinyin, initials } from "../src/core/pinyin.js";

const read = file => readFileSync(new URL("../src/studio/" + file + ".js", import.meta.url), "utf8");
const aliases = Object.fromEntries([...read("ribbon").match(/const labels = \{(.*?)\};/s)[1]
  .matchAll(/(\w+):\s*"([^"]+)"/g)].map(([, key, name]) => [key, name]));
const entries = [...read("app").matchAll(/cmd:\s*"(\w+)",\s*label:\s*"([^"]+)"/g)]
  .filter(([, cmd]) => !["open", "clear"].includes(cmd))
  .map(([, cmd, alias]) => ({ cmd, alias, label: aliases[cmd] || alias, tab: "常用", group: "基础调整" }));
const search = createToolSearch(entries);
const top = q => search(q)[0]?.item.cmd;

test("所有工具都能用自己的命令直达，侧栏名和工具名的全拼与简写都能找到", () => {
  assert.equal(entries.length, 226);
  for (const { cmd, label, alias } of entries) {
    assert.equal(top(cmd), cmd);
    for (const name of new Set([label, alias])) {
      for (const query of [name, fullPinyin(name), initials(name)]) {
        assert.ok(search(query).some(r => r.item.cmd === cmd), cmd + " / " + query);
      }
    }
  }
});

test("支持常用说法、简写、全角、空格和带声调的拼音", () => {
  for (const [q, cmd] of Object.entries({
    "九宫格": "split", "去定位": "metastrip", "删除 EXIF": "metastrip",
    "缩小文件": "compress", "批量改名": "batch", "剪裁": "crop", "马赛克": "redact",
    "调色": "adjust", "tiáo sè": "adjust", "tupianyasuo": "compress", "频率分离": "freqsep",
    "备份预设": "preset", "导入预设": "preset", "调色配方": "preset",
    "找不同": "imgdiff", "图片对比": "imgdiff", "比较两张图": "imgdiff",
    "相同文件": "dupe", "图片去重": "dupe", "相似图片": "dupe",
    "同步调色": "copyedit", "批量调色": "copyedit", "复制参数": "copyedit",
    "tpys": "compress", "ys": "compress", "QT": "split", "ＴＯＰＤＦ": "topdf",
  })) assert.equal(top(q), cmd, q);
  assert.equal(top("pín lǜ fēn lí"), top("频率分离"));
  assert.deepEqual(search("   "), []);
  assert.deepEqual(search("找不着这个东西"), []);
});

test("只用标题命中位置高亮，别名、命令和分组不会错标标题", () => {
  assert.deepEqual(search("片压")[0].hits, [1, 2]);
  for (const q of ["yasuo", "cutout", "九宫格", "切图", "基础调整", "qt"]) {
    assert.deepEqual(search(q)[0].hits, [], q);
  }
  assert.equal(search("九宫格")[0].keyword, "九宫格");
  const results = search("图", 4);
  assert.equal(new Set(results.map(r => r.item.cmd)).size, 4);
});

test("按常见的操作说法直接找到对应工具", () => {
  for (const [q, cmd] of Object.entries({
    "图片裁剪": "crop", "裁剪图片": "crop", "图片加水印": "watermark", "去除背景": "cutout",
    "转成PDF": "topdf", "转换成PNG": "convert", "转成 jpg": "convert", "调整大小": "resize",
    "清除元数据": "metastrip", "查看图片信息": "info",
  })) assert.equal(top(q), cmd, q);
});

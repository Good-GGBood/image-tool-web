import test from "node:test";
import assert from "node:assert/strict";
import { batchNames, MAX_START } from "../src/core/batch-names.js";
import { zipNames } from "../src/core/zip.js";

test("不填前缀沿用原名，编号选项即使暂时无效也不影响导出", () => {
  const names = batchNames(2, { prefix: "  ", start: NaN });
  assert.equal(names.entry("D:/相册/海边.夜景.jpg", 0, "png"), "海边.夜景.png");
  assert.equal(names.archive("D:/相册/海边.夜景.jpg"), "海边.夜景-batch.zip");
  assert.equal(names.archive("A.JPG", true), "A-applied.zip");
  assert.deepEqual(zipNames(["a.jpg", "A.png"].map((v, i) => names.entry(v, i, "webp"))), ["a.webp", "A-2.webp"]);
});

test("默认按导出位置编号，压缩包和条目均不需要带出原名", () => {
  const names = batchNames(3, { prefix: "  夜/景  " });
  assert.equal(names.entry("私人相册.jpg", 0, "png"), "夜_景-001.png");
  assert.equal(names.entry("私人相册.jpg", 2, "png"), "夜_景-003.png");
  assert.equal(names.archive("私人相册.jpg", true), "夜_景-applied.zip");
  const more = batchNames(2, { prefix: "旅途", start: 999 });
  assert.equal(more.entry("a", 0, "jpg"), "旅途-0999.jpg");
  assert.equal(more.entry("b", 1, "jpg"), "旅途-1000.jpg");
});

test("数字从零开始、补零或加原名，跨位数不会截断", () => {
  const opts = { prefix: "相片", padding: "2", original: true, start: 0 };
  const names = batchNames(120, opts);
  assert.equal(names.entry("图.1.gif", 0, "png"), "相片-00-图.1.png");
  assert.equal(names.entry("图.2.gif", 119, "png"), "相片-119-图.2.png");
  assert.equal(batchNames(5, { ...opts, padding: "0" }).entry("样片", 2, "jpg"), "相片-2-样片.jpg");
  const [long] = zipNames([names.entry("猫".repeat(200) + ".png", 0, "jpg")]);
  assert.ok(Buffer.byteLength(long) <= 255);
  assert.match(long, /^相片-00-猫+\.jpg$/);
});

test("错误输入不能生成含 NaN 或负数的编号", () => {
  for (const start of [-1, 3.5, NaN, Infinity, MAX_START + 1]) {
    assert.throws(() => batchNames(10, { prefix: "图", start }), /起始编号/);
  }
  assert.throws(() => batchNames(10, { prefix: "图", padding: "90" }), /位数/);
});

test("源图名超过字节预算时仍能区分批量处理和套用到全部的压缩包", () => {
  const names = batchNames(1);
  const file = "相片🌅".repeat(34) + ".png";
  for (const apply of [false, true]) {
    const archive = names.archive(file, apply);
    assert.ok(Buffer.byteLength(archive) <= 255);
    assert.ok(archive.isWellFormed());
    assert.ok(archive.endsWith(apply ? "-applied.zip" : "-batch.zip"));
  }
});
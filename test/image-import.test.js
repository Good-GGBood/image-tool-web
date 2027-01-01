import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate as tick } from "node:timers/promises";
import { checkPixels, decodeImage, isImageFile } from "../src/core/decode.js";
import { createImagePicker, createImportQueue } from "../src/core/image-import.js";

function gate() {
  let open;
  const wait = new Promise(resolve => { open = resolve; });
  return { open, wait };
}

test("缺失 MIME 时只接受常见图片后缀，保留浏览器标记的图片类型", () => {
  assert.ok(isImageFile({ name: "test.JPEG" }));
  assert.ok(isImageFile({ type: "application/octet-stream", name: "test.AVIF" }));
  assert.ok(isImageFile({ type: "image/webp" }));
  assert.ok(!isImageFile({ type: "text/plain", name: "test.png" }));
  assert.ok(!isImageFile({ name: "a.png.txt" }));
  assert.ok(!isImageFile({ name: "no-extension" }));
});

test("等待编辑模块期间可以取消，初始化失败后下一批仍可导入", async () => {
  const decoded = [];
  const errors = [];
  const queue = createImportQueue(async file => { decoded.push(file.name); return {}; });
  let release;
  const waiting = queue.add([{ name: "wait" }], { prepare: () => new Promise(r => { release = r; }) });
  await tick();
  queue.cancel();
  release();
  assert.equal(await waiting, null);
  const failed = await queue.add([{ name: "a" }, { name: "b" }], {
    prepare: async () => { throw new Error("offline"); },
    failed: (file, error) => errors.push([file.name, error.message]),
  });
  assert.deepEqual(failed, []);
  assert.equal(errors.length, 1);
  assert.match(errors[0][1], /编辑模块载入失败/);
  await queue.add([{ name: "ok" }], { prepare: async () => {} });
  assert.deepEqual(decoded, ["ok"]);
});

test("连续选择按提交顺序串行解码，错误不会丢掉同批的有效图", async () => {
  const slow = gate();
  const seen = [];
  const failed = [];
  const queue = createImportQueue(async file => {
    seen.push(file);
    if (file === "a") await slow.wait;
    if (file === "bad") throw new Error("bad");
    return { source: file };
  });
  const first = queue.add(["a", "bad", "b"], { failed: file => failed.push(file) });
  const second = queue.add(["c"]);
  await tick();
  assert.deepEqual(seen, ["a"]);
  slow.open();
  assert.deepEqual((await first).map(item => item.source), ["a", "b"]);
  assert.deepEqual((await second).map(item => item.source), ["c"]);
  assert.deepEqual(failed, ["bad"]);
  assert.deepEqual(seen, ["a", "bad", "b", "c"]);
});

test("取消时立即释放已有位图、清理迟到结果、跳过排队批次，之后可继续导入", async () => {
  const slow = gate();
  const seen = [], closed = [];
  const queue = createImportQueue(async file => {
    seen.push(file);
    if (file === 2) await slow.wait;
    return { source: { close: () => closed.push(file) } };
  });
  const first = queue.add([1, 2, 3]);
  const second = queue.add([4]);
  await tick();
  queue.cancel();
  assert.deepEqual(closed, [1]);
  const next = queue.add([5]);
  slow.open();
  assert.equal(await first, null);
  assert.equal(await second, null);
  assert.equal((await next)[0].file, 5);
  assert.deepEqual(seen, [1, 2, 5]);
  assert.deepEqual(closed, [1, 2]);
});

test("取消后不必等旧解码完成：排队批次立即结束，新图可先返回", async () => {
  const slow = gate();
  const decoded = [], closed = [], settled = [];
  const queue = createImportQueue(async file => {
    decoded.push(file);
    if (file === "slow") await slow.wait;
    return { source: { close: () => closed.push(file) } };
  });
  const old = queue.add(["slow", "skip"]).then(result => settled.push(result));
  const queued = queue.add(["queued"]).then(result => settled.push(result));
  await tick();
  queue.cancel();
  const fresh = queue.add(["new"]).then(result => settled.push(result[0].file));
  await tick();
  try {
    assert.deepEqual(decoded, ["slow", "new"]);
    assert.deepEqual(settled, [null, null, "new"]);
  } finally {
    slow.open();
    await Promise.all([old, queued, fresh]);
  }
  assert.deepEqual(closed, ["slow"]);
});

test("堆栈按剩余帧位和单图大小过滤，过大文件不占帧位", async () => {
  const queue = createImportQueue(file => ({ source: file.size }));
  const skipped = [];
  const images = await queue.add([10, 1, 2, 3].map(size => ({ size })), {
    maxBytes: 5, remaining: () => 2, failed: file => skipped.push(file.size),
  });
  assert.deepEqual(images.map(item => item.source), [1, 2]);
  assert.deepEqual(skipped, [10, 3]);
});

test("参考图连续替换只使用最后一次，关闭面板后迟到的位图会释放", async () => {
  const slow = gate();
  const closed = [];
  const loader = createImagePicker(async file => {
    if (file !== "new") await slow.wait;
    return { source: { close: () => closed.push(file) }, name: file };
  });
  const old = loader.read("old");
  assert.equal((await loader.read("new")).name, "new");
  const abandoned = loader.read("other");
  loader.cancel();
  slow.open();
  assert.equal(await old, null);
  assert.equal(await abandoned, null);
  assert.deepEqual(closed, ["old", "other"]);
});

test("过大、无效的位图会在解码层释放", async () => {
  const original = globalThis.createImageBitmap;
  const closed = [];
  try {
    for (const width of [0, 12001]) {
      globalThis.createImageBitmap = async () => ({ width, height: 10000, close: () => closed.push(width) });
      await assert.rejects(decodeImage(new Blob(["test"])), /尺寸/);
    }
    assert.deepEqual(closed, [0, 12001]);
    assert.equal(checkPixels(12000, 10000), 120);
    assert.throws(() => checkPixels(NaN, 20), /尺寸/);
  } finally {
    if (original === undefined) delete globalThis.createImageBitmap;
    else globalThis.createImageBitmap = original;
  }
});

test("导入时对每个文件只做一次快照，解码和存档使用同一份内容", async () => {
  const calls = [];
  const queue = createImportQueue(async file => {
    calls.push("decode:" + file.name);
    return { source: file };
  });
  const added = await queue.add([{ name: "one" }, { name: "two" }], {
    async prepareFile(file) {
      calls.push("copy:" + file.name);
      return { name: file.name + ".copy" };
    },
  });
  assert.deepEqual(calls, ["copy:one", "decode:one.copy", "copy:two", "decode:two.copy"]);
  for (const image of added) assert.equal(image.file, image.source);
});

test("准备文件时取消不再开始解码，失败的单张不会阻断下一张", async () => {
  let count = 0;
  const queue = createImportQueue(async () => { count++; return {}; });
  let ready;
  const p = queue.add(["first"], { prepareFile: () => new Promise(resolve => { ready = resolve; }) });
  await tick();
  queue.cancel();
  ready("late");
  assert.equal(await p, null);
  await tick();
  assert.equal(count, 0);
  const errors = [];
  const added = await queue.add(["bad", "ok"], {
    prepareFile(file) { if (file === "bad") throw new Error("error"); return file; },
    failed(file) { errors.push(file); },
  });
  assert.deepEqual(errors, ["bad"]);
  assert.equal(added[0].file, "ok");
});

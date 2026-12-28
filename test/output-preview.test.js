import test from "node:test";
import assert from "node:assert/strict";
import { createOutputPreview } from "../src/studio/output-preview.js";

const file = (n = 1) => ({ blob: new Blob(["a".repeat(n)]) });

test("下载跳过等待时间，与正在估算的任务及已完成的小文件共享结果", async () => {
  let count = 0;
  const preview = createOutputPreview(async () => file(++count), { delay: 10000 });
  preview.schedule();
  const [a, b] = await Promise.all([preview.read(), preview.read()]);
  assert.equal(a, b);
  assert.equal(await preview.read(), a);
  assert.equal(count, 1);
  preview.schedule();
  assert.notEqual(await preview.read(), a);
  assert.equal(count, 2);
  preview.dispose();
});

test("超过缓存上限的结果不会被 Promise 长期保留供下次复用", async () => {
  let count = 0;
  const preview = createOutputPreview(async () => file(++count), { maxBytes: 1 });
  await preview.read();
  await preview.read();
  assert.equal(count, 1);
  preview.invalidate();
  await preview.read();
  await preview.read();
  assert.equal(count, 3);
});

test("快速改参数只编码最后的设置，旧任务退出前不并行占用第二张画布", async () => {
  let count = 0;
  let release;
  const preview = createOutputPreview(async () => {
    count++;
    if (count === 1) await new Promise(resolve => { release = resolve; });
    return file(count);
  });
  const first = preview.read();
  await Promise.resolve();
  preview.schedule();
  const skipped = preview.read();
  preview.schedule();
  const final = preview.read();
  await Promise.resolve();
  assert.equal(count, 1);
  release();
  await assert.rejects(first, { name: "AbortError" });
  await assert.rejects(skipped, { name: "AbortError" });
  assert.equal((await final).blob.size, 2);
  assert.equal(count, 2);
});

test("取消下载或关闭面板会丢掉迟到结果，异常后可重新估算", async () => {
  let calls = 0;
  const preview = createOutputPreview(async () => {
    if (++calls === 1) throw new Error("编码失败");
    return file(calls);
  });
  await assert.rejects(preview.read(), /编码失败/);
  const controller = new AbortController();
  const download = preview.read(controller.signal);
  await Promise.resolve();
  controller.abort();
  await assert.rejects(download, { name: "AbortError" });
  assert.equal((await preview.read()).blob.size, 3);
  preview.dispose();
  await assert.rejects(preview.read(), { name: "AbortError" });
});

test("取消后立刻重试不复用已取消的编码，仍按顺序释放画布", async () => {
  let calls = 0;
  let release;
  const preview = createOutputPreview(async () => {
    if (++calls === 1) await new Promise(resolve => { release = resolve; });
    return file(calls);
  });
  const stop = new AbortController();
  const old = preview.read(stop.signal);
  await Promise.resolve();
  stop.abort();
  const retry = preview.read();
  await Promise.resolve();
  assert.equal(calls, 1);
  release();
  const [first, second] = await Promise.allSettled([old, retry]);
  assert.equal(first.reason.name, "AbortError");
  assert.equal(second.status, "fulfilled");
  assert.equal(second.value.blob.size, 2);
  assert.equal(await preview.read(), second.value);
  preview.dispose();
});

test("后台估算完成后能直接下载，手动失效会取消未开始的定时任务", async () => {
  let done;
  let calls = 0;
  const started = new Promise(resolve => { done = resolve; });
  const preview = createOutputPreview(async () => { done(); return file(++calls); }, { delay: 0 });
  preview.schedule();
  await started;
  assert.equal((await preview.read()).blob.size, 1);
  preview.schedule();
  preview.invalidate();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(calls, 1);
});

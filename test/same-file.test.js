import test from "node:test";
import assert from "node:assert/strict";
import { sameFiles, uneditedCopies } from "../src/core/same-file.js";

test("小文件逐字节比较，不受文件名、文件类型和列表间隔影响", async () => {
  const files = [new File(["abc"], "甲.png"), new File(["abd"], "甲.png"), new Blob(["abc"]),
    new File(["abc"], "乙.jpg"), new Blob(["abd"]), null, new Blob([])];
  assert.deepEqual(await sameFiles(files), { groups: [[0, 2, 3], [1, 4]], skipped: 2 });
});

test("同尺寸和开头也要读到最后一个字节，单独的大小不用打开", async () => {
  const bytes = new Uint8Array(600123);
  const a = new Blob([bytes]);
  const copy = new Blob([bytes]);
  bytes[bytes.length - 1] = 1;
  const b = new Blob([bytes]);
  const other = new Blob([bytes]);
  bytes[300000] = 7;
  const c = new Blob([bytes]);
  const unique = { size: 12, slice() { throw new Error("不应读取"); } };
  const progress = [];
  const result = await sameFiles([a, b, c, unique, other, copy], { onProgress: (i, n) => progress.push([i, n]) });
  assert.deepEqual(result.groups, [[0, 5], [1, 4]]);
  assert.deepEqual(progress.at(-1), [5, 5]);
});

test("核对可取消，短读和读取失败都不能给出可移除的结果", async () => {
  const ctrl = new AbortController();
  const a = new Blob(["1234"]);
  await assert.rejects(sameFiles([a, a], { signal: ctrl.signal, onProgress: () => ctrl.abort() }), { name: "AbortError" });
  const short = { size: 4, slice: () => new Blob(["1"]) };
  await assert.rejects(sameFiles([a, short]), /长度/);
  const fail = { size: 4, slice() { throw new Error("读取失败"); } };
  await assert.rejects(sameFiles([a, fail]), /读取失败/);
});

test("相同文件优先保留所有编辑过的版本，未编辑的组至少保留一份", () => {
  const docs = [false, true, false, true, false, false, true].map(edited => ({ edited }));
  assert.deepEqual(uneditedCopies([[0, 1, 2, 3], [4, 5], [6]], docs), [0, 2, 5]);
});

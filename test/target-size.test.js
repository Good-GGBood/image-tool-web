import test from "node:test";
import assert from "node:assert/strict";
import { canvasToBlob, encodeOutput, encodeToTarget } from "../src/core/encode.js";
import { parseBytes } from "../src/core/format.js";

const size = quality => ({ quality, size: Math.round(quality * 1000) });

test("体积输入支持大小写、空格和二进制单位", () => {
  for (const [input, bytes] of [["100 KB", 102400], [".5m", 524288], ["1.5 MiB", 1572864], ["2kib", 2048], ["1B", 1], ["1.25kb", 1280], [120, 120]]) {
    assert.equal(parseBytes(input), bytes);
  }
});

test("无效数字、非正值、不到一字节和溢出不能悄悄当作有效上限", () => {
  for (const value of ["", "1.2.3mb", "2..", ".", "0.01B", "1KBB", "-5", "9".repeat(300) + "G", -10, 0, NaN, Infinity, null]) {
    assert.equal(parseBytes(value), null, String(value));
  }
});

test("目标宽松时只编码一次，保留最高质量", async () => {
  let calls = 0;
  const result = await encodeToTarget(q => { calls++; return size(q); }, 2000);
  assert.equal(result.reached, true);
  assert.equal(result.blob.quality, 0.95);
  assert.equal(calls, 1);
});

test("所有结果均超标时返回实际尝试过的最小文件，包含最低质量", async () => {
  const tried = [];
  const result = await encodeToTarget(q => { tried.push(q); return size(q); }, 200);
  assert.equal(result.reached, false);
  assert.equal(result.blob.size, 300);
  assert.ok(tried.includes(0.3));
  assert.ok(tried.length <= 6);
});

test("不能漏掉恰好达标的端点，AVIF 预算不超过三次", async () => {
  const tried = [];
  const result = await encodeToTarget(q => { tried.push(q); return size(q); }, 300, { steps: 3 });
  assert.equal(result.reached, true);
  assert.equal(result.blob.size, 300);
  assert.ok(tried.length <= 3);
});

test("中间上限选取满足约束的较高质量", async () => {
  const { blob, reached } = await encodeToTarget(size, 550);
  assert.ok(reached && blob.size <= 550 && blob.size > 510);
});

test("大小与质量不严格单调时，超标回退仍取字节数最小的结果", async () => {
  const result = await encodeToTarget(q => ({ size: q === 0.3 ? 400 : 350 }), 200);
  assert.equal(result.reached, false);
  assert.equal(result.blob.size, 350);
});

test("中止旧估算后不再发起下一轮编码", async () => {
  const controller = new AbortController();
  let calls = 0;
  await assert.rejects(encodeToTarget(q => {
    calls++;
    controller.abort();
    return size(q);
  }, 400, { signal: controller.signal }), { name: "AbortError" });
  assert.equal(calls, 1);
});

test("两条画布编码路径均拒绝错格式、空文件与无结果", async () => {
  const png = new Blob(["png"], { type: "image/png" });
  for (const mock of [
    blob => ({ async convertToBlob() { return blob; } }),
    blob => ({ toBlob(done) { done(blob); } }),
  ]) {
    assert.equal(await canvasToBlob(mock(png), "image/png"), png);
    await assert.rejects(canvasToBlob(mock(png), "image/webp"), /image\/webp/);
    await assert.rejects(canvasToBlob(mock(null), "image/png"), /导出失败/);
    await assert.rejects(canvasToBlob(mock(new Blob([])), "image/png"), /导出失败/);
  }
});

test("单轮 PNG 编码结束前取消，不能返回迟到的文件", async () => {
  const controller = new AbortController();
  const canvas = {
    async convertToBlob() {
      controller.abort();
      return new Blob(["png"], { type: "image/png" });
    },
  };
  await assert.rejects(encodeOutput(canvas, {
    format: "png", signal: controller.signal,
  }), { name: "AbortError" });
});

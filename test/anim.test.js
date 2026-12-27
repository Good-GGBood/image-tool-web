// 动图 GIF：纯字节操作，Node 里直接跑，不需要 canvas 桩。

import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeAnimatedGif, DEFAULT } from "../src/core/anim.js";
import { readGifFrames } from "../src/core/gifdecode.js";
import { encodeGif } from "../src/core/gif.js";
import { inspectAnimation } from "../src/core/animinfo.js";

const bytes = async (blob) => new Uint8Array(await blob.arrayBuffer());
const text = (u8, from, to) => String.fromCharCode(...u8.slice(from, to));

/** 造一帧纯色（或按坐标着色）的 ImageData 形状 */
function frame(width, height, paint) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const [r, g, b, a] = paint(x, y);
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a ?? 255;
    }
  }
  return { data, width, height };
}

/** graphic control extension 的数量 == 帧数 */
const gceCount = (u8) => {
  let n = 0;
  for (let i = 0; i + 1 < u8.length; i++) if (u8[i] === 0x21 && u8[i + 1] === 0xf9) n++;
  return n;
};

test("单帧输出合法 GIF89a", async () => {
  const blob = await encodeAnimatedGif([frame(8, 6, () => [31, 111, 235])]);
  assert.equal(blob.type, "image/gif");
  const u8 = await bytes(blob);
  assert.equal(text(u8, 0, 6), "GIF89a");
  assert.equal(u8.at(-1), 0x3b, "应以 trailer 0x3B 收尾");
});

test("三帧就写三个图形控制块", async () => {
  const blob = await encodeAnimatedGif([
    frame(8, 6, () => [255, 0, 0]),
    frame(8, 6, () => [0, 255, 0]),
    frame(8, 6, () => [0, 0, 255]),
  ]);
  assert.equal(gceCount(await bytes(blob)), 3);
});

test("循环时写 NETSCAPE 块，不循环时不写", async () => {
  const f = [frame(4, 4, () => [10, 20, 30])];
  assert.ok(text(await bytes(await encodeAnimatedGif(f, { loop: true })), 0, 200).includes("NETSCAPE2.0"));
  assert.ok(!text(await bytes(await encodeAnimatedGif(f, { loop: false })), 0, 200).includes("NETSCAPE2.0"));
});

test("delay 换算成 1/100 秒，且不写 0", async () => {
  const u8 = await bytes(await encodeAnimatedGif([frame(4, 4, () => [1, 2, 3])], { delay: 120 }));
  const at = u8.findIndex((b, i) => b === 0x21 && u8[i + 1] === 0xf9);
  assert.ok(at >= 0, "应能找到图形控制块");
  // 结构：0x21 0xF9 0x04 packed delayLo delayHi 0x00
  assert.equal(u8[at + 2], 4);
  assert.equal(u8[at + 4] | (u8[at + 5] << 8), 12, "120ms 应写成 12");

  const zero = await bytes(await encodeAnimatedGif([frame(4, 4, () => [1, 2, 3])], { delay: 0 }));
  const at0 = zero.findIndex((b, i) => b === 0x21 && zero[i + 1] === 0xf9);
  assert.ok((zero[at0 + 4] | (zero[at0 + 5] << 8)) >= 2, "0 会被顶到最小 2");
});

test("透明帧会带上透明标记", async () => {
  const clear = frame(6, 6, () => [0, 0, 0, 0]);
  const u8 = await bytes(await encodeAnimatedGif([clear], { maxColors: 4 }));
  const at = u8.findIndex((b, i) => b === 0x21 && u8[i + 1] === 0xf9);
  // packed 字节的 bit0 是 transparentColorFlag
  assert.equal(u8[at + 3] & 1, 1);
});

test("全不透明时不带透明标记", async () => {
  const u8 = await bytes(await encodeAnimatedGif([frame(6, 6, () => [200, 100, 50])]));
  const at = u8.findIndex((b, i) => b === 0x21 && u8[i + 1] === 0xf9);
  assert.equal(u8[at + 3] & 1, 0);
});

test("空输入会明确报错，不是静默产出空文件", async () => {
  await assert.rejects(() => encodeAnimatedGif([]), /没有可用的帧/);
  await assert.rejects(
    () => encodeAnimatedGif([{ width: 0, height: 0, data: new Uint8ClampedArray(0) }]),
    /没有可用的帧/,
  );
});

test("颜色数被夹在 2..256，默认值合理", async () => {
  assert.equal(DEFAULT.maxColors, 256);
  assert.equal(DEFAULT.loop, true);
  const tiny = await encodeAnimatedGif([frame(8, 8, (x, y) => [x * 30, y * 30, 128])], { maxColors: 1 });
  assert.ok(tiny.size > 0, "1 色应被夹到 2 色后仍能编码");
});

test("两色和多色 GIF 保留单个透明像素、纯黑和半透明阈值，静态和多帧一致", async () => {
  const sample = frame(12, 8, (x, y) => [x * 20, y * 31, x * y, x === 1 && y === 0 ? 127 : 128]);
  const clear = frame(12, 8, () => [0, 0, 0, 0]);
  const before = sample.data.slice();
  const canvas = { width: 12, height: 8, getContext: () => ({ getImageData: () => sample }) };
  const alpha = f => f.data.filter((_, i) => i % 4 === 3);
  const expected = alpha(sample).map(a => a < 128 ? 0 : 255);
  for (const maxColors of [2, 3, 4, 16, 256]) {
    const still = await readGifFrames(await bytes(await encodeGif(canvas, { maxColors })));
    assert.deepEqual(alpha(still.frames[0]), expected);
    const anim = await readGifFrames(await bytes(await encodeAnimatedGif([sample, clear, sample], { maxColors })));
    assert.deepEqual(alpha(anim.frames[0]), expected);
    assert.deepEqual(alpha(anim.frames[1]), alpha(clear));
    assert.deepEqual(alpha(anim.frames[2]), expected);
  }
  assert.deepEqual(sample.data, before);
});

test("采样时只有一个实色像素也不会被忽略，支持子数组", async () => {
  const data = new Uint8ClampedArray(501 * 401 * 4 + 8).subarray(4, -4);
  data.set([211, 17, 4, 255], data.length - 4);
  const encoded = await encodeAnimatedGif([{ width: 501, height: 401, data }]);
  const { frames } = await readGifFrames(await bytes(encoded));
  assert.deepEqual(frames[0].data, data);
});

test("播放次数换算为 GIF 重复次数，时长按 10 毫秒取整且不溢出", async () => {
  const f = frame(2, 2, () => [1, 2, 3]);
  for (const [plays, repeat, delay, actual] of [[0, 0, 1, 20], [1, null, 135, 140], [3, 2, 80, 80], [65536, 65535, 999999, 655350]]) {
    const buffer = await bytes(await encodeAnimatedGif([f, f], { plays, delay }));
    assert.equal((await readGifFrames(buffer)).loop, repeat);
    const info = await inspectAnimation(buffer);
    assert.equal(info.loop, plays || null);
    assert.deepEqual(info.delays, [actual, actual]);
  }
});

test("画幅和数据不一致时拒绝输出", async () => {
  const f = frame(2, 2, () => [1, 2, 3]);
  await assert.rejects(encodeAnimatedGif([f, { ...f, height: 1 }]), /尺寸/);
  await assert.rejects(encodeAnimatedGif([{ ...f, width: 65536 }]), /范围/);
  await assert.rejects(encodeAnimatedGif([{ ...f, data: f.data.slice(4) }]), /长度/);
});

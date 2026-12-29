import assert from "node:assert/strict";
import test from "node:test";

import * as omggifNs from "omggif";
import { encodeAnimatedGif } from "../src/core/anim.js";
import { openGif, readGifFrames, totalSeconds, MAX_FRAMES } from "../src/core/gifdecode.js";

const { GifWriter } = omggifNs.GifWriter ? omggifNs : omggifNs.default;

function solid(width, height, rgb, alpha = 255) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgb[0];
    data[i + 1] = rgb[1];
    data[i + 2] = rgb[2];
    data[i + 3] = alpha;
  }
  return { data, width, height };
}

/** 左上角一块小矩形，其余透明 —— 用来验证 disposal 的叠帧行为 */
function corner(width, height, rgb) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height / 2; y++) {
    for (let x = 0; x < width / 2; x++) {
      const i = (y * width + x) * 4;
      data[i] = rgb[0];
      data[i + 1] = rgb[1];
      data[i + 2] = rgb[2];
      data[i + 3] = 255;
    }
  }
  return { data, width, height };
}

const px = (frame, x, y) => {
  const i = (y * frame.width + x) * 4;
  return [...frame.data.slice(i, i + 4)];
};

test("自己编出来的 GIF 能原样读回来：尺寸、帧数、颜色", async () => {
  const frames = [
    solid(20, 10, [255, 0, 0]),
    solid(20, 10, [0, 255, 0]),
    solid(20, 10, [0, 0, 255]),
  ];
  const blob = await encodeAnimatedGif(frames, { delay: 200 });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const gif = await readGifFrames(bytes);

  assert.equal(gif.width, 20);
  assert.equal(gif.height, 10);
  assert.equal(gif.frames.length, 3);
  assert.equal(gif.truncated, false);
  assert.deepEqual(px(gif.frames[0], 5, 5), [255, 0, 0, 255]);
  assert.deepEqual(px(gif.frames[1], 5, 5), [0, 255, 0, 255]);
  assert.deepEqual(px(gif.frames[2], 5, 5), [0, 0, 255, 255]);
});

test("帧时长是 1/100 秒，读回来跟写进去的一致", async () => {
  const blob = await encodeAnimatedGif([solid(8, 8, [10, 10, 10]), solid(8, 8, [20, 20, 20])], { delay: 120 });
  const gif = await readGifFrames(new Uint8Array(await blob.arrayBuffer()));
  assert.equal(gif.frames[0].delay, 12);
  assert.equal(gif.frames[1].delay, 12);
});

test("循环次数读得出来，不循环就是 null 或 0", async () => {
  const looped = await encodeAnimatedGif([solid(8, 8, [1, 2, 3]), solid(8, 8, [4, 5, 6])], { loop: true });
  const once = await encodeAnimatedGif([solid(8, 8, [1, 2, 3]), solid(8, 8, [4, 5, 6])], { loop: false });
  const a = await readGifFrames(new Uint8Array(await looped.arrayBuffer()));
  const b = await readGifFrames(new Uint8Array(await once.arrayBuffer()));
  assert.equal(a.loop, 0);
  assert.ok(b.loop === null || b.loop === -1 || b.loop === 0);
});

/** 手搓 GIF：只有这样才能造出"局部更新 + 保留上一帧"的帧，gifenc 写不出局部帧 */
function handMade(width, height, frames) {
  const buf = new Uint8Array(1024 * 1024);
  const writer = new GifWriter(buf, width, height, { loop: 0 });
  for (const f of frames) writer.addFrame(f.x, f.y, f.w, f.h, f.index, f.opts);
  return buf.slice(0, writer.end());
}

test("按需解码共用像素缓冲，恢复到局部更新前，可在中止后重新取帧", async () => {
  const opts = { palette: [0xff0000, 0x00ff00], delay: 10, disposal: 1 };
  const image = await openGif(handMade(4, 2, [
    { x: 0, y: 0, w: 4, h: 2, index: new Array(8).fill(0), opts },
    { x: 0, y: 0, w: 2, h: 2, index: [1,1,1,1], opts: { ...opts, disposal: 3 } },
    { x: 2, y: 0, w: 2, h: 2, index: [1,1,1,1], opts },
  ]));
  assert.equal(image.frames.length, 3);
  assert.ok(image.frames.every(f => !f.data));
  const controller = new AbortController();
  const stream = image.pixels(3, controller.signal);
  const first = stream.next().value;
  assert.deepEqual([...first.slice(0, 4)], [255, 0, 0, 255]);
  assert.equal(stream.next().value, first);
  assert.deepEqual([...first.slice(0, 4)], [0, 255, 0, 255]);
  controller.abort();
  assert.throws(() => stream.next(), { name: "AbortError" });
  const full = Array.from(image.pixels(), data => data.slice());
  assert.deepEqual([...full[2].slice(0, 4)], [255, 0, 0, 255]);
  assert.deepEqual([...full[2].slice(8, 12)], [0, 255, 0, 255]);
});

test("透明像素不覆盖底下的内容（dispose 1 的局部帧）", async () => {
  // 第一帧整幅红；第二帧只重画右上四分之一，且不带透明 → 左下应该还是红
  const full = new Array(16 * 16).fill(0);
  const patch = new Array(8 * 8).fill(1);
  const gif = await readGifFrames(
    handMade(16, 16, [
      { x: 0, y: 0, w: 16, h: 16, index: full, opts: { palette: [0xff0000, 0x00ff00], delay: 10, disposal: 1 } },
      { x: 8, y: 0, w: 8, h: 8, index: patch, opts: { palette: [0xff0000, 0x00ff00], delay: 10, disposal: 1 } },
    ]),
  );

  assert.deepEqual(px(gif.frames[0], 2, 2), [255, 0, 0, 255]);
  assert.deepEqual(px(gif.frames[1], 2, 2), [255, 0, 0, 255], "左下的红应该还在");
  assert.deepEqual(px(gif.frames[1], 12, 2), [0, 255, 0, 255], "右上应该是新画的绿");
});

test("dispose 2 的帧会把它的区域清成透明，不留给下一帧", async () => {
  const full = new Array(8 * 8).fill(0);
  const gif = await readGifFrames(
    handMade(8, 8, [
      { x: 0, y: 0, w: 8, h: 8, index: full, opts: { palette: [0xff0000, 0x0000ff], delay: 10, disposal: 2 } },
      { x: 0, y: 0, w: 8, h: 8, index: new Array(8 * 8).fill(1), opts: { palette: [0xff0000, 0x0000ff], delay: 10 } },
    ]),
  );
  assert.deepEqual(px(gif.frames[0], 4, 4), [255, 0, 0, 255]);
  assert.deepEqual(px(gif.frames[1], 4, 4), [0, 0, 255, 255]);
});

test("局部帧读出来是整幅画，不是那一小块", async () => {
  const gif = await readGifFrames(
    handMade(20, 20, [
      { x: 2, y: 3, w: 5, h: 4, index: new Array(20).fill(0), opts: { palette: [0x0000ff, 0xffffff], delay: 10 } },
    ]),
  );
  const f = gif.frames[0];
  assert.equal(f.width, 20);
  assert.equal(f.height, 20);
  assert.equal(f.data.length, 20 * 20 * 4);
  assert.deepEqual(px(f, 3, 4), [0, 0, 255, 255], "局部帧该画在 (2,3) 起的位置");
  assert.deepEqual(px(f, 0, 0), [0, 0, 0, 0], "没画到的地方是透明的");
});

test("帧数上限生效并如实说明被截断", async () => {
  const frames = Array.from({ length: 6 }, (_, i) => solid(10, 10, [i * 40, 0, 0]));
  const blob = await encodeAnimatedGif(frames, { delay: 100 });
  const gif = await readGifFrames(new Uint8Array(await blob.arrayBuffer()), { maxFrames: 3 });
  assert.equal(gif.frames.length, 3);
  assert.equal(gif.truncated, true);
});

test("不是 GIF 的字节会明确报错，不是静默返回空", async () => {
  await assert.rejects(() => readGifFrames(new Uint8Array([1, 2, 3, 4, 5, 6])), /不是有效的 GIF/);
});

test("总时长把没有时长的帧按默认 100ms 算", () => {
  assert.equal(totalSeconds([{ delay: 20 }, { delay: 20 }]), 0.4);
  assert.equal(totalSeconds([{ delay: 0 }, { delay: 0 }]), 0.2);
  assert.equal(totalSeconds([]), 0);
});

test("默认单次最多解 60 帧", () => {
  assert.equal(MAX_FRAMES, 60);
});

import assert from "node:assert/strict";
import test from "node:test";

import * as omggifNs from "omggif";
import { encodeAnimatedGif } from "../src/core/anim.js";
import { encodeAnimatedPng, readChunks } from "../src/core/apng.js";
import {
  inspectAnimation,
  summarize,
  frameLine,
  reportText,
  GIF_UNIT_MS,
  SMALL_DELAY_MS,
  MAX_LIST,
  KIND_LABEL,
} from "../src/core/animinfo.js";

const { GifWriter } = omggifNs.GifWriter ? omggifNs : omggifNs.default;

/** omggif 的色表是 24 位整数数组（`r<<16 | g<<8 | b`），长度必须是 2 的幂 */
const PALETTE = [0x000000, 0xff0000, 0x00ff00, 0x0000ff];

function solid(width, height, rgb) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgb[0];
    data[i + 1] = rgb[1];
    data[i + 2] = rgb[2];
    data[i + 3] = 255;
  }
  return { data, width, height };
}

/** 左上角一块小矩形，其余涂 0 号色（黑）—— 用来造 GIF 的「差分帧」 */
function patch(w, h, x0, y0, pw, ph, index) {
  const px = new Uint8Array(w * h);
  for (let y = y0; y < y0 + ph; y += 1) {
    for (let x = x0; x < x0 + pw; x += 1) px[y * w + x] = index;
  }
  return px;
}

function buildGif({ width, height, loop, frames }) {
  const buf = new Uint8Array(2 * 1024 * 1024);
  const opts = { palette: PALETTE };
  if (loop !== undefined) opts.loop = loop;
  const gw = new GifWriter(buf, width, height, opts);
  for (const f of frames) {
    const frameOpts = { delay: f.delay ?? 0, disposal: f.disposal ?? 2 };
    if (f.palette) frameOpts.palette = f.palette;
    if (f.transparent !== undefined) frameOpts.transparent = f.transparent;
    gw.addFrame(f.x ?? 0, f.y ?? 0, f.w ?? width, f.h ?? height, f.pixels, frameOpts);
  }
  const end = gw.end();
  return buf.slice(0, end);
}

const gifFrames = (n, width = 24, height = 16, delay = 10) =>
  Array.from({ length: n }, (_, i) => ({
    pixels: new Uint8Array(width * height).fill((i % 3) + 1),
    delay,
  }));

async function apng(frames, opts) {
  const blob = await encodeAnimatedPng(frames, opts);
  return new Uint8Array(await blob.arrayBuffer());
}

/** 把 acTL 的 num_plays 改成 n（不动 CRC —— readChunks 不校验 CRC，这一点本身也值得写进测试） */
function setPlays(bytes, n) {
  const out = bytes.slice();
  for (let i = 8; i + 8 <= out.length; ) {
    const len = (out[i] << 24) | (out[i + 1] << 16) | (out[i + 2] << 8) | out[i + 3];
    const type = String.fromCharCode(out[i + 4], out[i + 5], out[i + 6], out[i + 7]);
    if (type === "acTL") {
      out[i + 12] = (n >>> 24) & 0xff;
      out[i + 13] = (n >>> 16) & 0xff;
      out[i + 14] = (n >>> 8) & 0xff;
      out[i + 15] = n & 0xff;
      return out;
    }
    i += 12 + len;
  }
  throw new Error("没找到 acTL");
}

test("认格式：GIF 头、PNG 签名、乱字节各走一条路", async () => {
  const gif = buildGif({ width: 8, height: 8, loop: 0, frames: gifFrames(2, 8, 8) });
  assert.equal((await inspectAnimation(gif)).kind, "gif");

  const png = await apng([solid(8, 8, [255, 0, 0])]);
  assert.equal((await inspectAnimation(png)).kind, "png");

  const junk = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const r = await inspectAnimation(junk);
  assert.equal(r.kind, "unknown");
  assert.equal(r.animated, false);
  assert.equal(r.bytes, 9);
  assert.match(r.notes.join(" "), /既不是 GIF87a\/89a，也不是 PNG 签名/);
  assert.match(summarize(r), /认不出来：9 字节/);
});

test("GIF：帧数、画幅、时长、无限循环", async () => {
  const bytes = buildGif({ width: 24, height: 16, loop: 0, frames: gifFrames(3, 24, 16, 10) });
  const r = await inspectAnimation(bytes);
  assert.equal(r.label, KIND_LABEL.gif);
  assert.equal(r.width, 24);
  assert.equal(r.height, 16);
  assert.equal(r.frames, 3);
  assert.equal(r.animated, true);
  assert.deepEqual(r.delays, [100, 100, 100]);
  assert.equal(r.duration, 300);
  assert.equal(r.loop, null);
  assert.match(r.loopLabel, /无限循环/);
  assert.equal(r.uniform, true);
});

test("GIF：没有循环扩展时 loop 记 1，标签写「播一遍就停」", async () => {
  const bytes = buildGif({ width: 16, height: 16, frames: gifFrames(2, 16, 16) });
  const r = await inspectAnimation(bytes);
  assert.equal(r.loop, 1);
  assert.match(r.loopLabel, /播一遍就停/);
});

test("GIF：Netscape 扩展里的 3 次重复对应总共播放 4 遍", async () => {
  const bytes = buildGif({ width: 16, height: 16, loop: 3, frames: gifFrames(2, 16, 16) });
  const r = await inspectAnimation(bytes);
  assert.equal(r.loop, 4);
  assert.match(r.loopLabel, /4/);
});

test("GIF：delay 的单位是 1/100 秒，换算成毫秒", async () => {
  const bytes = buildGif({
    width: 16,
    height: 16,
    loop: 0,
    frames: [{ pixels: new Uint8Array(16 * 16).fill(1), delay: 2 }],
  });
  const r = await inspectAnimation(bytes);
  assert.equal(GIF_UNIT_MS, 10);
  assert.deepEqual(r.delays, [2 * GIF_UNIT_MS]);
});

test("GIF：写 0 厘秒的帧，报告要说清浏览器按 100 ms 播", async () => {
  const bytes = buildGif({
    width: 16,
    height: 16,
    loop: 0,
    frames: [
      { pixels: new Uint8Array(16 * 16).fill(1), delay: 0 },
      { pixels: new Uint8Array(16 * 16).fill(2), delay: 0 },
    ],
  });
  const r = await inspectAnimation(bytes);
  assert.deepEqual(r.delays, [0, 0]);
  assert.equal(r.duration, 0);
  assert.ok(SMALL_DELAY_MS > 0);
  assert.match(r.notes.join(" "), /0–1 厘秒/);
});

test("GIF：差分帧与整幅帧分开数，矩形记下来", async () => {
  const w = 32;
  const h = 32;
  const bytes = buildGif({
    width: w,
    height: h,
    loop: 0,
    frames: [
      { pixels: patch(w, h, 0, 0, w, h, 1), delay: 10 },
      { pixels: patch(8, 8, 4, 4, 8, 8, 2), x: 4, y: 4, w: 8, h: 8, delay: 10 },
    ],
  });
  const r = await inspectAnimation(bytes);
  assert.equal(r.fullFrames, 1);
  assert.equal(r.diffFrames, 1);
  assert.deepEqual(r.rects[1], { x: 4, y: 4, w: 8, h: 8 });
  assert.match(r.notes.join(" "), /只写了改动的那块矩形/);
});

test("GIF：透明索引与局部色表都记下来", async () => {
  const bytes = buildGif({
    width: 16,
    height: 16,
    loop: 0,
    frames: [
      { pixels: new Uint8Array(16 * 16).fill(1), delay: 10, transparent: 0 },
      { pixels: new Uint8Array(16 * 16).fill(2), delay: 10, palette: PALETTE },
    ],
  });
  const r = await inspectAnimation(bytes);
  assert.equal(r.transparent, true);
  assert.equal(r.localPalettes, 1);
  assert.match(r.notes.join(" "), /透明索引/);
  assert.match(r.notes.join(" "), /局部色表/);
});

test("GIF：单帧就是静态图，标签写「不会动」", async () => {
  const bytes = buildGif({ width: 16, height: 16, loop: 0, frames: gifFrames(1, 16, 16) });
  const r = await inspectAnimation(bytes);
  assert.equal(r.animated, false);
  assert.equal(r.frames, 1);
  assert.equal(r.loopLabel, "不会动");
  assert.match(summarize(r), /静态一张/);
  assert.match(r.notes.join(" "), /只有 1 帧/);
});

test("GIF：每帧字节加起来不超过文件总字节", async () => {
  const bytes = buildGif({ width: 24, height: 24, loop: 0, frames: gifFrames(4, 24, 24) });
  const r = await inspectAnimation(bytes);
  const sum = r.frameBytes.reduce((a, b) => a + b, 0);
  assert.ok(sum > 0);
  assert.ok(sum < r.bytes, `帧数据 ${sum} 应小于文件 ${r.bytes}`);
  assert.equal(r.avgFrameBytes, Math.round(r.bytes / r.frames));
});

test("GIF：GIF87a 头也认（不是只有 89a）", async () => {
  const bytes = buildGif({ width: 16, height: 16, loop: 0, frames: gifFrames(2, 16, 16) });
  const old = bytes.slice();
  old[4] = 0x37; // 89a → 87a
  const r = await inspectAnimation(old);
  assert.equal(r.kind, "gif");
});

test("APNG：帧数、时长、无限循环（upng 写死 num_plays = 0）", async () => {
  const bytes = await apng([solid(24, 16, [255, 0, 0]), solid(24, 16, [0, 255, 0])], { delay: 120 });
  const r = await inspectAnimation(bytes);
  assert.equal(r.kind, "apng");
  assert.equal(r.width, 24);
  assert.equal(r.height, 16);
  assert.equal(r.frames, 2);
  assert.deepEqual(r.delays, [120, 120]);
  assert.equal(r.duration, 240);
  assert.equal(r.loop, null);
  assert.match(r.loopLabel, /无限循环/);
  assert.equal(r.bitDepth, 8);
  assert.equal(r.transparent, true, "upng 写出的是 ctype 6，带 alpha");
});

test("APNG：把 acTL 的 num_plays 改掉，循环次数跟着变", async () => {
  const bytes = await apng([solid(16, 16, [255, 0, 0]), solid(16, 16, [0, 0, 255])], { delay: 100 });
  const three = await inspectAnimation(setPlays(bytes, 3));
  assert.equal(three.loop, 3);
  assert.match(three.loopLabel, /3/);
  const once = await inspectAnimation(setPlays(bytes, 1));
  assert.equal(once.loop, 1);
});

test("APNG：无损档每帧整幅；量化档出现差分帧", async () => {
  const base = solid(48, 48, [30, 60, 90]);
  const changed = solid(48, 48, [30, 60, 90]);
  for (let y = 8; y < 16; y += 1) {
    for (let x = 8; x < 16; x += 1) {
      const i = (y * 48 + x) * 4;
      changed.data[i] = 250;
      changed.data[i + 1] = 20;
      changed.data[i + 2] = 20;
    }
  }
  const lossless = await inspectAnimation(await apng([base, changed], { delay: 100, colors: 0 }));
  assert.equal(lossless.fullFrames, 2);
  assert.equal(lossless.diffFrames, 0);

  const quantized = await inspectAnimation(await apng([base, changed], { delay: 100, colors: 64 }));
  assert.equal(quantized.fullFrames, 1);
  assert.equal(quantized.diffFrames, 1);
  assert.ok(
    quantized.frameBytes[1] < quantized.frameBytes[0],
    `差分帧 ${quantized.frameBytes[1]} 应小于整幅帧 ${quantized.frameBytes[0]}`,
  );
});

test("APNG：静态 PNG（没有 acTL）走 png 分支并说明原因", async () => {
  const bytes = await apng([solid(20, 20, [10, 20, 30])]);
  const r = await inspectAnimation(bytes);
  assert.equal(r.kind, "png");
  assert.equal(r.animated, false);
  assert.equal(r.frames, 1);
  assert.match(r.notes.join(" "), /没有 acTL/);
  assert.equal(r.loopLabel, "不会动");
});

test("APNG：截断的文件直接报错，不返回半份报告", async () => {
  const bytes = await apng([solid(16, 16, [255, 0, 0]), solid(16, 16, [0, 255, 0])], { delay: 100 });
  await assert.rejects(() => inspectAnimation(bytes.slice(0, bytes.length - 20)), /越界|截断/);
});

test("APNG：fcTL 序号被改坏时，报告里要提醒播放器可能放弃", async () => {
  const bytes = await apng([solid(16, 16, [255, 0, 0]), solid(16, 16, [0, 0, 255])], { delay: 100 });
  const chunks = readChunks(bytes);
  let seen = 0;
  let target = -1;
  let at = 8;
  for (const c of chunks) {
    if (c.type === "fcTL") {
      seen += 1;
      if (seen === 2) {
        target = at + 8; // 块头之后就是序号
        break;
      }
    }
    at += 12 + c.length;
  }
  assert.ok(target > 0);
  const broken = bytes.slice();
  broken[target] = 9;
  const r = await inspectAnimation(broken);
  assert.match(r.notes.join(" "), /序号不连续/);
});

test("APNG：帧长不等时 fastest / slowest / uniform 如实反映", async () => {
  const frames = [solid(16, 16, [1, 2, 3]), solid(16, 16, [4, 5, 6]), solid(16, 16, [7, 8, 9])];
  const blob = await encodeAnimatedPng(frames, { delay: 100 });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  // 改第二帧的 delay：fcTL 的 delay_num 在块体偏移 20
  const out = bytes.slice();
  let at = 8;
  let n = 0;
  for (;;) {
    const len = (out[at] << 24) | (out[at + 1] << 16) | (out[at + 2] << 8) | out[at + 3];
    const type = String.fromCharCode(out[at + 4], out[at + 5], out[at + 6], out[at + 7]);
    if (type === "fcTL") {
      n += 1;
      if (n === 2) {
        out[at + 8 + 20] = 0;
        out[at + 8 + 21] = 40; // delay_num = 40（den = 1000）
        break;
      }
    }
    at += 12 + len;
  }
  const r = await inspectAnimation(out);
  assert.deepEqual(r.delays, [100, 40, 100]);
  assert.equal(r.fastest, 40);
  assert.equal(r.slowest, 100);
  assert.equal(r.uniform, false);
  assert.equal(r.duration, 240);
});

test("summarize：三种格式各给一句话", async () => {
  const gif = await inspectAnimation(buildGif({ width: 16, height: 16, loop: 0, frames: gifFrames(3, 16, 16, 20) }));
  assert.match(summarize(gif), /GIF · 3 帧 · 0\.60 秒 · 无限循环/);

  const apngBytes = await inspectAnimation(await apng([solid(8, 8, [1, 1, 1]), solid(8, 8, [2, 2, 2])], { delay: 50 }));
  assert.match(summarize(apngBytes), /APNG · 2 帧 · 0\.10 秒/);

  const png = await inspectAnimation(await apng([solid(8, 8, [1, 1, 1])]));
  assert.match(summarize(png), /静态一张/);
});

test("frameLine：序号补零、时长右对齐、整幅与差分标注不同", async () => {
  const bytes = await apng([solid(20, 10, [255, 0, 0]), solid(20, 10, [0, 0, 255])], { delay: 200 });
  const r = await inspectAnimation(bytes);
  const line = frameLine(r, 0);
  assert.match(line, /^#01/);
  assert.match(line, /200 ms/);
  assert.match(line, /20×10 整幅/);
  assert.match(line, / B$/);
});

test("reportText：带概览、提示、每帧清单，且长动图会截断", async () => {
  const bytes = await apng([solid(16, 16, [255, 0, 0]), solid(16, 16, [0, 255, 0])], { delay: 100 });
  const r = await inspectAnimation(bytes);
  const text = reportText(r);
  assert.match(text, /APNG · 2 帧/);
  assert.match(text, /画幅 16 × 16/);
  assert.match(text, /#01/);
  assert.match(text, /#02/);

  // 帧数超过 MAX_LIST 时只列前 MAX_LIST 帧，并说明还有多少
  const big = { ...r, frames: MAX_LIST + 25, delays: new Array(MAX_LIST + 25).fill(100) };
  big.duration = (MAX_LIST + 25) * 100;
  const bigText = reportText(big);
  assert.match(bigText, new RegExp(`还有 25 帧没列`));
  assert.ok(bigText.split("\n").length < MAX_LIST + 20, "报告不该无限长");
});

test("性能：100 帧 GIF 的结构扫描在 500 ms 内", async () => {
  const bytes = buildGif({ width: 32, height: 32, loop: 0, frames: gifFrames(100, 32, 32) });
  const t0 = performance.now();
  const r = await inspectAnimation(bytes);
  const ms = performance.now() - t0;
  assert.equal(r.frames, 100);
  assert.ok(ms < 500, `${ms.toFixed(0)}ms 太慢`);
});

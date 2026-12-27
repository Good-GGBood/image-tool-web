import assert from "node:assert/strict";
import test from "node:test";
import { inspectPng } from "../src/core/pnginfo.js";
import { framePngs } from "../src/core/apngsplit.js";

import {
  APNG_MIME,
  DEFAULT,
  encodeAnimatedPng,
  inspectApng,
  readChunks,
} from "../src/core/apng.js";

/** 造一帧纯色（可带 alpha） */
function solid(w, h, [r, g, b, a = 255]) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = a;
  }
  return { data, width: w, height: h };
}

/** 带渐变的帧：无损与量化在这类图上才有区别 */
function gradient(w, h, shift = 0) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      data[i] = (x * 8 + shift) % 256;
      data[i + 1] = (y * 8) % 256;
      data[i + 2] = ((x + y) * 4) % 256;
      data[i + 3] = 255;
    }
  }
  return { data, width: w, height: h };
}

/** 伪随机噪声帧：细节多，接近照片，量化在这里才省体积 */
function noisy(w, h, seed) {
  let s = seed;
  const rnd = () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    data[i * 4] = Math.floor(rnd() * 256);
    data[i * 4 + 1] = Math.floor(rnd() * 256);
    data[i * 4 + 2] = Math.floor(rnd() * 256);
    data[i * 4 + 3] = 255;
  }
  return { data, width: w, height: h };
}

function patch(base, w, x0, y0, pw, ph, [r, g, b]) {
  const data = Uint8ClampedArray.from(base.data);
  for (let y = y0; y < y0 + ph; y += 1) {
    for (let x = x0; x < x0 + pw; x += 1) {
      const i = (y * w + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
    }
  }
  return { data, width: base.width, height: base.height };
}

async function blobBytes(blob) {
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * 用 upng 的解码器读回像素。
 * 注意它只填「遇到下一块 fcTL 时」才把上一帧解出来，所以最后一帧永远没有 data ——
 * 这里的断言只用前面的帧，最后一帧靠结构自检 + 浏览器端验证（见交付记录）。
 */
async function decodeFrames(bytes) {
  const mod = await import("upng-js");
  const U = mod.default ?? mod;
  const dec = U.decode(bytes.buffer ?? bytes);
  const outs = U.toRGBA8(dec);
  return outs.map((b) => new Uint8Array(b));
}

function distinctColors(rgba) {
  const seen = new Set();
  for (let i = 0; i < rgba.length; i += 4) seen.add(`${rgba[i]},${rgba[i + 1]},${rgba[i + 2]}`);
  return seen.size;
}

test("默认档与可选色数", () => {
  assert.equal(DEFAULT.delay, 200);
  assert.equal(DEFAULT.colors, 0);
  assert.equal(APNG_MIME, "image/png");
});

test("1×1 半透明动画写全每帧，支持精确时长和有限播放", async () => {
  const colors = [[1, 2, 3, 127], [100, 101, 102, 220], [80, 20, 10, 255]];
  const frames = colors.map(color => solid(1, 1, color));
  const bytes = await blobBytes(await encodeAnimatedPng(frames, { delay: 137, plays: 3 }));
  const check = inspectApng(bytes);
  assert.equal(check.plays, 3);
  assert.deepEqual(check.delays, [137, 137, 137]);
  assert.deepEqual(inspectPng(bytes).badCrc, []);
  const split = framePngs(bytes);
  assert.equal(split.frames.length, 3);
  for (const [i, frame] of split.frames.entries()) {
    const [decoded] = await decodeFrames(frame.png);
    assert.deepEqual([...decoded], colors[i]);
  }
  assert.throws(() => inspectApng(bytes.slice(0, -12)), /IEND/);
});

test("播放次数限制在无符号 32 位范围，单帧保持为静态 PNG", async () => {
  const frames = [solid(2, 2, [255, 0, 0]), solid(2, 2, [0, 0, 255])];
  for (const [plays, expected] of [[-1, 0], [NaN, 0], [1, 1], [2 ** 32, 0xffffffff]]) {
    const bytes = await blobBytes(await encodeAnimatedPng(frames, { plays, colors: 64 }));
    assert.equal(inspectApng(bytes).plays, expected);
    assert.deepEqual(inspectPng(bytes).badCrc, []);
  }
  const one = await blobBytes(await encodeAnimatedPng([frames[0]], { plays: 3 }));
  assert.equal(inspectApng(one).plays, null);
});

test("readChunks 能拆出 IHDR 与 IEND，块长度读得准", () => {
  const ihdr = new Uint8Array(13);
  ihdr[3] = 3; // 宽 3
  ihdr[7] = 4; // 高 4
  ihdr[8] = 8; // 位深
  ihdr[9] = 6; // RGBA
  const mk = (type, body) => {
    const out = new Uint8Array(12 + body.length);
    out[3] = body.length;
    out.set([...type].map((c) => c.charCodeAt(0)), 4);
    out.set(body, 8);
    return out;
  };
  const bytes = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...mk("IHDR", ihdr),
    ...mk("IEND", new Uint8Array(0)),
  ]);
  const chunks = readChunks(bytes);
  assert.deepEqual(chunks.map((c) => c.type), ["IHDR", "IEND"]);
  assert.equal(chunks[0].length, 13);
  assert.equal(chunks[1].length, 0);
});

test("readChunks 对非 PNG 直接报错", () => {
  assert.throws(() => readChunks(new Uint8Array(8)), /不是 PNG/);
});

test("两帧：acTL 帧数、序号连续、首帧就是默认图、时长写对", async () => {
  const frames = [solid(8, 6, [255, 0, 0]), solid(8, 6, [0, 0, 255])];
  const bytes = await blobBytes(await encodeAnimatedPng(frames, { delay: 120 }));
  const info = inspectApng(bytes);

  assert.equal(info.frames, 2);
  assert.equal(info.plays, 0, "upng 一律写无限循环");
  assert.equal(info.width, 8);
  assert.equal(info.height, 6);
  assert.equal(info.seqOk, true);
  // 首帧 fcTL + IDAT，后续每帧 fcTL + fdAT：序号 0,1,2
  assert.equal(info.seqCount, 1 + 2 * (2 - 1));
  assert.equal(info.firstIsDefault, true);
  assert.deepEqual(info.delays, [120, 120]);
  assert.deepEqual(info.chunks.filter((c) => c === "fcTL").length, 2);
  assert.ok(info.chunks.includes("fdAT"));
  assert.equal(info.chunks[info.chunks.length - 1], "IEND");
});

test("三帧的序号是 0–4 连续（fcTL 与 fdAT 共用一条计数器）", async () => {
  const frames = [solid(6, 6, [10, 0, 0]), solid(6, 6, [0, 10, 0]), solid(6, 6, [0, 0, 10])];
  const info = inspectApng(await blobBytes(await encodeAnimatedPng(frames, { delay: 90 })));
  assert.equal(info.frames, 3);
  assert.equal(info.seqCount, 5);
  assert.equal(info.seqOk, true);
});

test("无损档：真彩 RGBA、不写调色板、逐像素一致（前两帧）", async () => {
  const w = 24;
  const h = 16;
  const frames = [gradient(w, h, 0), gradient(w, h, 37), gradient(w, h, 74)];
  const bytes = await blobBytes(await encodeAnimatedPng(frames, { delay: 100, colors: 0 }));
  const info = inspectApng(bytes);

  assert.equal(info.ctype, 6, "无损档必须是真彩 RGBA（ctype 6）");
  assert.equal(info.depth, 8);
  assert.equal(info.palette, false, "不许出现 PLTE");

  const got = await decodeFrames(bytes);
  assert.equal(got.length, 3);
  for (let f = 0; f < 2; f += 1) {
    const want = frames[f].data;
    assert.equal(got[f].length, want.length, `第 ${f} 帧长度`);
    for (let i = 0; i < want.length; i += 1) {
      assert.equal(got[f][i], want[i], `第 ${f} 帧第 ${i} 个字节`);
    }
  }
});

test("无损档保住半透明（GIF 做不到这一条）", async () => {
  const w = 10;
  const h = 10;
  const frames = [solid(w, h, [10, 20, 30, 255]), solid(w, h, [40, 50, 60, 64]), solid(w, h, [70, 80, 90, 128])];
  const bytes = await blobBytes(await encodeAnimatedPng(frames, { delay: 200 }));
  const got = await decodeFrames(bytes);
  assert.equal(got[0][3], 255);
  assert.equal(got[1][3], 64, "半透明 alpha 原样保留");
  assert.equal(got[1][0], 40);
});

test("量化档：色数被压到档位以内，且仍在 RGBA 容器里（ctype 6）", async () => {
  const w = 40;
  const h = 40;
  const frames = [gradient(w, h, 0), gradient(w, h, 40)];
  const bytes = await blobBytes(await encodeAnimatedPng(frames, { delay: 100, colors: 32 }));
  const info = inspectApng(bytes);
  assert.equal(info.ctype, 6, "即便量化，也仍写真彩（调色板那条路 upng 自己读不对）");
  assert.equal(info.palette, false);

  const got = await decodeFrames(bytes);
  const before = distinctColors(frames[0].data);
  const after = distinctColors(got[0]);
  assert.ok(before > 200, `原图色数 ${before} 应该不少`);
  assert.ok(after <= 32 * 3, `量化后色数 ${after} 应该受档位约束`);
});

test("量化档有损：像素不是原样，但偏差有界", async () => {
  const w = 32;
  const h = 32;
  const frames = [gradient(w, h, 0), gradient(w, h, 20)];
  const bytes = await blobBytes(await encodeAnimatedPng(frames, { delay: 100, colors: 16 }));
  const got = await decodeFrames(bytes);
  const want = frames[0].data;
  let maxDelta = 0;
  for (let i = 0; i < want.length; i += 1) maxDelta = Math.max(maxDelta, Math.abs(got[0][i] - want[i]));
  assert.ok(maxDelta > 0, "16 色量化应该能看出差别");
  assert.ok(maxDelta < 200, `单通道最大偏差 ${maxDelta} 不该离谱`);
});

test("量化档会做帧间差分：没变化的帧缩成 1×1，无损档每帧整幅", async () => {
  const w = 24;
  const h = 24;
  const base = gradient(w, h, 0);
  const changed = patch(base, w, 6, 6, 4, 4, [255, 0, 0]);

  const lossy = inspectApng(await blobBytes(await encodeAnimatedPng([base, changed, base], { delay: 100, colors: 64 })));
  assert.equal(lossy.rects[0].width, w, "首帧必须是整幅");
  assert.ok(lossy.rects[1].width < w, `第 2 帧只改了一小块，矩形 ${lossy.rects[1].width} 应小于整幅`);
  assert.ok(lossy.rects[2].width <= 2 && lossy.rects[2].height <= 2, "第 3 帧与第 1 帧相同，应缩成 1×1");

  const lossless = inspectApng(await blobBytes(await encodeAnimatedPng([base, changed, base], { delay: 100, colors: 0 })));
  for (const r of lossless.rects) {
    assert.equal(r.width, w, "无损档每帧整幅");
    assert.equal(r.height, h);
  }
});

test("照片类内容（细节多）：量化 + 差分明显更小", async () => {
  const w = 48;
  const h = 48;
  const base = noisy(w, h, 7);
  const frames = [base];
  for (let k = 1; k < 6; k += 1) frames.push(patch(base, w, 4 + k * 5, 10, 4, 4, [255, 0, 0]));

  const lossless = await blobBytes(await encodeAnimatedPng(frames, { delay: 100, colors: 0 }));
  const lossy = await blobBytes(await encodeAnimatedPng(frames, { delay: 100, colors: 64 }));
  assert.ok(lossy.length * 2 < lossless.length, `量化档 ${lossy.length} 应远小于无损 ${lossless.length}`);
});

test("平滑渐变：量化反而更大（别把「量化一定更小」当结论）", async () => {
  const w = 48;
  const h = 48;
  const base = gradient(w, h, 0);
  const frames = [base];
  for (let k = 1; k < 6; k += 1) frames.push(patch(base, w, 4 + k * 5, 10, 4, 4, [255, 0, 0]));

  const lossless = await blobBytes(await encodeAnimatedPng(frames, { delay: 100, colors: 0 }));
  const lossy = await blobBytes(await encodeAnimatedPng(frames, { delay: 100, colors: 128 }));
  // 渐变本身被 PNG 的滤波压得很小，量化省下的不够抵消色表与量化误差，于是变大
  assert.ok(lossy.length > lossless.length, `渐变上量化 ${lossy.length} 反而大过无损 ${lossless.length}`);
});

test("单帧：不出 acTL，就是一张普通 PNG", async () => {
  const bytes = await blobBytes(await encodeAnimatedPng([gradient(12, 12, 0)]));
  const info = inspectApng(bytes);
  assert.equal(info.frames, 1);
  assert.equal(info.plays, null, "没有 acTL 就没有 num_plays");
  assert.ok(!info.chunks.includes("acTL"));
  assert.ok(!info.chunks.includes("fcTL"));
  assert.equal(info.seqCount, 0);
  assert.equal(info.rects.length, 0);
});

test("逐帧时长按毫秒写进 fcTL（delay_num / 1000 秒）", async () => {
  for (const ms of [20, 120, 500, 1000, 4000]) {
    const frames = [solid(4, 4, [1, 2, 3]), solid(4, 4, [4, 5, 6])];
    const info = inspectApng(await blobBytes(await encodeAnimatedPng(frames, { delay: ms })));
    for (const d of info.delays) assert.equal(d, ms, `延迟 ${ms} ms 应该原样写回`);
  }
});

test("时长过小 / 过大都被夹回能写的范围", async () => {
  const two = [solid(4, 4, [0, 0, 0]), solid(4, 4, [9, 9, 9])];
  const small = inspectApng(await blobBytes(await encodeAnimatedPng(two, { delay: 1 })));
  assert.equal(small.delays[0], 20, "小于 20ms 夹到 20");
  const big = inspectApng(await blobBytes(await encodeAnimatedPng(two, { delay: 999999 })));
  assert.equal(big.delays[0], 60000, "超过 60 秒夹到 60 秒（16 位写不下）");
});

test("色数档位夹取：负数当无损，1 抬到 2，超过 256 夹到 256", async () => {
  const w = 8;
  const h = 8;
  const frames = [gradient(w, h, 0), gradient(w, h, 9)];
  const neg = inspectApng(await blobBytes(await encodeAnimatedPng(frames, { colors: -5 })));
  assert.equal(neg.ctype, 6);
  for (const colors of [1, 999]) {
    const info = inspectApng(await blobBytes(await encodeAnimatedPng(frames, { colors })));
    assert.equal(info.frames, 2, `色数 ${colors} 也该正常出图`);
  }
});

test("帧尺寸不一致：报错而不是悄悄裁掉", async () => {
  await assert.rejects(
    () => encodeAnimatedPng([solid(8, 8, [1, 1, 1]), solid(8, 6, [2, 2, 2])]),
    /帧尺寸不一致/,
  );
});

test("一帧都没有：报错", async () => {
  await assert.rejects(() => encodeAnimatedPng([]), /没有可用的帧/);
  await assert.rejects(() => encodeAnimatedPng([{ data: new Uint8ClampedArray(4), width: 0, height: 1 }]), /没有可用的帧/);
});

test("帧数据长度与画幅对不上：报错", async () => {
  const bad = { data: new Uint8ClampedArray(4), width: 4, height: 4 };
  const ok = solid(4, 4, [7, 7, 7]);
  await assert.rejects(() => encodeAnimatedPng([ok, bad]), /帧数据长度与画幅对不上/);
});

test("帧数越多，文件越大（单调性）", async () => {
  const w = 24;
  const h = 24;
  const one = await blobBytes(await encodeAnimatedPng([gradient(w, h, 0)], { delay: 100 }));
  const two = await blobBytes(await encodeAnimatedPng([gradient(w, h, 0), gradient(w, h, 30)], { delay: 100 }));
  const three = await blobBytes(
    await encodeAnimatedPng([gradient(w, h, 0), gradient(w, h, 30), gradient(w, h, 60)], { delay: 100 }),
  );
  assert.ok(two.length > one.length, `${two.length} > ${one.length}`);
  assert.ok(three.length > two.length, `${three.length} > ${two.length}`);
});

test("自检能认出被截断的文件", async () => {
  const bytes = await blobBytes(await encodeAnimatedPng([solid(8, 8, [1, 1, 1]), solid(8, 8, [2, 2, 2])]));
  assert.throws(() => inspectApng(bytes.slice(0, bytes.length - 20)), /越界|截断/);
});

test("序号被改坏时自检报 false", async () => {
  const bytes = Uint8Array.from(await blobBytes(await encodeAnimatedPng([solid(8, 8, [1, 1, 1]), solid(8, 8, [2, 2, 2])])));
  const chunks = readChunks(bytes);
  let seen = 0;
  let at = 8;
  for (const c of chunks) {
    if (c.type === "fcTL") {
      seen += 1;
      if (seen === 2) {
        const bodyAt = at + 8;
        bytes[bodyAt] = 0;
        bytes[bodyAt + 1] = 0;
        bytes[bodyAt + 2] = 0;
        bytes[bodyAt + 3] = 7;
      }
    }
    at += 12 + c.length;
  }
  assert.equal(inspectApng(bytes).seqOk, false, "序号被改坏，自检必须报 false");
});

test("性能：12 帧 320×240 无损编码在 4 秒内", async () => {
  const w = 320;
  const h = 240;
  const frames = [];
  for (let i = 0; i < 12; i += 1) frames.push(gradient(w, h, i * 7));
  const t0 = performance.now();
  const blob = await encodeAnimatedPng(frames, { delay: 100 });
  const ms = performance.now() - t0;
  assert.ok(blob.size > 0);
  assert.ok(ms < 4000, `${Math.round(ms)}ms 太慢`);
});

test("性能：自检一份 12 帧的文件在 50 毫秒内", async () => {
  const w = 200;
  const h = 150;
  const frames = [];
  for (let i = 0; i < 12; i += 1) frames.push(gradient(w, h, i * 13));
  const bytes = await blobBytes(await encodeAnimatedPng(frames, { delay: 100 }));
  const t0 = performance.now();
  inspectApng(bytes);
  const ms = performance.now() - t0;
  assert.ok(ms < 50, `自检 ${ms.toFixed(1)}ms 太慢`);
});

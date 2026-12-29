import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { SIGNATURE, makeChunk, u32 } from "../src/core/png-chunks.js";
import { zipEntries } from "./zip-entries.mjs";
import { studioUrl } from "./browser.mjs";

const red = [255, 0, 0, 255];
const blue = [0, 0, 255, 255];
const green = [0, 255, 0, 255];
const clear = [0, 0, 0, 0];

// 独立构造局部更新的 APNG，覆盖清空左半幅、还原右半幅和半透明混合。
function partialApng() {
  const frames = [
    [0, 8, blue, 0, 0],
    [0, 4, red, 1, 0],
    [4, 4, green, 2, 0],
    [0, 4, red, 0, 0],
    [4, 4, [255, 0, 0, 128], 0, 1],
    [0, 4, clear, 0, 0],
  ];
  const parts = [
    SIGNATURE, makeChunk("IHDR", [...u32(8), ...u32(8), 8, 6, 0, 0, 0]),
    makeChunk("acTL", [...u32(frames.length), ...u32(0)]),
  ];
  let seq = 0;
  for (const [i, [x, w, color, dispose, blend]] of frames.entries()) {
    const head = [seq++, w, 8, x, 0].flatMap(n => [...u32(n)]);
    parts.push(makeChunk("fcTL", [...head, 0, 10, 0, 100, dispose, blend]));
    const row = [0, ...Array(w).fill(color).flat()];
    const data = deflateSync(Buffer.from(Array(8).fill(row).flat()));
    parts.push(i ? makeChunk("fdAT", data, u32(seq++)) : makeChunk("IDAT", data));
  }
  parts.push(makeChunk("IEND", []));
  return Buffer.concat(parts);
}

export async function checkSplitAnimations(page, { gifBytes, download, decode }) {
  const side = page.locator(".side");
  const input = page.locator(".workspace > input[type=file]");
  const button = name => side.getByRole("button", { name, exact: true });
  await page.goto(studioUrl() + "?tool=apngsplit");
  await input.setInputFiles({ name: "patches.apng", mimeType: "image/apng", buffer: partialApng() });
  await button("读出帧数").click();
  const order = side.getByLabel("导出帧号");
  const zip = button("拆帧并下载 ZIP");
  const add = button("拆成帧并加进列表");
  const docs = page.locator(".doc-open");
  await order.fill("1,7");
  assert.ok(await zip.isDisabled());
  assert.ok(await add.isDisabled());
  await order.fill("６，３－１，3");
  await button("隔一帧").click();
  await side.getByText("导出顺序 6 → 2", { exact: true }).waitFor();
  const patches = zipEntries(Buffer.from(await download(zip)));
  assert.deepEqual(patches.map(f => f.name), ["patches-01.png", "patches-02.png"]);
  assert.deepEqual(await decode(patches[0].data, 6, 2), [8, 8, 128, 0, 127, 255]);
  assert.deepEqual(await decode(patches[1].data, 1, 1), [8, 8, ...red]);
  assert.equal(await docs.count(), 1, "下载不应加图");
  await order.fill("");
  await button("每帧都取").click();
  await add.click();
  await page.locator(".doc-open").nth(6).waitFor();
  const samples = await page.locator(".doc-thumb").evaluateAll(list => list.slice(1).map(canvas => {
    const ctx = canvas.getContext("2d");
    return [22, 66].map(x => [...ctx.getImageData(x, 44, 1, 1).data]);
  }));
  const purple = [128, 0, 127, 255];
  const expected = [[blue, blue], [red, blue], [clear, green], [red, blue], [red, purple], [clear, purple]];
  assert.deepEqual(samples, expected, "APNG 拆帧的清空、恢复、叠加与替换");
  console.log("APNG 六帧局部更新、透明替换、还原背景、半透明混合和指定帧 ZIP 通过");

  await page.goto(studioUrl() + "?tool=gifsplit");
  const gif = { name: "demo.GIF", mimeType: "application/octet-stream", buffer: Buffer.from(gifBytes) };
  await input.setInputFiles(gif);
  await button("读出帧数").click();
  await order.fill("2-1");
  await page.evaluate(() => {
    const encode = OffscreenCanvas.prototype.convertToBlob;
    OffscreenCanvas.prototype.convertToBlob = function(opts) {
      const encoded = encode.call(this, opts);
      if (opts.type !== "image/png") return encoded;
      OffscreenCanvas.prototype.convertToBlob = encode;
      return new Promise(resolve => { window.releaseSplit = () => resolve(encoded); });
    };
  });
  await add.click();
  await page.waitForFunction(() => window.releaseSplit);
  await button("取消拆帧").click();
  const split = zipEntries(Buffer.from(await download(zip)));
  await page.evaluate(() => window.releaseSplit());
  assert.deepEqual(split.map(f => f.name), ["demo-01.png", "demo-02.png"]);
  assert.deepEqual(await decode(split[0].data), [1, 1, ...red]);
  assert.deepEqual(await decode(split[1].data), [1, 1, ...clear]);
  assert.equal(await docs.count(), 1);
  await side.getByLabel("最多", { exact: true }).fill("1");
  await add.click();
  await docs.nth(1).waitFor();
  assert.equal(await docs.count(), 2);
  assert.equal(await page.locator(".doc-name").last().textContent(), "demo-01.png");
  assert.ok(await zip.isDisabled(), "切到拆出的静图时清空旧选项");
  console.log("GIF 通用 MIME、取消加图后立即下载、逆序、单帧提取及旧结果隔离通过");
}

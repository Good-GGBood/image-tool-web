import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { SIGNATURE, makeChunk, u32 } from "../src/core/png-chunks.js";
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

export async function checkSplitAnimations(page) {
  const side = page.locator(".side");
  const input = page.locator(".workspace > input[type=file]");
  const button = name => side.getByRole("button", { name, exact: true });
  await page.goto(studioUrl() + "?tool=apngsplit");
  await input.setInputFiles({ name: "patches.apng", mimeType: "image/apng", buffer: partialApng() });
  await button("读出帧数").click();
  await button("拆成帧并加进列表").click();
  await page.locator(".doc-open").nth(6).waitFor();
  const samples = await page.locator(".doc-thumb").evaluateAll(list => list.slice(1).map(canvas => {
    const ctx = canvas.getContext("2d");
    return [22, 66].map(x => [...ctx.getImageData(x, 44, 1, 1).data]);
  }));
  const purple = [128, 0, 127, 255];
  const expected = [[blue, blue], [red, blue], [clear, green], [red, blue], [red, purple], [clear, purple]];
  assert.deepEqual(samples, expected, "APNG 拆帧的清空、恢复、叠加与替换");
  console.log("APNG 六帧局部更新、透明替换、还原背景和半透明混合通过");
}

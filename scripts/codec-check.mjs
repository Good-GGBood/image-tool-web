// node scripts/codec-check.mjs [port]。合成极小 PNG，验证浏览器真实下载和解码。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { inspectPng } from "../src/core/pnginfo.js";
import { inspectApng } from "../src/core/apng.js";
import { framePngs } from "../src/core/apngsplit.js";
import { launchBrowser, studioUrl } from "./browser.mjs";

const browser = await launchBrowser();
const page = await browser.newPage({ serviceWorkers: "block" });
const errors = [];
page.on("pageerror", error => errors.push(error.message));
page.setDefaultTimeout(10000);
const side = page.locator(".side");
const input = page.locator(".workspace > input[type=file]");
const docs = page.locator(".doc-open");
async function image(name, w, h, color) {
  const source = await page.evaluate(([w, h, color]) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d");
    g.fillStyle = color;
    g.fillRect(0, 0, w, h);
    return c.toDataURL().split(",")[1];
  }, [w, h, color]);
  return { name, mimeType: "image/png", buffer: Buffer.from(source, "base64") };
}
async function download(button) {
  const pending = page.waitForEvent("download");
  await button.click();
  const file = await pending;
  const bytes = new Uint8Array(await readFile(await file.path()));
  await file.delete();
  return bytes;
}
async function decode(bytes) {
  return page.evaluate(async bytes => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
    const c = new OffscreenCanvas(bitmap.width, bitmap.height);
    const g = c.getContext("2d");
    g.drawImage(bitmap, 0, 0);
    bitmap.close();
    return [c.width, c.height, ...g.getImageData(0, 0, 1, 1).data];
  }, Array.from(bytes));
}

try {
  await page.goto(studioUrl() + "?tool=apng");
  const red = await image("red.png", 1, 1, "#ff0000");
  const blue = await image("blue.png", 1, 1, "#0000ff80");
  const output = side.getByRole("button", { name: "编成 APNG 并下载" });
  await input.setInputFiles(red);
  await docs.first().waitFor();
  assert.ok(await output.isDisabled());
  await input.setInputFiles(blue);
  await docs.nth(1).waitFor();
  await side.getByLabel("播放次数").fill("3");
  await side.getByLabel("每帧时长（毫秒）").fill("137");
  const animation = await download(output);
  const info = inspectApng(animation);
  assert.equal(info.plays, 3);
  assert.deepEqual(info.delays, [137, 137]);
  assert.deepEqual(inspectPng(animation).badCrc, []);
  const { frames } = framePngs(animation);
  assert.deepEqual(await decode(frames[0].png), [1, 1, 255, 0, 0, 255]);
  assert.deepEqual(await decode(frames[1].png), [1, 1, 0, 0, 255, 128]);
  console.log("APNG 两帧像素、透明度、总播放次数和每帧时长均通过");

  await page.goto(studioUrl() + "?tool=png");
  await input.setInputFiles(blue);
  await side.locator("button.png-row").nth(3).waitFor();
  const png = await download(side.getByRole("button", { name: /按「无损」下载/ }));
  assert.equal(inspectPng(png).truncated, false);
  assert.deepEqual(await decode(png), [1, 1, 0, 0, 255, 128]);
  assert.deepEqual(errors, []);
  console.log("1×1 半透明 PNG 实际下载和浏览器解码通过");
} finally {
  await browser.close();
}

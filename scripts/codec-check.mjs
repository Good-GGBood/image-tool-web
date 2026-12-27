// node scripts/codec-check.mjs [port]。合成极小 PNG，验证浏览器真实下载和解码。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { inspectPng } from "../src/core/pnginfo.js";
import { inspectApng } from "../src/core/apng.js";
import { framePngs } from "../src/core/apngsplit.js";
import { readGifFrames } from "../src/core/gifdecode.js";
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
  await page.addInitScript(() => {
    const stats = window.codecWorkers = { started: 0, completed: 0, stopped: 0 };
    window.Worker = class extends Worker {
      constructor(...args) {
        super(...args);
        stats.started++;
        this.addEventListener("message", e => { if (e.data.result) stats.completed++; });
      }
      postMessage(...args) { if (!window.holdEncoding) super.postMessage(...args); }
      terminate() { stats.stopped++; super.terminate(); }
    };
  });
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
  assert.deepEqual(await page.evaluate(() => window.codecWorkers), { started: 1, completed: 1, stopped: 1 });
  console.log("APNG 两帧像素、透明度、总播放次数和每帧时长均通过");

  await page.goto(studioUrl() + "?tool=anim");
  const gifButton = side.getByRole("button", { name: "编成动图并下载" });
  await input.setInputFiles(red);
  await docs.first().waitFor();
  assert.ok(await gifButton.isDisabled());
  const clear = await image("transparent.png", 1, 1, "transparent");
  await input.setInputFiles(clear);
  await docs.nth(1).waitFor();
  const delay = side.getByLabel("每帧时长（毫秒）");
  await delay.fill("137");
  await gifButton.click();
  assert.ok(await delay.evaluate(el => el.validity.stepMismatch && el === document.activeElement));
  await delay.fill("140");
  await side.getByLabel("播放次数").fill("4");
  let downloads = 0;
  page.on("download", () => downloads++);
  await page.evaluate(() => { window.holdEncoding = true; });
  await gifButton.click();
  await page.waitForFunction(() => window.codecWorkers.started === 1);
  await docs.first().focus();
  await page.keyboard.press("Alt+End");
  await side.getByText("已取消，未下载文件。").waitFor();
  assert.equal(downloads, 0);
  assert.deepEqual(await page.evaluate(() => window.codecWorkers), { started: 1, completed: 0, stopped: 1 });
  await page.evaluate(() => { window.holdEncoding = false; });
  const gif = await readGifFrames(await download(gifButton));
  assert.equal(gif.loop, 3);
  assert.deepEqual(gif.frames.map(f => f.delay), [14, 14]);
  assert.deepEqual(Array.from(gif.frames[0].data), [0, 0, 0, 0]);
  assert.deepEqual(Array.from(gif.frames[1].data), [255, 0, 0, 255]);
  assert.deepEqual(await page.evaluate(() => window.codecWorkers), { started: 2, completed: 1, stopped: 2 });
  await page.evaluate(() => { window.Worker = undefined; });
  const fallback = await readGifFrames(await download(gifButton));
  assert.deepEqual(fallback, gif);
  assert.equal(downloads, 2);
  console.log("GIF 单帧禁用、时长校验、重排取消、帧顺序、透明度、循环和无 Worker 回退通过");

  await page.goto(studioUrl() + "?tool=png");
  await input.setInputFiles(blue);
  await side.locator("button.png-row").nth(3).waitFor();
  const png = await download(side.getByRole("button", { name: /按「无损」下载/ }));
  assert.equal(inspectPng(png).truncated, false);
  assert.deepEqual(await decode(png), [1, 1, 0, 0, 255, 128]);
  await side.getByText("再用 oxipng 压一次").click();
  await page.waitForFunction(() => window.codecWorkers.completed === 2);
  const squeezed = await download(side.getByRole("button", { name: /按「无损」下载/ }));
  assert.ok(squeezed.length <= png.length);
  assert.deepEqual(await decode(squeezed), [1, 1, 0, 0, 255, 128]);
  assert.deepEqual(await page.evaluate(() => window.codecWorkers), { started: 2, completed: 2, stopped: 2 });
  console.log("PNG 和 oxipng 后台计算、释放、体积与浏览器解码通过");

  await page.goto(studioUrl() + "?tool=jpeg");
  const green = await image("green.png", 96, 48, "#00ff00");
  await input.setInputFiles([red, green]);
  await docs.nth(1).waitFor();
  await docs.nth(1).click();
  await side.getByText("96 × 48").waitFor();
  const jpegButton = side.getByRole("button", { name: /按质量 75 下载/ });
  const jpeg = await download(jpegButton);
  const [w, h, r, g, b] = await decode(jpeg);
  assert.deepEqual([w, h], [96, 48]);
  assert.ok(g > 245 && r < 10 && b < 10);
  const stats = await page.evaluate(() => window.codecWorkers);
  assert.ok(stats.completed > 0);
  assert.equal(stats.started, stats.stopped);
  await side.getByText("重新算一遍").evaluate(button => { button.click(); button.click(); });
  assert.ok(await side.getByText("按这一档下载").isDisabled());
  await page.evaluate(() => { window.Worker = undefined; });
  await side.getByRole("button", { name: "重新算一遍" }).click();
  await jpegButton.waitFor();
  assert.deepEqual(await page.evaluate(() => window.codecWorkers), stats);
  assert.deepEqual(errors, []);
  console.log("JPEG 切图、输出像素、取消与无 Worker 回退通过");
} finally {
  await browser.close();
}

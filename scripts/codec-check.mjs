// node scripts/codec-check.mjs [port]。合成极小 PNG，验证浏览器真实下载和解码。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { inspectPng } from "../src/core/pnginfo.js";
import { inspectApng } from "../src/core/apng.js";
import { framePngs } from "../src/core/apngsplit.js";
import { readGifFrames } from "../src/core/gifdecode.js";
import { checkSplitAnimations } from "./split-animation-check.mjs";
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
async function decode(bytes, x = 0, y = 0) {
  return page.evaluate(async ([bytes, x, y]) => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
    const c = new OffscreenCanvas(bitmap.width, bitmap.height);
    const g = c.getContext("2d");
    g.drawImage(bitmap, 0, 0);
    bitmap.close();
    return [c.width, c.height, ...g.getImageData(x, y, 1, 1).data];
  }, [Array.from(bytes), x, y]);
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
      postMessage(...args) {
        if (args[0]?.frames) window.frameBuffers = [args[0].frames.length, args[1].length];
        if (!window.holdEncoding) super.postMessage(...args);
      }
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
  const gifBytes = await download(gifButton);
  const gif = await readGifFrames(gifBytes);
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

  await page.goto(studioUrl() + "?tool=redact");
  const act = name => side.getByRole("button", { name, exact: true }).click();
  const tool = async key => {
    await page.keyboard.press("Control+k");
    await page.locator(".fz-input").fill(key);
    await page.locator('.fz-row[data-cmd="' + key + '"]').click();
  };
  await input.setInputFiles([
    await image("first.png", 48, 32, "red"), await image("second.png", 16, 16, "#00ff00"),
    await image("third.png", 16, 16, "blue"),
  ]);
  await docs.nth(2).waitFor();
  await act("纯黑遮挡");
  const box = await page.locator(".redact-layer").boundingBox();
  await page.mouse.move(box.x + 10, box.y + 7);
  await page.mouse.down();
  await page.mouse.move(box.x + 38, box.y + 25);
  await page.mouse.up();
  await tool("crop");
  await act("顺时针 90°");
  await tool("apng");
  await act("往返");
  const position = side.getByLabel("当前帧", { exact: true });
  assert.equal(await position.getAttribute("max"), "4");
  const center = () => page.locator("#stage canvas").first().evaluate(c => [
    c.width, c.height, ...c.getContext("2d").getImageData(c.width / 2, c.height / 2, 1, 1).data,
  ]);
  const first = [32, 48, 0, 0, 0, 255], second = [32, 48, 0, 255, 0, 255], third = [32, 48, 0, 0, 255, 255];
  assert.deepEqual(await center(), first);
  await act("上一帧");
  assert.equal(await position.inputValue(), "4");
  assert.deepEqual(await center(), second);
  await act("下一帧");
  await side.getByLabel("播放次数").fill("1");
  await delay.fill("50");
  await act("播放预览");
  await side.getByRole("button", { name: "播放预览", exact: true }).waitFor();
  assert.equal(await position.inputValue(), "4");
  assert.deepEqual(await page.locator(".doc-name").allTextContents(), ["first.png", "second.png", "third.png"]);
  const bounce = await download(output);
  assert.deepEqual(await page.evaluate(() => window.frameBuffers), [4, 3]);
  assert.equal(await page.evaluate(() => window.codecWorkers.completed), 1);
  const decoded = framePngs(bounce).frames;
  assert.deepEqual(inspectApng(bounce).delays, [50, 50, 50, 50]);
  assert.deepEqual(await Promise.all(decoded.map(f => decode(f.png, 16, 24))), [first, second, third, second]);
  assert.deepEqual(await decode(decoded[1].png, 16, 2), [32, 48, 0, 0, 0, 0]);
  await act("列表原图");
  assert.ok(await page.locator(".mask-note").isVisible());
  assert.deepEqual(await center(), [48, 32, 255, 0, 0, 255]);
  await tool("anim");
  await act("倒序");
  assert.deepEqual(await center(), third);
  await docs.nth(1).click();
  assert.equal(await position.inputValue(), "2");
  const reversed = await readGifFrames(await download(gifButton));
  const start = 4 * (24 * 32 + 16);
  assert.deepEqual(reversed.frames.map(f => [...f.data.slice(start, start + 4)]),
    [third.slice(2), second.slice(2), first.slice(2)]);
  assert.deepEqual([...reversed.frames[0].data.slice(0, 4)], [0, 0, 0, 0]);
  console.log("GIF 逆序和 APNG 往返的实际帧、时长、遮挡、旋转、透明补边以及预览控件通过");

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
  await checkSplitAnimations(page, { gifBytes, download, decode });
  assert.deepEqual(errors, []);
  console.log("JPEG 切图、输出像素、取消与无 Worker 回退通过");
} finally {
  await browser.close();
}

// 人为延迟部分文件的浏览器解码，复现先选的图片后返回、导入期间取消或切图。
import assert from "node:assert/strict";
import { launchBrowser, studioUrl } from "./browser.mjs";

const browser = await launchBrowser();
const page = await browser.newPage({ serviceWorkers: "block" });
const errors = [];
page.on("pageerror", error => errors.push(error.message));
page.setDefaultTimeout(7000);
const input = page.locator(".workspace > input[type=file]");
const docs = page.locator(".doc-open");
const names = () => page.locator(".doc-name").allTextContents();
const pending = () => page.waitForFunction(() => typeof window.releaseDecode === "function");
const release = () => page.evaluate(() => { window.releaseDecode(); window.releaseDecode = null; });
async function tool(cmd) {
  await page.keyboard.press("Control+k");
  await page.locator(".fz-input").fill(cmd);
  await page.locator('.fz-row[data-cmd="' + cmd + '"]').click();
}

try {
  await page.addInitScript(() => {
    const decode = window.createImageBitmap.bind(window);
    const owned = new WeakMap();
    window.released = [];
    window.createImageBitmap = async (input, ...args) => {
      if (input.name?.startsWith("slow")) await new Promise(resolve => { window.releaseDecode = resolve; });
      const bitmap = await decode(input, ...args);
      if (input.name) owned.set(bitmap, input.name);
      return bitmap;
    };
    const close = ImageBitmap.prototype.close;
    ImageBitmap.prototype.close = function () {
      if (owned.has(this)) window.released.push(owned.get(this));
      return close.call(this);
    };
  });
  await page.goto(studioUrl());
  const buffer = Buffer.from(await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 24;
    c.height = 12;
    c.getContext("2d").fillRect(0, 0, 24, 12);
    return c.toDataURL().split(",")[1];
  }), "base64");
  const file = name => ({ name, buffer, mimeType: "image/png" });
  await input.setInputFiles([file("one.png"), file("slow-two.png"), file("three.png")]);
  await pending();
  await page.getByText("取消导入").click();
  await release();
  await page.waitForFunction(() => window.released.includes("slow-two.png"));
  assert.deepEqual(await page.evaluate(() => window.released), ["one.png", "slow-two.png"]);
  assert.equal(await docs.count(), 0);
  await input.setInputFiles(file("slow-A.png"));
  await pending();
  await input.setInputFiles({ ...file("B.PNG"), mimeType: "application/octet-stream" });
  await release();
  await docs.nth(1).waitFor();
  assert.deepEqual(await names(), ["slow-A.png", "B.PNG"]);
  assert.equal(await docs.nth(1).getAttribute("aria-pressed"), "true");
  await tool("stamp");
  await page.locator(".side input[type=file]").setInputFiles(file("slow-logo.png"));
  await pending();
  await docs.first().click();
  await release();
  await page.waitForFunction(() => window.released.includes("slow-logo.png"));
  await page.locator(".side .hint").filter({ hasText: "还没选 logo" }).waitFor();
  await tool("focusstack");
  await page.locator(".side input[type=file]").setInputFiles(file("slow-focus.png"));
  await pending();
  await tool("crop");
  await release();
  await page.waitForFunction(() => window.released.includes("slow-focus.png"));
  await input.setInputFiles(file("slow-clear.png"));
  await pending();
  page.once("dialog", dialog => dialog.accept());
  await page.locator(".clear-list").click();
  await release();
  await page.waitForFunction(() => window.released.includes("slow-clear.png"));
  assert.equal(await docs.count(), 0);
  assert.deepEqual(errors, []);
  console.log("导入排序、取消、清空、通用 MIME 和跨面板位图释放通过");
} finally {
  await browser.close();
}

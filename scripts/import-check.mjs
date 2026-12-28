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
  // 卡住的原生解码不能阻塞取消后新选的文件，也不能事后替换当前图。
  await input.setInputFiles(file("slow-stale.png"));
  await pending();
  await page.getByText("取消导入").click();
  await input.setInputFiles(file("retry.png"));
  await docs.first().waitFor();
  assert.deepEqual(await names(), ["retry.png"]);
  await release();
  await page.waitForFunction(() => window.released.includes("slow-stale.png"));
  assert.deepEqual(await names(), ["retry.png"]);
  await page.locator(".doc-del").first().click();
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

  await input.setInputFiles(["图10.png", "图2.png", "图1.png"].map(file));
  await docs.nth(2).waitFor();
  // 大批图片切换和预排不应重建整条缩略图。用节点身份检查，而不是不稳定的耗时阈值。
  await docs.evaluateAll(items => { window.originalRows = items; });
  await docs.first().focus();
  await page.keyboard.press("ArrowRight");
  assert.ok(await docs.evaluateAll(items => items.every((item, i) => item === window.originalRows[i])));
  assert.ok(await docs.nth(1).evaluate(item => document.activeElement === item));
  assert.equal(await docs.nth(1).getAttribute("aria-pressed"), "true");
  await page.keyboard.press("Alt+Home");
  assert.deepEqual(await names(), ["图2.png", "图10.png", "图1.png"]);
  assert.equal(await docs.first().getAttribute("aria-pressed"), "true");
  await docs.first().dragTo(docs.nth(1));
  assert.deepEqual(await names(), ["图10.png", "图2.png", "图1.png"]);
  assert.equal(await docs.nth(1).getAttribute("aria-pressed"), "true");
  const order = page.locator(".order-dialog");
  await page.setViewportSize({ width: 320, height: 720 });
  await page.locator(".sort-list").click();
  await order.getByLabel("排序方式").selectOption("name");
  assert.deepEqual(await order.locator(".order-file b").allTextContents(), ["图1.png", "图2.png", "图10.png"]);
  assert.equal(await order.evaluate(el => el.scrollWidth <= el.clientWidth), true);
  await page.keyboard.press("Escape");
  assert.deepEqual(await names(), ["图10.png", "图2.png", "图1.png"]);
  await page.locator(".sort-list").click();
  await order.getByText("反转顺序").click();
  await order.getByRole("button", { name: "上移 图2.png" }).click();
  await order.getByText("应用顺序").click();
  assert.deepEqual(await names(), ["图2.png", "图1.png", "图10.png"]);
  assert.equal(await docs.first().getAttribute("aria-pressed"), "true");
  await page.locator(".sort-list").click();
  await order.getByLabel("排序方式").selectOption("original");
  await order.getByText("应用顺序").click();
  assert.deepEqual(await names(), ["图10.png", "图2.png", "图1.png"]);
  assert.ok(await docs.evaluateAll(items => items.every((item, i) => item === window.originalRows[i])));
  await page.locator(".doc-del").nth(1).click();
  assert.deepEqual(await names(), ["图10.png", "图1.png"]);
  await docs.nth(1).click();
  assert.equal(await docs.nth(1).getAttribute("aria-pressed"), "true");
  await page.locator(".doc-del").first().click();
  assert.deepEqual(await names(), ["图1.png"]);
  assert.equal(await docs.first().getAttribute("draggable"), "false");
  console.log("缩略图切换、键盘移动、拖动、窄屏排序、取消和恢复导入顺序通过");
  assert.deepEqual(errors, []);
  console.log("导入排序、取消、清空、通用 MIME 和跨面板位图释放通过");
} finally {
  await browser.close();
}

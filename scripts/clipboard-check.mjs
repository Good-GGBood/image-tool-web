// 测试前替换 navigator.clipboard。只用合成图和页面内对象，不操作系统剪贴板。
import assert from "node:assert/strict";
import { launchBrowser, studioUrl } from "./browser.mjs";

const browser = await launchBrowser();
const page = await browser.newPage({ serviceWorkers: "block" });
page.setDefaultTimeout(6500);
const errors = [];
page.on("pageerror", e => errors.push(e.message));
page.on("download", () => errors.push("复制不应该启动下载"));
const copy = page.getByRole("button", { name: "复制单图成品为 PNG" });
const docs = page.locator(".doc-open");

async function inspectClipboard(index) {
  return page.evaluate(async i => {
    const png = window.copied[i];
    const image = await createImageBitmap(png);
    try {
      const { width, height } = image;
      const ctx = new OffscreenCanvas(width, height).getContext("2d");
      ctx.drawImage(image, 0, 0);
      const sample = (x, y) => [...ctx.getImageData(x, y, 1, 1).data];
      return [png.type, width, height, sample(1, 1), sample(width / 2, height / 2), sample(50, 50)];
    } finally {
      image.close();
    }
  }, index);
}

try {
  await page.addInitScript(() => {
    window.copied = [];
    window.mockClipboard = {
      async write(items) {
        if (window.denyWrite) throw new DOMException("denied", "NotAllowedError");
        if (items.length !== 1) throw Error("一次只应写入一张图片");
        const blob = await items[0].getType("image/png");
        window.copied.push(blob);
      },
    };
    Object.defineProperty(navigator, "clipboard", { value: window.mockClipboard });
    const encode = OffscreenCanvas.prototype.convertToBlob;
    OffscreenCanvas.prototype.convertToBlob = function (options) {
      const pending = encode.call(this, options);
      if (this.width === 1800 && window.holdCopy) {
        return new Promise(resolve => { window.releaseCopy = () => resolve(pending); });
      }
      return pending;
    };
  });
  await page.goto(studioUrl() + "?tool=redact");
  assert.ok(await page.evaluate(() => !!window.mockClipboard && navigator.clipboard === window.mockClipboard));
  assert.ok(await copy.isHidden());
  const files = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 1800;
    c.height = 450;
    const g = c.getContext("2d");
    return ["red", "blue"].map(color => {
      g.fillStyle = color;
      g.fillRect(0, 0, c.width, c.height);
      g.clearRect(0, 0, 12, 12);
      return c.toDataURL().split(",")[1];
    });
  });
  const input = page.locator(".workspace > input[type=file]");
  await input.setInputFiles(files.map((data, i) => ({
    name: i + ".png", mimeType: "image/png", buffer: Buffer.from(data, "base64"),
  })));
  await docs.nth(1).waitFor();
  await page.getByRole("button", { name: "纯黑遮挡", exact: true }).click();
  const r = await page.locator(".redact-layer").boundingBox();
  await page.mouse.move(r.x + .3 * r.width, r.y + .3 * r.height);
  await page.mouse.down();
  await page.mouse.move(r.x + .7 * r.width, r.y + .7 * r.height);
  await page.mouse.up();
  await page.locator(".compare-btn").click();
  await copy.click();
  await page.waitForFunction(() => window.copied.length === 1);
  assert.deepEqual(await inspectClipboard(0), [
    "image/png", 1800, 450, [0, 0, 0, 0], [0, 0, 0, 255], [255, 0, 0, 255],
  ]);
  await page.evaluate(() => { window.denyWrite = true; });
  await copy.click();
  await page.getByText(/浏览器未允许复制图片/).waitFor();
  await page.evaluate(() => { window.denyWrite = false; window.holdCopy = true; });
  await copy.click();
  await page.waitForFunction(() => !!window.releaseCopy);
  assert.ok(await copy.isDisabled());
  await page.getByRole("button", { name: "取消复制" }).click();
  await docs.nth(1).click();
  await page.evaluate(() => { window.holdCopy = false; });
  await copy.click();
  await page.waitForFunction(() => window.copied.length === 2);
  await page.evaluate(() => window.releaseCopy());
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  assert.equal(await page.evaluate(() => window.copied.length), 2);
  assert.deepEqual(await inspectClipboard(1), [
    "image/png", 1800, 450, [0, 0, 0, 0], [0, 0, 255, 255], [0, 0, 255, 255],
  ]);
  await page.keyboard.press("Control+k");
  await page.locator(".fz-input").fill("stitch");
  await page.locator('.fz-row[data-cmd="stitch"]').click();
  await page.getByRole("button", { name: "拼接并下载" }).waitFor();
  assert.ok(await copy.isHidden());
  await page.keyboard.press("Control+k");
  await page.locator(".fz-input").fill("crop");
  await page.locator('.fz-row[data-cmd="crop"]').click();
  await copy.waitFor();
  for (const width of [1280, 1024, 768, 375, 320]) {
    await page.setViewportSize({ width, height: 800 });
    const fits = await page.locator(".status-line").evaluate(n => n.scrollWidth <= n.clientWidth + 1);
    assert.ok(fits, "状态栏溢出 " + width);
  }
  for (const [width, height] of [[1280, 800], [1024, 768], [390, 844], [320, 568], [680, 375], [570, 320]]) {
    await page.setViewportSize({ width, height });
    const panel = page.locator(".side");
    const initial = await panel.boundingBox();
    const toggle = panel.getByRole("button", { name: "展开设置区" });
    await toggle.focus();
    await page.keyboard.press("Enter");
    await panel.getByRole("button", { name: "恢复设置区大小" }).waitFor();
    const expanded = await panel.boundingBox();
    assert.ok(expanded.width > initial.width || expanded.height > initial.height, "面板没有展开 " + width);
    for (const key of [".side", ".status-line", ".left"]) {
      assert.ok(await page.locator(key).evaluate(n => n.scrollWidth <= n.clientWidth + 1), key + " 溢出 " + width);
    }
    await page.keyboard.press("Space");
    await toggle.waitFor();
  }
  assert.deepEqual(errors, []);
  console.log("模拟剪贴板的全尺寸 PNG、透明度、遮挡、拒绝写入、取消重试及窄屏状态栏检查通过");
} finally {
  await browser.close();
}

// node scripts/export-check.mjs [port]。只用内存中的合成图和临时下载。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { launchBrowser, studioUrl } from "./browser.mjs";

const browser = await launchBrowser();
const page = await browser.newPage({ serviceWorkers: "block" });
const errors = [];
page.on("pageerror", e => errors.push(e.message));
page.setDefaultTimeout(6000);
const side = page.locator(".side");
const input = page.locator(".workspace > input[type=file]");
const downloadButton = side.locator(".btn-primary");
const act = text => side.getByText(text, { exact: true }).click();
const target = side.locator("input[type=text]").first();
async function download() {
  const pending = page.waitForEvent("download");
  await downloadButton.click();
  const file = await pending;
  const data = await readFile(await file.path());
  await file.delete();
  return data;
}

try {
  await page.goto(studioUrl() + "?tool=compress");
  const buffer = Buffer.from(await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 96;
    c.height = 60;
    const g = c.getContext("2d");
    const pixels = g.createImageData(96, 60);
    for (let i = 0; i < pixels.data.length; i++) pixels.data[i] = i % 4 === 3 ? 255 : i * 37 % 251;
    g.putImageData(pixels, 0, 0);
    return c.toDataURL().split(",")[1];
  }), "base64");
  const file = name => ({ name, mimeType: "image/png", buffer });
  await input.setInputFiles(file("test.png"));
  await page.locator(".doc-open").waitFor();
  await target.fill("1.2.3MB");
  await downloadButton.click();
  assert.equal(await target.getAttribute("aria-invalid"), "true");
  assert.ok(await target.evaluate(el => document.activeElement === el));
  for (const [format, signature] of [["JPG", "ffd8ff"], ["PNG", "89504e47"], ["GIF", "47494638"]]) {
    await act(format);
    await target.fill("1 B");
    await side.getByText("未达标", { exact: true }).waitFor();
    const data = await download();
    assert.ok(data.length > 1);
    assert.ok(data.toString("hex", 0, 4).startsWith(signature));
    await target.fill("1 MiB");
    await side.getByText("已达标", { exact: true }).waitFor();
    assert.ok((await download()).length <= 1024 ** 2);
    console.log(format, "实际下载体积和达标状态一致");
  }
  await act("WebP");
  await act("100 KB");
  assert.equal(await target.inputValue(), "100 KB");
  assert.ok(await side.locator('input[type="range"]').first().isDisabled());
  await target.fill("");
  assert.ok(await side.locator('input[type="range"]').first().isEnabled());
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}

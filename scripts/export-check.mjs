// node scripts/export-check.mjs [port]。只用内存中的合成图和临时下载。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { zipEntries } from "./zip-entries.mjs";
import { launchBrowser, studioUrl } from "./browser.mjs";
import { checkWorkflows } from "./check-workflows.mjs";
import { checkImageDiff } from "./check-image-diff.mjs";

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
function pngEntries(zip) {
  return zipEntries(zip).map(({ name, data }) => {
    assert.equal(data.toString("hex", 0, 4), "89504e47");
    return [name, data.readUInt32BE(16), data.readUInt32BE(20)];
  });
}
async function pngPixel(zip, index, center = false) {
  const { data } = zipEntries(zip)[index];
  return page.evaluate(async ({ bytes, center }) => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
    const { width, height } = bitmap;
    const ctx = new OffscreenCanvas(width, height).getContext("2d");
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    return [...ctx.getImageData(center ? width >> 1 : 0, center ? height >> 1 : 0, 1, 1).data];
  }, { bytes: Array.from(data), center });
}

async function download(expectedName) {
  const pending = page.waitForEvent("download");
  await downloadButton.click();
  const file = await pending;
  if (expectedName) assert.equal(file.suggestedFilename(), expectedName);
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
  const countEncodings = () => page.evaluate(() => window.encoded);
  await page.evaluate(() => {
    const encode = OffscreenCanvas.prototype.convertToBlob;
    window.encoded = 0;
    OffscreenCanvas.prototype.convertToBlob = function (opts) {
      if (this.width === 96 && this.height === 60) window.encoded++;
      return encode.call(this, opts);
    };
  });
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
    const before = await countEncodings();
    const data = await download();
    assert.equal(await countEncodings(), before, format + " 估算后下载不应再编码");
    assert.ok(data.length > 1);
    assert.ok(data.toString("hex", 0, 4).startsWith(signature));
    await target.fill("1 MiB");
    await side.getByText("已达标", { exact: true }).waitFor();
    const relaxed = await countEncodings();
    if (format !== "GIF") assert.ok(relaxed > before, "改变上限后必须重新估算");
    assert.ok((await download()).length <= 1024 ** 2);
    assert.equal(await countEncodings(), relaxed);
    console.log(format, "实际下载体积和达标状态一致");
  }
  await act("WebP");
  await act("100 KB");
  assert.equal(await target.inputValue(), "100 KB");
  assert.ok(await side.locator('input[type="range"]').first().isDisabled());
  await target.fill("");
  assert.ok(await side.locator('input[type="range"]').first().isEnabled());
  await tool("convert");
  await side.getByText("体积变化", { exact: true }).waitFor();
  const converted = await countEncodings();
  await side.locator('input[type="text"]').fill("sample");
  const webp = await download();
  assert.equal(webp.toString("ascii", 8, 12), "WEBP");
  assert.equal(await countEncodings(), converted, "只改文件名仍可复用");
  await act("PNG");
  const png = await download();
  assert.equal(png.toString("hex", 0, 4), "89504e47");
  assert.equal(await countEncodings(), converted + 1, "点下载时直接使用这次新设置");
  console.log("估算后下载、修改目标、只改文件名与立即切格式的编码次数通过");

  // 故意延迟原生编码的返回，控制切图、取消和连点的先后顺序。
  await page.goto(studioUrl());
  await input.setInputFiles(["first.png", "second.png"].map(file));
  await page.locator(".doc-open").nth(1).waitFor();
  const cancel = page.locator(".cancel-export");
  await page.evaluate(() => {
    const convert = OffscreenCanvas.prototype.convertToBlob;
    window.pending = [];
    window.sent = [];
    document.addEventListener("click", e => {
      if (e.target.matches("a[download]")) window.sent.push(e.target.download);
    });
    OffscreenCanvas.prototype.convertToBlob = function (opts) {
      const result = convert.call(this, opts);
      if (this.width !== 96 || this.height !== 60 || opts?.type !== "image/png") return result;
      return new Promise(resolve => window.pending.push(() => resolve(result)));
    };
  });
  async function holdExport() {
    await downloadButton.evaluate(button => { button.click(); button.click(); });
    await page.waitForFunction(() => window.pending.length > 0);
    assert.equal(await page.evaluate(() => window.pending.length), 1);
    assert.ok(await cancel.isVisible());
  }
  async function releaseExport() {
    await page.evaluate(() => window.pending.shift()());
    await cancel.waitFor({ state: "hidden" });
    assert.ok(!await page.locator(".stage-status .statusbar").evaluate(bar => bar.classList.contains("is-on")));
  }
  await holdExport();
  await cancel.click();
  // 上一次尚未返回时允许重试。迟到结果不得下载，也不得关闭新任务的取消入口。
  await cancel.waitFor({ state: "hidden" });
  await downloadButton.click();
  await page.waitForFunction(() => window.pending.length === 2);
  await page.evaluate(() => window.pending.shift()());
  assert.ok(await cancel.isVisible());
  assert.deepEqual(await page.evaluate(() => window.sent), []);
  await cancel.click();
  await releaseExport();
  await holdExport();
  await page.locator(".doc-open").nth(1).click();
  await releaseExport();
  assert.deepEqual(await page.evaluate(() => window.sent), []);
  await holdExport();
  const finished = page.waitForEvent("download");
  await releaseExport();
  const single = await finished;
  assert.equal(single.suggestedFilename(), "second-edited.png");
  await single.delete();
  assert.deepEqual(await page.evaluate(() => window.sent), ["second-edited.png"]);
  await holdExport();
  await act("图片压缩");
  await releaseExport();
  assert.deepEqual(await page.evaluate(() => window.sent), ["second-edited.png"]);
  console.log("单图连点、手动取消、切图和切工具自动取消、重试和状态条复位通过");

  await page.goto(studioUrl() + "?tool=batch");
  await input.setInputFiles(["a.png", "a-3.png"].map(file));
  await page.locator(".doc-open").nth(1).waitFor();
  await act("PNG");
  await side.getByLabel("最大边长（像素）").fill("48");
  await target.fill("1 B");
  await input.setInputFiles(["a.png", "A.PNG"].map(file));
  await page.locator(".doc-open").nth(3).waitFor();
  assert.equal(await side.getByLabel("最大边长（像素）").inputValue(), "48");
  assert.equal(await target.inputValue(), "1 B");
  let downloads = 0;
  page.on("download", () => downloads++);
  await downloadButton.evaluate(button => { button.click(); button.click(); });
  await side.getByText(/已取消，未下载/).waitFor();
  assert.equal(downloads, 0);
  // 连续取消两批 PNG。原生编码按第一次、第二次的顺序返回，期间第三批能正常打包。
  await page.evaluate(() => {
    const encode = OffscreenCanvas.prototype.convertToBlob;
    window.delayed = [];
    OffscreenCanvas.prototype.convertToBlob = function (opts) {
      const encoded = encode.call(this, opts);
      if (this.width !== 48 || this.height !== 30 || window.delayed.length >= 2) return encoded;
      return new Promise(resolve => window.delayed.push(() => resolve(encoded)));
    };
  });
  const idleTitle = await downloadButton.textContent();
  // 原生编码还没返回时改参数：旧 ZIP 不能按已失效的设置下发。
  async function changeDuringExport(change) {
    await downloadButton.click();
    await page.waitForFunction(() => window.delayed.length === 1);
    await change();
    assert.equal(await downloadButton.textContent(), idleTitle, "修改输出参数必须立即取消上一批");
    await side.getByText(/已取消，未下载/).waitFor();
    await page.evaluate(() => window.delayed.pop()());
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
    assert.equal(downloads, 0);
  }
  const edge = side.getByLabel("最大边长（像素）");
  await changeDuringExport(() => edge.fill("32"));
  await edge.fill("48");
  await changeDuringExport(() => target.fill(""));
  await changeDuringExport(() => act("WebP"));
  await changeDuringExport(() => side.getByRole("slider").press("ArrowRight"));
  await act("PNG");
  await target.fill("1 B");
  console.log("中途修改边长、目标体积、格式和质量均取消旧 ZIP");
  await downloadButton.click();
  await page.waitForFunction(() => window.delayed.length === 1);
  await downloadButton.click();
  assert.equal(await downloadButton.textContent(), idleTitle, "取消时应立即允许重试");
  await downloadButton.click();
  await page.waitForFunction(() => window.delayed.length === 2);
  await page.evaluate(() => window.delayed[0]());
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
  assert.match(await downloadButton.textContent(), /取消/);
  assert.ok(await page.locator(".stage-status .statusbar.is-on").isVisible());
  await downloadButton.click();
  const batch = pngEntries(await download());
  await page.evaluate(() => window.delayed[1]());
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
  assert.equal(downloads, 1);
  assert.equal(await page.locator(".stage-status .statusbar.is-on").count(), 0);
  assert.deepEqual(batch, ["a.png", "a-3.png", "a-2.png", "A-4.png"].map(name => [name, 48, 30]));
  await side.getByText(/4 张超过体积上限/).waitFor();
  await side.getByLabel("统一编号前缀").fill("样图");
  await side.getByLabel("最大边长（像素）").fill("256");
  await target.fill("");
  await page.locator(".doc-open").first().click();
  assert.equal(await side.getByLabel("统一编号前缀").inputValue(), "样图");
  const numbered = pngEntries(await download("样图-batch.zip"));
  assert.deepEqual(numbered, [1,2,3,4].map(i => ["样图-00" + i + ".png", 96, 60]));
  assert.equal(downloads, 2);
  const range = side.getByLabel("导出图片序号");
  await range.fill("1,5");
  await downloadButton.click();
  assert.equal(await range.getAttribute("aria-invalid"), "true");
  assert.match(await side.locator("#page-order-note").textContent(), /图片序号需在 1 到 4/);
  assert.equal(downloads, 2);
  await side.getByLabel("统一编号前缀").fill("");
  await range.fill("２－１，2");
  assert.equal(await range.getAttribute("aria-invalid"), "false");
  await side.getByText(/示例文件名 a-3\.png/).waitFor();
  await side.getByText("2 张 / 共 4 张").waitFor();
  assert.deepEqual(pngEntries(await download()), [["a-3.png", 96, 60], ["a.png", 96, 60]]);
  await range.fill("4");
  await page.locator(".doc-open").nth(2).click();
  assert.equal(await range.inputValue(), "4");
  await side.getByLabel("统一编号前缀").fill("样图");
  assert.deepEqual(pngEntries(await download()), [["样图-001.png", 96, 60]]);
  assert.equal(downloads, 4);
  await range.fill("2-1");
  const serial = side.getByLabel("起始编号");
  const digits = side.getByLabel("编号位数");
  await serial.fill("-1");
  await downloadButton.click();
  assert.equal(await serial.getAttribute("aria-invalid"), "true");
  assert.equal(downloads, 4);
  await serial.fill("9");
  await digits.selectOption("4");
  await side.getByLabel("编号后保留原文件名").check();
  await side.getByText(/样图-0009-a-3\.png\s+样图-0010-a\.png/).waitFor();
  await page.locator(".doc-open").first().click();
  assert.equal(await serial.inputValue(), "9");
  assert.deepEqual(pngEntries(await download("样图-batch.zip")), [["样图-0009-a-3.png", 96, 60], ["样图-0010-a.png", 96, 60]]);
  await serial.fill("");
  await side.getByLabel("统一编号前缀").fill("");
  assert.ok(await serial.isHidden());
  assert.deepEqual(pngEntries(await download("a-3-batch.zip")), [["a-3.png", 96, 60], ["a.png", 96, 60]]);
  // 按住输入焦点缩小窗口后，当前控件仍应位于标题与固定下载栏之间。
  await side.getByLabel("每张上限").focus();
  await page.setViewportSize({ width: 320, height: 568 });
  await page.waitForFunction(() => {
    const box = document.activeElement.getBoundingClientRect();
    return document.activeElement.getAttribute("aria-label") === "每张上限"
      && box.top >= document.querySelector(".side-heading").getBoundingClientRect().bottom
      && box.bottom <= document.querySelector(".side-save").getBoundingClientRect().top;
  });
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "不限");
  await page.setViewportSize({ width: 1280, height: 800 });
  const quick = side.getByRole("group", { name: "快捷选择范围" });
  await quick.getByText("偶数", { exact: true }).click();
  await act("500 KB");
  await act("1920");
  const summary = side.locator(".side-save .export-summary");
  assert.match(await summary.innerText(), /2 张 · PNG · 上限 500 KB · 最长 1920 px/);
  assert.deepEqual(pngEntries(await download()), [["a-3.png", 96, 60], ["A.png", 96, 60]]);
  await quick.getByText("奇数", { exact: true }).click();
  await edge.fill("48");
  assert.equal(await side.getByText("1920", { exact: true }).getAttribute("aria-pressed"), "false");
  assert.deepEqual(pngEntries(await download()), [["a.png", 48, 30], ["a-2.png", 48, 30]]);
  await quick.getByText("全部", { exact: true }).click();
  assert.equal(await range.inputValue(), "");
  await target.fill("0");
  assert.match(await summary.innerText(), /检查体积上限/);
  await act("不限");
  assert.equal(await target.inputValue(), "");
  assert.match(await summary.innerText(), /4 张 · PNG · 最长 48 px/);
  console.log("ZIP 真实下载、取消、重名、编号、体积与尺寸快捷值、奇偶选择及倒序去重通过");
  async function tool(cmd) {
    await page.keyboard.press("Control+k");
    await page.locator(".fz-input").fill(cmd);
    await page.locator('.fz-row[data-cmd="' + cmd + '"]').click();
  }
  await tool("crop");
  await act("顺时针 90°");
  await tool("applyall");
  await act("PNG");
  await side.getByLabel("统一编号前缀").fill("旋转");
  const rotated = pngEntries(await download("旋转-applied.zip"));
  assert.deepEqual(rotated, [1, 2, 3, 4].map(i => ["旋转-00" + i + ".png", 60, 96]));
  console.log("套用到全部的旋转尺寸与编号均通过");
  await page.goto(studioUrl() + "?tool=curves");
  await input.setInputFiles([file("first.png"), file("second.png")]);
  await page.locator(".doc-open").nth(1).waitFor();
  await act("反相");
  await tool("applyall");
  await side.getByText("曲线", { exact: true }).waitFor();
  await act("PNG");
  const inverted = await download();
  assert.deepEqual(pngEntries(inverted), [["first.png", 96, 60], ["second.png", 96, 60]]);
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await pngPixel(inverted, i), [255, 218, 181, 255]);
  }
  console.log("只使用两点反相曲线也能套用，两个 ZIP 条目的像素均已核对");
  // 第一张有反相曲线，第二张有纯黑遮挡和旋转。两张图的导出不能互相污染。
  await page.locator(".doc-open").nth(1).click();
  await tool("redact");
  await act("纯黑遮挡");
  const rect = await page.locator(".redact-layer").boundingBox();
  await page.mouse.move(rect.x + rect.width * .22, rect.y + rect.height * .19);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width * .78, rect.y + rect.height * .81, { steps: 3 });
  await page.mouse.up();
  await tool("crop");
  await act("顺时针 90°");
  await tool("batch");
  await act("PNG");
  const edited = side.getByText("各自编辑", { exact: true });
  assert.equal(await edited.getAttribute("aria-pressed"), "true", "有打码时默认保留各自编辑");
  const history = await page.locator(".sb-hist").textContent();
  const outputs = await download();
  assert.deepEqual(pngEntries(outputs), [["first.png", 96, 60], ["second.png", 60, 96]]);
  assert.deepEqual(await pngPixel(outputs, 0), [255, 218, 181, 255]);
  assert.deepEqual(await pngPixel(outputs, 1, true), [0, 0, 0, 255]);
  await side.getByLabel("最大边长（像素）").fill("48");
  const smaller = await download();
  assert.deepEqual(pngEntries(smaller), [["first.png", 48, 30], ["second.png", 30, 48]]);
  assert.deepEqual(await pngPixel(smaller, 1, true), [0, 0, 0, 255]);
  await range.fill("2-1");
  const reversed = await download();
  assert.deepEqual(pngEntries(reversed), [["second.png", 30, 48], ["first.png", 48, 30]]);
  assert.deepEqual(await pngPixel(reversed, 0, true), [0, 0, 0, 255]);
  await range.fill("1");
  assert.equal(await side.getByText("含打码框").count(), 0);
  await range.fill("");
  await act("列表原图");
  assert.ok(await page.locator(".mask-note").isVisible());
  await side.getByLabel("最大边长（像素）").fill("");
  const originals = await download();
  assert.deepEqual(pngEntries(originals), [["first.png", 96, 60], ["second.png", 96, 60]]);
  assert.deepEqual(await pngPixel(originals, 0), [0, 37, 74, 255]);
  assert.notDeepEqual(await pngPixel(originals, 1, true), [0, 0, 0, 255]);
  await edited.click();
  assert.ok(await page.locator(".mask-note").isHidden());
  assert.equal(await page.locator(".doc-row.is-active .doc-name").textContent(), "second.png");
  assert.equal(await page.locator(".sb-hist").textContent(), history);
  await page.locator(".doc-open").first().click();
  await act("PNG");
  const switched = await download();
  assert.deepEqual(await pngPixel(switched, 1, true), [0, 0, 0, 255]);
  console.log("批量 ZIP 分别保留两图的曲线、遮挡和旋转，切图、长边限制与原图模式均通过");
  await tool("crop");
  await act("1:1");
  await tool("applyall");
  await act("PNG");
  const keep = side.getByLabel("保留各图打码");
  assert.ok(await keep.isChecked());
  await range.fill("2-1,2");
  const protectedZip = await download();
  assert.deepEqual(pngEntries(protectedZip), [["second.png", 96, 60], ["first.png", 96, 60]]);
  // 当前第一张的反相曲线会把第二张自己的黑框变成白色。
  assert.deepEqual(await pngPixel(protectedZip, 0, true), [255, 255, 255, 255]);
  assert.notDeepEqual(await pngPixel(protectedZip, 1, true), [255, 255, 255, 255]);
  await side.getByLabel("保留各图裁剪").check();
  const cropped = pngEntries(await download());
  assert.deepEqual(cropped[0], ["second.png", 96, 60]);
  assert.equal(cropped[1][1], cropped[1][2]);
  await keep.uncheck();
  assert.ok(await page.locator(".mask-note").isVisible());
  await range.fill("1");
  assert.ok(await page.locator(".mask-note").isHidden());
  await range.fill("2");
  assert.ok(await page.locator(".mask-note").isVisible());
  const unmasked = await download();
  assert.equal(pngEntries(unmasked).length, 1);
  assert.notDeepEqual(await pngPixel(unmasked, 0, true), [255, 255, 255, 255]);
  await page.locator(".doc-open").nth(1).click();
  assert.equal(await range.inputValue(), "2");
  assert.ok(await keep.isChecked());
  await range.fill("2-1");
  const sharedRotation = await download();
  assert.deepEqual(pngEntries(sharedRotation)[0], ["second.png", 60, 96]);
  assert.deepEqual(await pngPixel(sharedRotation, 0, true), [0, 0, 0, 255]);
  assert.notDeepEqual(await pngPixel(sharedRotation, 1, true), [0, 0, 0, 255]);
  console.log("套用到全部按指定顺序导出，各图打码、裁剪、反相、旋转、原图警告和切换来源均通过");
  await checkImageDiff(page, tool);
  await checkWorkflows(page, tool, file);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}

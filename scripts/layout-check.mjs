// 仅使用合成图，读取真实下载的 PDF、拼接图和切片，不弹出打印界面。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { launchBrowser, studioUrl } from "./browser.mjs";
import { checkDensity, checkPrint } from "./print-check.mjs";
import { checkIcons } from "./icon-check.mjs";
import { zipEntries } from "./zip-entries.mjs";

const browser = await launchBrowser();
const page = await browser.newPage({ serviceWorkers: "block" });
const errors = [];
let downloads = 0;
page.on("pageerror", e => errors.push(e.message));
page.on("download", () => downloads++);
page.setDefaultTimeout(6500);
const side = page.locator(".side");
const button = name => side.getByRole("button", { name, exact: true });
const input = page.locator(".workspace > input[type=file]");
const docs = page.locator(".doc-open");
async function load(tool, files) {
  await page.goto(studioUrl() + "?tool=" + tool);
  await input.setInputFiles(files);
  await docs.nth(files.length - 1).waitFor();
}
async function file(name, w, h, color) {
  const data = await page.evaluate(([w, h, color]) => {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, w, h);
    return canvas.toDataURL().split(",")[1];
  }, [w, h, color]);
  return { name, mimeType: "image/png", buffer: Buffer.from(data, "base64") };
}
async function save(label, expectedName) {
  const pending = page.waitForEvent("download");
  await button(label).click();
  const download = await pending;
  assert.equal(download.suggestedFilename(), expectedName);
  const bytes = await readFile(await download.path());
  await download.delete();
  return bytes;
}
async function sampleImage(bytes, points) {
  return page.evaluate(async ([bytes, points]) => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
    try {
      const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
      ctx.drawImage(bitmap, 0, 0);
      return points.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data]);
    } finally {
      bitmap.close();
    }
  }, [Array.from(bytes), points]);
}
async function cancel(label) {
  const before = downloads;
  await button(label).evaluate(b => { b.click(); b.click(); });
  await side.getByText("已取消，未下载文件。").waitFor();
  assert.equal(downloads, before);
}
async function range(label, value) {
  await side.getByLabel(label, { exact: true }).evaluate((el, value) => {
    el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }, value);
}
function checkPdf(bytes, sheets, sizes) {
  const s = bytes.toString("latin1");
  assert.ok(s.startsWith("%PDF-1.4"));
  const xref = Number(s.match(/startxref\s+(\d+)/)[1]);
  assert.equal(s.slice(xref, xref + 4), "xref");
  const boxes = [...s.matchAll(/\/MediaBox \[0 0 ([\d.]+ [\d.]+)\]/g)].map(m => m[1]);
  assert.deepEqual(boxes, sheets);
  const images = [...s.matchAll(/\/Subtype \/Image \/Width (\d+) \/Height (\d+) .*?\/Length (\d+) >>\nstream\n/g)];
  assert.deepEqual(images.map(m => [Number(m[1]), Number(m[2])]), sizes);
  return images.map(m => {
    const start = m.index + m[0].length;
    const end = start + Number(m[3]);
    assert.equal(bytes.readUInt16BE(start), 0xffd8);
    assert.equal(bytes.readUInt16BE(end - 2), 0xffd9);
    assert.ok(s.startsWith("\nendstream", end));
    return bytes.subarray(start, end);
  });
}

try {
  const red = await file("red.png", 48, 24, "red");
  const blue = await file("blue.png", 24, 48, "blue");
  const portrait = "595.28 841.89";
  const landscape = "841.89 595.28";
  await load("topdf", [red, blue]);
  await button("A4").click();
  await button("逐页自动").click();
  const pdf = "合成 PDF 并下载";
  await cancel(pdf);
  // 与编码在同一轮开始，避免小图先完成而掩盖参数变化后旧 PDF 仍下载的问题。
  const beforePdf = downloads;
  const cancelled = await button(pdf).evaluate(b => {
    b.click();
    const side = b.closest(".side");
    const quality = side.querySelector('input[aria-label="JPEG 质量"]');
    quality.value = "82";
    quality.dispatchEvent(new Event("input", { bubbles: true }));
    return side.querySelector(".export-progress").textContent;
  });
  assert.match(cancelled, /已取消，未下载/, "质量变化应取消旧 PDF");
  assert.equal(downloads, beforePdf);
  checkPdf(await save(pdf, "red.pdf"), [landscape, portrait], [[48, 24], [24, 48]]);
  await docs.first().focus();
  await page.keyboard.press("Alt+End");
  checkPdf(await save(pdf, "blue.pdf"), [portrait, landscape], [[24, 48], [48, 24]]);
  await button("横向").click();
  checkPdf(await save(pdf, "blue.pdf"), [landscape, landscape], [[24, 48], [48, 24]]);
  const pdfName = side.getByLabel("PDF 文件名", { exact: true });
  await pdfName.fill("夏日/手册.PDF");
  await button("当前").click();
  checkPdf(await save(pdf, "夏日_手册.pdf"), [landscape], [[48, 24]]);
  await docs.first().click();
  checkPdf(await save(pdf, "夏日_手册.pdf"), [landscape], [[24, 48]]);
  await button("倒序").click();
  await pdfName.fill("");
  checkPdf(await save(pdf, "red.pdf"), [landscape, landscape], [[48, 24], [24, 48]]);
  assert.deepEqual(await page.locator(".doc-row").evaluateAll(rows => rows.map(r => r.dataset.position)), ["1", "2"]);
  console.log("PDF 导出中修改质量、重排、跟随当前图、文件名清理、纸张方向、JPEG 流和页序通过");

  const masked = await file("edited.png", 144, 96, "red");
  await load("redact", [masked, blue, red]);
  await button("纯黑遮挡").click();
  const box = await page.locator(".redact-layer").boundingBox();
  await page.mouse.move(box.x + 25, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 76, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.press("Control+k");
  await page.locator(".fz-input").fill("topdf");
  await page.locator('.fz-row[data-cmd="topdf"]').click();
  await button("A4").click();
  await button("逐页自动").click();
  const rangeInput = side.getByLabel("导出页码");
  assert.equal(await button("各自编辑").getAttribute("aria-pressed"), "true");
  const prior = downloads;
  await rangeInput.fill("1,4");
  await button(pdf).click();
  assert.equal(await rangeInput.getAttribute("aria-invalid"), "true");
  assert.equal(downloads, prior);
  await rangeInput.fill("２－１，2");
  await side.getByText("导出顺序 2 → 1", { exact: true }).waitFor();
  await docs.nth(1).click();
  assert.equal(await rangeInput.inputValue(), "２－１，2");
  assert.equal(await button("逐页自动").getAttribute("aria-pressed"), "true");
  const editedPages = checkPdf(await save(pdf, "blue.pdf"), [portrait, landscape], [[24, 48], [144, 96]]);
  const [center, outside] = await sampleImage(editedPages[1], [[72, 48], [5, 5]]);
  assert.ok(center.slice(0, 3).every(channel => channel < 8), JSON.stringify(center));
  assert.ok(outside[0] > 240 && outside[1] < 10);
  await button("列表原图").click();
  assert.ok(await page.locator(".mask-note").isVisible());
  await rangeInput.fill("1");
  const [original] = checkPdf(await save(pdf, "edited.pdf"), [landscape], [[144, 96]]);
  const [unmasked] = await sampleImage(original, [[72, 48]]);
  assert.ok(unmasked[0] > 240 && unmasked[1] < 10);
  assert.deepEqual(await page.locator(".doc-name").allTextContents(), ["edited.png", "blue.png", "red.png"]);
  console.log("PDF 各自编辑与原图、嵌图打码、无效页码、倒序和重复页验证通过");

  await page.keyboard.press("Control+k");
  await page.locator(".fz-input").fill("stitch");
  await page.locator('.fz-row[data-cmd="stitch"]').click();
  await button("透明").click();
  assert.equal(await button("各自编辑").getAttribute("aria-pressed"), "true");
  const row = await side.locator(".batch-row").first().elementHandle();
  await range("间距", 10);
  await range("间距", 0);
  assert.ok(await row.evaluate(n => n.isConnected), "调整间距不应重建排序列表");
  await row.dispose();
  await side.getByLabel("成品最大边长（像素）").fill("84");
  await docs.first().click();
  assert.equal(await side.getByLabel("成品最大边长（像素）").inputValue(), "84");
  assert.equal(await button("透明").getAttribute("aria-pressed"), "true");
  const preview = await page.locator("#stage canvas").first().evaluate(c => {
    const ctx = c.getContext("2d");
    return [c.width, c.height, getComputedStyle(c).backgroundImage.includes("gradient"),
      ...ctx.getImageData(36, 24, 1, 1).data, ...ctx.getImageData(4, 58, 1, 1).data];
  });
  assert.deepEqual(preview, [72, 84, true, 0, 0, 0, 255, 0, 0, 0, 0]);
  const editedStitch = await save("拼接并下载", "edited-stitch.png");
  assert.deepEqual(await sampleImage(editedStitch, [[36, 24], [4, 58]]), [[0, 0, 0, 255], [0, 0, 0, 0]]);
  await button("列表原图").click();
  assert.ok(await page.locator(".mask-note").isVisible());
  const originalStitch = await save("拼接并下载", "edited-stitch.png");
  assert.deepEqual(await sampleImage(originalStitch, [[36, 24]]), [[255, 0, 0, 255]]);
  await button("横着拼").click();
  await button("靠下").click();
  console.log("拼接各自编辑与原图、真实透明预览、横向对齐和排序节点复用通过");

  await page.keyboard.press("Control+k");
  await page.locator(".fz-input").fill("crop");
  await page.locator('.fz-row[data-cmd="crop"]').click();
  await button("顺时针 90°").click();
  await page.keyboard.press("Control+k");
  await page.locator(".fz-input").fill("split");
  await page.locator('.fz-row[data-cmd="split"]').click();
  await button("四宫格").click();
  const view = () => page.locator("#stage canvas").first().evaluate(c => [
    c.width, c.height, ...c.getContext("2d").getImageData(c.width / 2, c.height / 2, 1, 1).data,
  ]);
  const editedView = await view();
  assert.deepEqual(editedView, [96, 144, 0, 0, 0, 255]);
  const tiles = zipEntries(await save("切开并下载 ZIP", "edited-2x2.zip"));
  assert.equal(tiles.length, 4);
  for (const [i, { name, data }] of tiles.entries()) {
    assert.equal(name, "edited-0" + (i + 1) + ".png");
    const w = data.readUInt32BE(16), h = data.readUInt32BE(20);
    const [inner, outer] = await sampleImage(data, [
      [i % 2 ? 3 : w - 4, i < 2 ? h - 4 : 3], [i % 2 ? w - 3 : 2, i < 2 ? 2 : h - 3],
    ]);
    assert.deepEqual([w * 2, h * 2, ...inner], editedView);
    assert.deepEqual(outer, [255, 0, 0, 255]);
  }
  await button("原始图片").click();
  assert.ok(await page.locator(".mask-note").isVisible());
  assert.deepEqual(await view(), [144, 96, 255, 0, 0, 255]);
  const plainTile = zipEntries(await save("切开并下载 ZIP", "edited-2x2.zip"))[0].data;
  assert.deepEqual([plainTile.readUInt32BE(16), plainTile.readUInt32BE(20)], [72, 48]);
  assert.deepEqual(await sampleImage(plainTile, [[69, 45]]), [[255, 0, 0, 255]]);
  console.log("切图预览与 ZIP 四块的旋转、遮挡交界和原图切换通过");

  await page.keyboard.press("Control+k");
  await page.locator(".fz-input").fill("sprite");
  await page.locator('.fz-row[data-cmd="sprite"]').click();
  const sprite = "导出 ZIP（图 + CSS + JSON）";
  await range("每张多高", 48);
  await range("图标间距", 1);
  await button("紧贴内容").click();
  await side.getByLabel("类名前缀").fill("42%test");
  await side.getByText("预览 CSS", { exact: true }).click();
  assert.equal(await button("各自编辑").getAttribute("aria-pressed"), "true");
  await cancel(sprite);
  const atlas = zipEntries(await save(sprite, "sprite.zip"));
  assert.deepEqual(atlas.map(e => e.name), ["sprite@2x.png", "sprite.css", "sprite.json"]);
  const [sheetPng, sheetCss, sheetJson] = atlas.map(e => e.data);
  const manifest = JSON.parse(sheetJson);
  assert.deepEqual(manifest.map(c => [c.key, c.w, c.h, c.cssX, c.cssY]), [
    ["edited", 64, 96, 0, 0], ["blue", 48, 96, 32.5, 0], ["red", 192, 96, 0, 48.5],
  ]);
  assert.deepEqual([sheetPng.readUInt32BE(16), sheetPng.readUInt32BE(20)], [192, 193]);
  assert.deepEqual(await sampleImage(sheetPng, [[32, 48], [64, 48], [96, 48], [96, 144]]),
    [[0,0,0,255], [0,0,0,0], [0,0,255,255], [255,0,0,255]]);
  assert.equal(await side.locator(".sprite-css").textContent(), sheetCss.toString());
  assert.equal((await save("单独下载 CSS", "sprite.css")).toString(), sheetCss.toString());
  const rules = await page.evaluate(css => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    return [...sheet.cssRules].map(rule => [rule.selectorText, rule.style.backgroundSize]);
  }, sheetCss.toString());
  assert.deepEqual(rules, manifest.map(c => [".spr-42test-" + c.key, "96px 96.5px"]));
  await docs.nth(1).click();
  assert.equal(await side.getByLabel("每张多高").inputValue(), "48");
  await docs.first().click();
  await button("列表原图").click();
  const rawAtlas = zipEntries(await save(sprite, "sprite.zip"));
  assert.equal(JSON.parse(rawAtlas[2].data)[0].w, 144);
  assert.deepEqual(await sampleImage(rawAtlas[0].data, [[72, 48]]), [[255,0,0,255]]);
  await page.keyboard.press("Control+k");
  await page.locator(".fz-input").fill("compress");
  await page.locator('.fz-row[data-cmd="compress"]').click();
  await side.getByText("目标体积", { exact: true }).waitFor();
  assert.deepEqual(await view(), editedView, "退出雪碧图后必须恢复单图预览");
  console.log("雪碧图的旋转、打码、图层间距、CSS 半像素、JSON 清单和取消恢复通过");

  await page.keyboard.press("Control+k");
  await page.locator(".fz-input").fill("contactsheet");
  await page.locator('.fz-row[data-cmd="contactsheet"]').click();
  await range("分辨率", 72);
  await range("栏数", 1);
  assert.equal(await button("各自编辑").getAttribute("aria-pressed"), "true");
  await docs.nth(2).click();
  const print = "导出联系表";
  const editedPage = await save(print, "edited-sheet.png");
  // 第一格中心已遮挡。纵向图的上下仍是红色，左右留白。
  assert.deepEqual(await sampleImage(editedPage, [[298, 148], [298, 44], [170, 148]]),
    [[0, 0, 0, 255], [255, 0, 0, 255], [255, 255, 255, 255]]);
  await button("列表原图").click();
  assert.ok(await page.locator(".mask-note").isVisible());
  const rawSheet = await save(print, "edited-sheet.png");
  assert.deepEqual(await sampleImage(rawSheet, [[298, 148], [170, 148]]),
    [[255, 0, 0, 255], [255, 0, 0, 255]]);

  await page.keyboard.press("Control+k");
  await page.locator(".fz-input").fill("imposition");
  await page.locator('.fz-row[data-cmd="imposition"]').click();
  await range("分辨率", 72);
  assert.equal(await button("各自编辑").getAttribute("aria-pressed"), "true");
  const imposed = checkPdf(await save("导出印张", "edited-装订.pdf"),
    [landscape, landscape], [[842, 595], [842, 595]]);
  const [blank, black] = await sampleImage(imposed[0], [[210, 298], [630, 298]]);
  assert.ok(blank.slice(0, 3).every(v => v > 250));
  assert.ok(black.slice(0, 3).every(v => v < 8));
  const [left, right] = await sampleImage(imposed[1], [[210, 298], [630, 298]]);
  assert.ok(left[2] > 240 && left[0] < 10 && right[0] > 240 && right[2] < 10);
  await button("PNG").click();
  await button("列表原图").click();
  const uneditedFace = await save("导出印张", "edited-1正.png");
  assert.deepEqual(await sampleImage(uneditedFace, [[630, 298]]), [[255, 0, 0, 255]]);
  console.log("联系表 PNG 的方向、留白和打码，以及装订 PDF 的正反面、补白和原图模式通过");

  const many = Array.from({ length: 14 }, (_, i) => ({ ...red, name: "frame-" + i + ".png" }));
  await load("contactsheet", many);
  await range("分辨率", 72);
  await range("栏数", 1);
  await button("下一页").click();
  const sheet = "导出联系表";
  const image = await save(sheet, "frame-0-sheet-2.png");
  assert.deepEqual([image.readUInt32BE(16), image.readUInt32BE(20)], [595, 842]);
  await button("按页打包 ZIP").click();
  const pages = side.getByLabel("导出页码");
  await pages.fill("3");
  const beforeInvalidSheet = downloads;
  await button(sheet).click();
  assert.equal(await pages.getAttribute("aria-invalid"), "true");
  assert.equal(downloads, beforeInvalidSheet);
  await pages.fill("２－１，2");
  await docs.nth(6).click();
  await side.getByText("导出顺序 2 → 1", { exact: true }).waitFor();
  await cancel(sheet);
  const packed = zipEntries(await save(sheet, "frame-0-sheet.zip"));
  assert.deepEqual(packed.map(e => e.name), ["frame-0-sheet-001-p002.png", "frame-0-sheet-002-p001.png"]);
  assert.deepEqual(packed[0].data, image);
  packed.forEach(e => checkDensity(e.data, 72));
  assert.notDeepEqual(packed[1].data, image);
  await button("JPG").click();
  await pages.fill("2");
  const jpgSheet = zipEntries(await save(sheet, "frame-0-sheet.zip"));
  assert.deepEqual(jpgSheet.map(e => e.name), ["frame-0-sheet-001-p002.jpg"]);
  assert.equal(jpgSheet[0].data.toString("hex", 0, 3), "ffd8ff");
  checkDensity(jpgSheet[0].data, 72);
  await button("PDF").click();
  checkPdf(await save(sheet, "frame-0-sheet.pdf"), [portrait], [[595, 842]]);
  await pages.fill("");
  await cancel(sheet);
  checkPdf(await save(sheet, "frame-0-sheet.pdf"), [portrait, portrait], [[595, 842], [595, 842]]);
  await range("分辨率", 102);
  checkPdf(await save(sheet, "frame-0-sheet.pdf"), [portrait, portrait], [[843, 1193], [843, 1193]]);
  console.log("联系表 PNG、JPG 按页打包，页码校验、逆序、PDF 选页及 A4 纸张尺寸通过");

  await load("contactsheet", many.slice(0, 12));
  await range("分辨率", 72);
  await range("字号", 9);
  await side.getByText("9.0 pt", { exact: true }).waitFor();
  await range("字号", 16);
  await side.getByText(/已按文字区域缩小字号/).waitFor();
  await button("A5").click();
  await range("栏数", 12);
  await range("页边距", 40);
  await range("格间距", 20);
  await side.getByText(/已将格间距缩小/).waitFor();
  await button("不写字").click();
  const tight = await save(sheet, "frame-0-sheet.png");
  // 逐列查找红色缩略图，确认最后一张也在右页边距之内。
  const spans = await page.evaluate(async bytes => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
    const { width, height } = bitmap;
    const ctx = new OffscreenCanvas(width, height).getContext("2d");
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const px = ctx.getImageData(0, 0, width, height).data;
    const spans = [];
    let active = false;
    for (let x = 0; x < width; x++) {
      let red = false;
      for (let y = 0; y < height; y++) {
        const at = 4 * (x + width * y);
        if (px[at] > 245 && px[at + 1] < 10 && px[at + 2] < 10) { red = true; break; }
      }
      if (red && !active) spans.push(x);
      active = red;
    }
    return spans;
  }, [...tight]);
  assert.equal(spans.length, 12);
  assert.ok(spans[0] >= 113 && spans.at(-1) < 307);
  await page.keyboard.press("Control+k");
  await page.locator(".fz-input").fill("topdf");
  await page.locator('.fz-row[data-cmd="topdf"]').click();
  await button(pdf).waitFor();
  assert.deepEqual(await view(), [48, 24, 255, 0, 0, 255]);
  console.log("联系表的手动字号、A5 极限间距下的 12 张缩略图及离开面板后恢复预览通过");

  await load("imposition", [red, blue]);
  await button("PDF").click();
  await range("分辨率", 72);
  await cancel("导出印张");
  checkPdf(await save("导出印张", "red-装订.pdf"), [landscape, landscape], [[842, 595], [842, 595]]);
  await button("双面").click();
  assert.ok(await side.getByLabel("中缝").isHidden());
  await button("PNG").click();
  const front = await save("导出印张", "red-1正.png");
  checkDensity(front, 72);
  const [pixel] = await sampleImage(front, [[630, 295]]);
  assert.deepEqual(pixel, [255, 0, 0, 255]);
  console.log("装订印张按 A4 横向输出正反两面，双面模式用满纸张可用宽度");

  const strip = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 2400;
    const ctx = canvas.getContext("2d");
    ["#f00", "#0f0", "#00f"].forEach((color, i) => {
      ctx.fillStyle = color;
      ctx.fillRect(0, i * 800, 1, 800);
    });
    return canvas.toDataURL().split(",")[1];
  });
  await load("compress", [{ name: "strip.png", mimeType: "image/png", buffer: Buffer.from(strip, "base64") }]);
  await button("PNG").click();
  await button("800").click();
  const expected = [[255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255]];
  const resized = await save("压缩并下载", "strip-compressed.png");
  assert.deepEqual([resized.readUInt32BE(16), resized.readUInt32BE(20)], [1, 800]);
  assert.deepEqual(await sampleImage(resized, [[0, 24], [0, 400], [0, 775]]), expected);
  const pv = await page.locator("#stage canvas").first().evaluate(c => {
    const ctx = c.getContext("2d");
    return [c.clientWidth, ...[24, 400, 775].map(y => [...ctx.getImageData(0, y, 1, 1).data])];
  });
  assert.deepEqual(pv, [1, ...expected]);
  console.log("单像素宽长图缩小后的三段颜色、预览和实际下载一致");

  const thinFile = { name: "strip.png", mimeType: "image/png", buffer: Buffer.from(strip, "base64") };
  await load("crop", [thinFile]);
  const cropLayer = page.locator(".crop-layer");
  const cropRect = page.locator(".crop-rect");
  const layerHeight = (await cropLayer.boundingBox()).height;
  assert.ok(Math.abs((await cropRect.boundingBox()).height - layerHeight) < 1);
  // 一像素窄图的手柄会重叠，明确向北边手柄分发指针，精确取图高的四分之一。
  await cropLayer.evaluate(layer => {
    const r = layer.getBoundingClientRect();
    function fire(target, type, t) {
      target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 9,
        clientX: r.x + r.width / 2, clientY: r.y + r.height * t }));
    }
    fire(layer.querySelector('[data-h="n"]'), "pointerdown", 0);
    layer.dispatchEvent(new PointerEvent("pointerup", { pointerId: 10 }));
    fire(layer, "pointermove", .25);
    fire(layer, "pointerup", .25);
  });
  assert.ok(Math.abs((await cropRect.boundingBox()).height - layerHeight * .75) < 1);
  const cropped = await save("裁剪并下载", "strip-cropped.png");
  assert.deepEqual([cropped.readUInt32BE(16), cropped.readUInt32BE(20)], [1, 1800]);
  assert.deepEqual(await sampleImage(cropped, [[0, 100], [0, 240], [0, 1250]]), expected);
  await button("1:1").click();
  const square = await save("裁剪并下载", "strip-cropped.png");
  assert.deepEqual([square.readUInt32BE(16), square.readUInt32BE(20)], [1, 1]);

  await load("redact", [thinFile]);
  await button("纯黑遮挡").click();
  const redaction = page.locator(".redact-layer");
  await redaction.evaluate(layer => {
    const r = layer.getBoundingClientRect();
    const send = (type, t, pointerId = 8) => layer.dispatchEvent(new PointerEvent(type, { bubbles: true,
      pointerId, clientX: r.x + r.width / 2, clientY: r.y + r.height * t }));
    send("pointerdown", .4);
    send("pointerdown", .1, 9);
    send("pointerup", .2, 9);
    send("pointermove", .6);
    send("pointerup", .6);
  });
  assert.equal(await redaction.locator(".redact-box").count(), 1);
  const maskedStrip = await save("打码并下载", "strip-redacted.png");
  assert.deepEqual(await sampleImage(maskedStrip, [[0, 956], [0, 1200], [0, 1444]]),
    [expected[1], [0, 0, 0, 255], expected[1]]);
  console.log("单像素宽长图的裁剪位置、固定比例和打码内外边界通过");

  await load("stitch", [thinFile]);
  // 即使防护回退，测试本身也不应分配超大画布。
  await page.evaluate(() => {
    window.largeAttempts = 0;
    window.OffscreenCanvas = class extends OffscreenCanvas {
      constructor(w, h) {
        if (w * h > 120e6) {
          window.largeAttempts++;
          throw Error("意外尝试分配超大画布");
        }
        super(w, h);
      }
    };
  });
  await button("1920").click();
  await side.getByText(/成品超过 120 MP/).waitFor();
  const beforeOversize = downloads;
  await button("拼接并下载").click();
  const maxEdge = side.getByLabel("成品最大边长（像素）");
  assert.ok(await maxEdge.evaluate(el => document.activeElement === el));
  assert.equal(await page.evaluate(() => window.largeAttempts), 0);
  assert.equal(downloads, beforeOversize);
  await button("缩小到 7 × 16383").click();
  assert.equal(await maxEdge.inputValue(), "16383");
  await maxEdge.fill("800");
  const slim = await save("拼接并下载", "strip-stitch.png");
  assert.deepEqual([slim.readUInt32BE(16), slim.readUInt32BE(20)], [1, 800]);
  assert.deepEqual(await sampleImage(slim, [[0, 24], [0, 400], [0, 775]]), expected);
  console.log("超大拼图在分配画布前拦截，应用建议、再调长边和实际取样通过");

  await load("split", [await file("tiny.png", 1, 2, "#fff")]);
  const split = "切开并下载 ZIP";
  await side.getByText("2 块（1 × 2）").waitFor();
  await cancel(split);
  const zip = await save(split, "tiny-1x2.zip");
  const tiny = zipEntries(zip);
  assert.deepEqual(tiny.map(e => e.name), ["tiny-01.png", "tiny-02.png"]);
  for (const { data } of tiny) {
    assert.deepEqual([data.readUInt32BE(16), data.readUInt32BE(20)], [1, 1]);
  }
  console.log("1 × 2 像素小图的九宫格自动缩到两块，编号、尺寸和取消均正常");

  await load("stitch", [red, blue]);
  const stitch = "拼接并下载";
  await button("透明").click();
  const limit = side.getByLabel("成品最大边长（像素）");
  await limit.fill("36");
  await side.getByText("24 × 36", { exact: true }).waitFor();
  await cancel(stitch);
  const joined = await save(stitch, "red-stitch.png");
  assert.deepEqual([joined.readUInt32BE(16), joined.readUInt32BE(20)], [24, 36]);
  assert.deepEqual(await sampleImage(joined, [[12, 6], [12, 24], [2, 24]]), [expected[0], expected[2], [0, 0, 0, 0]]);
  await docs.first().focus();
  await page.keyboard.press("Alt+End");
  const reversed = await save(stitch, "blue-stitch.png");
  assert.deepEqual(await sampleImage(reversed, [[12, 6], [12, 30]]), [expected[2], expected[0]]);
  await button("JPG").click();
  await side.getByText(/JPG 不支持透明/).waitFor();
  const jpg = await save(stitch, "blue-stitch.jpg");
  const [white] = await sampleImage(jpg, [[1, 12]]);
  assert.ok(white.every(value => value > 225));
  console.log("拼接的顺序、命名、成品长边、透明留白、JPEG 白底和取消通过");
  const halves = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 200;
    c.height = 100;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "red";
    ctx.fillRect(0, 0, 100, 100);
    ctx.fillStyle = "blue";
    ctx.fillRect(100, 0, 100, 100);
    return c.toDataURL().split(",")[1];
  });
  await load("socialsize", [{ name: "halves.png", mimeType: "image/png", buffer: Buffer.from(halves, "base64") }, red]);
  const exportSizes = "全部导出并下载 ZIP";
  await button("全选尺寸").click();
  assert.equal(await side.locator('.chip[aria-pressed="true"]').count(), 12);
  await button("清空选择").click();
  assert.ok(await button(exportSizes).isDisabled());
  await button("头像").click();
  await button("头像").click();
  assert.equal(await side.locator('.chip[aria-pressed="true"]').count(), 0);
  await button("头像").click();
  await button("隐藏安全区").click();
  await button("PNG").click();
  await cancel(exportSizes);
  const tile = () => side.locator(".tile-sheet").evaluate(c => [...c.getContext("2d").getImageData(144, 42, 1, 1).data]);
  for (const [anchor, color] of [[0, [255,0,0,255]], [100, [0,0,255,255]]]) {
    await range("左右取景", anchor);
    assert.deepEqual(await tile(), color);
    const entries = zipEntries(await save(exportSizes, "halves-sizes.zip"));
    assert.deepEqual(entries.map(e => e.name), ["halves-avatar-400x400.png"]);
    assert.deepEqual(await sampleImage(entries[0].data, [[200, 200]]), [color]);
  }
  await button("完整留白").click();
  assert.ok(await side.getByLabel("左右取景").isHidden());
  await button("透明底").click();
  const padded = zipEntries(await save(exportSizes, "halves-sizes.zip"))[0].data;
  assert.deepEqual(await sampleImage(padded, [[10, 10], [300, 200]]), [[0,0,0,0], [0,0,255,255]]);
  await docs.last().click();
  assert.equal(await button("透明底").getAttribute("aria-pressed"), "true");
  assert.deepEqual(await tile(), [255,0,0,255]);
  const beforeSwitch = downloads;
  await page.evaluate(() => {
    const encode = OffscreenCanvas.prototype.convertToBlob;
    OffscreenCanvas.prototype.convertToBlob = function(opts) {
      const encoded = encode.call(this, opts);
      if (this.width !== 400 || this.height !== 400) return encoded;
      OffscreenCanvas.prototype.convertToBlob = encode;
      return new Promise(resolve => { window.releaseAvatar = () => resolve(encoded); });
    };
  });
  await button(exportSizes).click();
  await page.waitForFunction(() => window.releaseAvatar);
  await button("JPG").click();
  await side.getByText("已取消，未下载文件。").waitFor();
  const [avatar] = zipEntries(await save(exportSizes, "red-sizes.zip"));
  assert.equal(avatar.name, "red-avatar-400x400.jpg");
  assert.equal(avatar.data.readUInt16BE(0), 0xffd8);
  await page.evaluate(() => window.releaseAvatar());
  const [corner] = await sampleImage(avatar.data, [[10, 10]]);
  assert.ok(corner.every(v => v > 230));
  await page.evaluate(() => {
    const encode = OffscreenCanvas.prototype.convertToBlob;
    OffscreenCanvas.prototype.convertToBlob = function(opts) {
      if (opts.type !== "image/webp") return encode.call(this, opts);
      OffscreenCanvas.prototype.convertToBlob = encode;
      return encode.call(this, { type: "image/png" });
    };
  });
  await button("WebP").click();
  await button(exportSizes).click();
  await side.getByText(/未能按 image\/webp 编码/).waitFor();
  assert.equal(downloads, beforeSwitch + 1, "浏览器回退到 PNG 时不应生成伪 WebP");
  await button("回到默认").click();
  assert.equal(await side.locator('.chip[aria-pressed="true"]').count(), 4);
  assert.equal(await side.getByLabel("左右取景").inputValue(), "50");
  assert.equal(await button("画安全区").getAttribute("aria-pressed"), "true");
  assert.equal(downloads, beforeSwitch + 1);
  console.log("平台尺寸包的空选择、取景、透明留白、切图、取消重试及 JPG 像素通过");
  await load("depthmap", [{ name: "focus.png", mimeType: "image/png", buffer: Buffer.from(halves, "base64") }]);
  await range("模糊半径", 4);
  await range("网格大小", 16);
  const report = (await save("导出读数", "focus-depth.txt")).toString("utf8");
  assert.match(report, /半径 4px，网格 16×16/);
  const cells = report.trim().split("\n").slice(-16);
  assert.ok(cells.every(row => row.split(" ").length === 16 && row.split(" ").every(v => Number.isFinite(Number(v)))));
  const depth = await save("导出这张图", "focus-depth.png");
  assert.deepEqual([depth.readUInt32BE(16), depth.readUInt32BE(20)], [320, 320]);
  await button("JPG").click();
  await cancel("导出这张图");
  const depthJpg = await save("导出这张图", "focus-depth.jpg");
  assert.equal(depthJpg.readUInt16BE(0), 0xffd8);
  console.log("景深线索图的半径、网格、16 × 16 读数及 PNG / JPG 文件名与内容通过");
  await load("sprite", [await file("wide.png", 256, 1, "#008000")]);
  await range("每张多高", 512);
  await side.getByText(/画布超过 120 MP/).waitFor();
  assert.ok(await button(sprite).isDisabled());
  await button("单图高度改为 32 px").click();
  const { data: wideAtlas } = zipEntries(await save(sprite, "sprite.zip"))[0];
  assert.deepEqual([wideAtlas.readUInt32BE(16), wideAtlas.readUInt32BE(20)], [16384, 64]);
  assert.deepEqual(await sampleImage(wideAtlas, [[16383, 32]]), [[0,128,0,255]]);
  console.log("超宽雪碧图拦截、按建议缩小和最右像素通过");
  await checkPrint({ page, side, load, docs, button, range, cancel, save, sampleImage, checkPdf, halves, red });
  await checkIcons({ page, side, load, docs, button, range, cancel, save, sampleImage, red, blue });
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}

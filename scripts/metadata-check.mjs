// node scripts/metadata-check.mjs [port]。生成 JPEG 头和像素，不读取个人文件。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { launchBrowser, studioUrl } from "./browser.mjs";
import { writePngMeta } from "../src/core/metawrite.js";

// IFD0 指向 ExifIFD。时间和偏移按独立的规范标签号写入。
function exif(date, zone) {
  const tiff = Buffer.alloc(83);
  tiff.write("II");
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8);
  function tag(pos, key, type, count, offset) {
    tiff.writeUInt16LE(key, pos);
    tiff.writeUInt16LE(type, pos + 2);
    tiff.writeUInt32LE(count, pos + 4);
    tiff.writeUInt32LE(offset, pos + 8);
  }
  tag(10, 0x8769, 4, 1, 26);
  tiff.writeUInt16LE(2, 26);
  tag(28, 0x9003, 2, 20, 56);
  tag(40, 0x9011, 2, 7, 76);
  tiff.write(date, 56);
  tiff.write(zone, 76);
  const app1 = Buffer.from("ffe10000457869660000", "hex");
  app1.writeUInt16BE(tiff.length + 8, 2);
  return Buffer.concat([app1, tiff]);
}

const browser = await launchBrowser();
const page = await browser.newPage({ serviceWorkers: "block" });
page.setDefaultTimeout(6000);
const errors = [];
page.on("pageerror", err => errors.push(err.message));
const side = page.locator(".side");
const names = () => page.locator(".doc-name").allTextContents();
async function tool(key) {
  await page.keyboard.press("Control+k");
  await page.locator(".fz-input").fill(key);
  await page.locator('.fz-row[data-cmd="' + key + '"]').click();
}
try {
  await page.goto(studioUrl() + "?tool=timeline");
  const jpeg = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 72;
    canvas.height = 48;
    canvas.getContext("2d").fillRect(0, 0, 55, 20);
    window.fullReads = 0;
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = function () { window.fullReads++; return read.call(this); };
    return canvas.toDataURL("image/jpeg").split(",")[1];
  }), "base64");
  // 较大的注释段用来确认 EXIF 不在第一个读取窗口时仍能被找到。
  const comment = Buffer.alloc(32770, 65);
  comment.set([0xff, 0xfe, 0x80, 0]);
  const head = Buffer.concat([jpeg.subarray(0, 2), comment]);
  const scan = jpeg.subarray(2);
  const file = (name, date, offset) => ({
    name, mimeType: "image/jpeg", buffer: Buffer.concat([head, exif(date, offset), scan]),
  });
  await page.locator(".workspace > input[type=file]").setInputFiles([
    file("west.jpg", "2025:05:01 09:00:00", "-05:00"),
    file("east.jpg", "2025:05:01 10:00:00", "+08:00"),
    file("last.jpg", "2025:06:01 12:00:00", "+00:00"),
  ]);
  const act = text => side.getByText(text, { exact: true }).click();
  await act("按时间正序");
  assert.deepEqual(await names(), ["east.jpg", "west.jpg", "last.jpg"]);
  assert.equal(await page.locator(".doc-row.is-active .doc-name").textContent(), "west.jpg");
  await act("按时间倒序");
  assert.deepEqual(await names(), ["last.jpg", "west.jpg", "east.jpg"]);
  await tool("info");
  await side.getByText("-05:00", { exact: true }).waitFor();
  await page.locator(".doc-open").last().click();
  await side.getByText("+08:00", { exact: true }).waitFor();
  const pending = page.waitForEvent("download");
  await act("移除 EXIF 并下载");
  const clean = await pending;
  assert.equal(clean.suggestedFilename(), "east-clean.jpg");
  assert.deepEqual(await readFile(await clean.path()), Buffer.concat([head, scan]));
  await clean.delete();
  await tool("compress");
  await side.getByText("2025-05-01 10:00:00", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.fullReads), 0, "元数据读取应使用文件片段");
  await tool("metastrip");
  await side.getByText("拍摄时区", { exact: true }).waitFor();
  await act("全留");
  const save = side.getByText("下载处理后的原图", { exact: true });
  assert.ok(await save.isDisabled());
  const batch = side.getByRole("button", { name: "批量清理并下载 ZIP" });
  assert.ok(await batch.isDisabled());
  await page.locator(".doc-open").first().click();
  await side.getByText("全勾了「留」，导出就是原样").waitFor();
  assert.ok(await batch.isDisabled());
  await page.locator(".doc-open").last().click();
  await act("全删");
  const next = page.waitForEvent("download");
  await save.click();
  const stripped = await next;
  assert.deepEqual(await readFile(await stripped.path()), jpeg, "EXIF 和注释应移除，原始 JPEG 其余字节不变");
  await stripped.delete();
  console.log("JPEG 跨时区重排、切图、分段读取和无重编码移除 EXIF 通过，其他字节完全一致");

  // 在第三张 JPEG 上打码。批量清理原文件时绝不能把它混进压缩包。
  await tool("redact");
  await act("纯黑遮挡");
  const box = await page.locator(".redact-layer").boundingBox();
  await page.mouse.move(box.x + 8, box.y + 8);
  await page.mouse.down();
  await page.mouse.move(box.x + 40, box.y + 31);
  await page.mouse.up();
  await page.locator(".redact-box").waitFor();
  await tool("metastrip");
  const [png, webp] = (await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 4;
    c.height = 2;
    return ["png", "webp"].map(t => c.toDataURL("image/" + t).split(",")[1]);
  })).map(s => Buffer.from(s, "base64"));
  const input = page.locator(".workspace > input[type=file]");
  const noMeta = { name: "plain.png", mimeType: "image/png", buffer: png };
  const other = { name: "other.webp", mimeType: "image/webp", buffer: webp };
  await input.setInputFiles([
    { ...noMeta, name: "personal.png", buffer: Buffer.from(writePngMeta(png, { artist: "PrivateName" }).bytes) },
    noMeta, other,
  ]);
  await page.locator(".doc-open").nth(5).waitFor();
  await act("全删");
  let downloads = 0;
  page.on("download", () => downloads++);
  await batch.evaluate(b => { b.click(); b.click(); });
  await side.getByText("已取消，未下载文件。").waitFor();
  const gotZip = page.waitForEvent("download");
  await batch.click();
  const archive = await gotZip;
  assert.equal(archive.suggestedFilename(), "images-clean.zip");
  const zip = await readFile(await archive.path());
  await archive.delete();
  assert.equal(downloads, 1);
  await side.getByText(/已打包 3 张，跳过 3 张/).waitFor();
  const report = await side.locator(".metadata-results").innerText();
  assert.match(report, /east.jpg → 跳过，包含打码/);
  assert.match(report, /plain.png → 跳过，没有匹配/);
  assert.match(report, /other.webp → 跳过，不支持/);
  let pos = 0;
  for (const [name, expected] of [["image-001.jpg", jpeg], ["image-002.jpg", jpeg], ["image-004.png", png]]) {
    assert.equal(zip.readUInt32LE(pos), 0x04034b50);
    const end = pos + 30 + zip.readUInt16LE(pos + 26);
    assert.equal(zip.toString("utf8", pos + 30, end), name);
    const data = end + zip.readUInt16LE(pos + 28);
    pos = data + zip.readUInt32LE(pos + 18);
    assert.deepEqual(zip.subarray(data, pos), expected);
  }
  assert.equal(zip.readUInt32LE(pos), 0x02014b50);
  assert.ok(!zip.includes("personal.png") && !zip.includes("PrivateName"));
  await page.goto(studioUrl() + "?tool=metastrip");
  await input.setInputFiles([noMeta, other]);
  await batch.click();
  await side.getByText("已跳过全部 2 张，没有下载文件。").waitFor();
  assert.equal(downloads, 1);
  assert.deepEqual(errors, []);
  console.log("批量隐私清理的取消、编号、跳过原因与打码隔离通过，解包后 JPEG 和 PNG 均逐字节一致");
} finally {
  await browser.close();
}

import assert from "node:assert/strict";
import { readIco } from "../src/core/ico.js";
import { zipEntries } from "./zip-entries.mjs";

function unpack(ico, sizes) {
  const entries = readIco(ico);
  assert.deepEqual(entries.map(e => [e.width, e.height, e.bits]), sizes.map(n => [n, n, 32]));
  const initial = 6 + entries.length * 16;
  let at = initial;
  const icons = entries.map(({ width, offset, length }) => {
    assert.equal(offset, at);
    at += length;
    const png = ico.subarray(offset, offset + length);
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [width, width]);
    return png;
  });
  assert.equal(at, ico.length);
  return icons;
}

export async function checkIcons({ page, side, load, docs, button, range, cancel, save, sampleImage, red, blue }) {
  await load("icon", [red, blue]);
  const single = "生成并下载 .ico";
  const bundle = "下载网站图标包 ZIP";
  for (const size of [128,16,32,48]) await button(String(size)).click();
  const preview = side.locator(".icon-preview canvas");
  assert.deepEqual(await preview.evaluateAll(nodes => nodes.map(c => [c.width, c.height])), [[128,128],[256,256]]);
  const [contained] = unpack(await save(single, "red.ico"), [128, 256]);
  assert.deepEqual(await sampleImage(contained, [[64, 20], [64, 64]]), [[0,0,0,0], [255,0,0,255]]);
  await button("256").click();
  await button("128").click();
  assert.ok(await button(single).isDisabled());
  await button("128").click();
  await button("256").click();
  await button("网站图标包").click();
  await button("居中裁方").click();
  await range("留白", 0);
  await range("圆角", 50);
  await cancel(bundle);
  const zip = zipEntries(await save(bundle, "red-icons.zip"));
  const files = new Map(zip.map(({ name, data }) => [name, data]));
  const sizes = [128, 180, 192, 256, 512];
  assert.deepEqual(Array.from(files.keys()), ["favicon.ico", ...sizes.map(n => "icon-" + n + ".png"), "icons.json", "使用说明.txt"]);
  const { icons } = JSON.parse(files.get("icons.json"));
  assert.deepEqual(icons, sizes.map(n => ({ src: "icon-" + n + ".png", sizes: n + "x" + n, type: "image/png" })));
  for (const { src, sizes } of icons) {
    const png = files.get(src);
    assert.equal(png.readUInt32BE(16) + "x" + png.readUInt32BE(20), sizes);
    assert.ok(files.get("使用说明.txt").toString().includes('href="./' + src + '"'));
  }
  const [small, large] = unpack(files.get("favicon.ico"), [128, 256]);
  assert.deepEqual(small, files.get("icon-128.png"));
  assert.deepEqual(large, files.get("icon-256.png"));
  assert.deepEqual(await sampleImage(small, [[0,0], [64,20]]), [[0,0,0,0], [255,0,0,255]]);

  // 第一张仍在编码时换成第二张，旧图标不能混入新包。
  let downloads = 0;
  const count = () => { downloads++; };
  page.on("download", count);
  await page.evaluate(() => {
    const encode = OffscreenCanvas.prototype.convertToBlob;
    OffscreenCanvas.prototype.convertToBlob = function(opts) {
      const pending = encode.call(this, opts);
      if (this.width !== 128 || this.height !== 128) return pending;
      OffscreenCanvas.prototype.convertToBlob = encode;
      return new Promise(resolve => { window.releaseIcon = () => resolve(pending); });
    };
  });
  await button(bundle).click();
  await page.waitForFunction(() => window.releaseIcon);
  await docs.last().click();
  assert.equal(await button("居中裁方").getAttribute("aria-pressed"), "true");
  assert.equal(await preview.count(), 5);
  await button("白底").click();
  const second = zipEntries(await save(bundle, "blue-icons.zip"));
  await page.evaluate(() => window.releaseIcon());
  const [next] = unpack(second[0].data, [128, 256]);
  assert.deepEqual(await sampleImage(next, [[0,0], [64,64]]), [[255,255,255,255], [0,0,255,255]]);
  assert.equal(downloads, 1);
  page.off("download", count);
  console.log("大尺寸图标预览、ICO 目录及 PNG 字节、清单、透明圆角与切图取消通过");
}

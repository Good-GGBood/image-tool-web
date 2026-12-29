import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { studioUrl } from "./browser.mjs";

export async function checkImageDiff(page, tool) {
  await page.goto(studioUrl() + "?tool=imgdiff");
  const side = page.locator(".side");
  const act = text => side.getByText(text, { exact: true }).click();
  const docs = page.locator(".doc-open");
  const button = side.locator(".btn-primary");
  const choose = side.getByLabel("从列表选择对照图");
  const [base, alpha] = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 480;
    c.height = 240;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "rgba(0,0,0,.5)";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = "#f00";
    ctx.fillRect(20, 50, 20, 8);
    const first = c.toDataURL();
    ctx.clearRect(120, 80, 10, 10);
    return [first, c.toDataURL()].map(url => url.split(",")[1]);
  });
  const file = (name, b64) => ({ name, mimeType: "image/png", buffer: Buffer.from(b64, "base64") });
  await page.locator(".workspace > input[type=file]").setInputFiles([file("base.png", base), file("copy.png", base)]);
  await docs.nth(1).waitFor();
  const direct = async () => {
    await act("直接比");
    await act("改动区域");
    await choose.selectOption("1");
  };
  const mask = async expected => {
    const pending = page.waitForEvent("download");
    await button.click();
    const saved = await pending;
    assert.equal(saved.suggestedFilename(), "base-diff.png");
    const bytes = await readFile(await saved.path());
    await saved.delete();
    const result = await page.evaluate(async b64 => {
      const data = Uint8Array.from(atob(b64), v => v.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([data]));
      const { width, height } = bitmap;
      const ctx = new OffscreenCanvas(width, height).getContext("2d");
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      const color = ctx.getImageData(0, 0, width, height).data;
      let hot = 0;
      for (let i = 0; i < color.length; i += 4) if (color[i] === 255) hot++;
      return [width, height, hot];
    }, bytes.toString("base64"));
    assert.deepEqual(result, [480, 240, expected]);
    await side.getByText(new RegExp("成品 480 × 240，改动 " + expected + " / 115200")).waitFor();
  };
  await direct();
  const unchanged = side.getByText("0 / 27848 个像素", { exact: true });
  await unchanged.waitFor();
  await mask(0);
  await side.locator('input[type=file]').setInputFiles(file("same.png", base));
  await side.getByText(/正在比较「same\.png」/).waitFor();
  await unchanged.waitFor();
  await side.locator('input[type=file]').setInputFiles(file("alpha.png", alpha));
  await side.getByText(/正在比较「alpha.png」/).waitFor();
  await mask(100);

  await docs.nth(1).click();
  await tool("crop");
  await act("顺时针 90°");
  await act("顺时针 90°");
  await docs.first().click();
  await tool("imgdiff");
  await direct();
  await mask(320);
  // 让编码在移出对照图后返回，不能下载旧结果。
  await page.evaluate(() => {
    const convert = OffscreenCanvas.prototype.convertToBlob;
    window.diffDownloads = [];
    document.addEventListener("click", e => {
      if (e.target.matches("a[download]")) window.diffDownloads.push(e.target.download);
    });
    OffscreenCanvas.prototype.convertToBlob = function (opts) {
      const blob = convert.call(this, opts);
      if (this.width !== 480 || opts?.type !== "image/png") return blob;
      return new Promise(resolve => {
        window.releaseDiff = async () => resolve(await blob);
      });
    };
  });
  await button.click();
  await page.waitForFunction(() => !!window.releaseDiff);
  await page.locator(".doc-del").nth(1).click();
  await page.evaluate(() => window.releaseDiff());
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
  assert.deepEqual(await page.evaluate(() => window.diffDownloads), []);
  assert.ok(await button.isDisabled());
  assert.ok(await choose.isHidden());
  console.log("图像差异的透明基准、仅透明度变化、列表编辑、预览与实际像素数、移出对照图时取消均通过");
}

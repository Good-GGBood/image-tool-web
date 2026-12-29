import assert from "node:assert/strict";
import { readChunks } from "../src/core/apng.js";
import { inspectPng } from "../src/core/pnginfo.js";

export function checkDensity(bytes, dpi) {
  if (bytes.readUInt16BE() === 0xffd8) {
    assert.equal(bytes.toString("ascii", 6, 11), "JFIF\0");
    assert.equal(bytes[13], 1);
    assert.deepEqual([bytes.readUInt16BE(14), bytes.readUInt16BE(16)], [dpi, dpi]);
    return;
  }
  assert.deepEqual(inspectPng(bytes).badCrc, []);
  const physical = readChunks(bytes).filter(c => c.type === "pHYs");
  assert.equal(physical.length, 1);
  const body = Buffer.from(physical[0].body);
  const ppm = Math.round(dpi / 0.0254);
  assert.deepEqual([body.readUInt32BE(), body.readUInt32BE(4), body[8]], [ppm, ppm, 1]);
}

export async function checkPrint({ page, side, load, docs, button, range, cancel, save, sampleImage, checkPdf, halves, red }) {
  const pair = { name: "pair.png", mimeType: "image/png", buffer: Buffer.from(halves, "base64") };
  await load("idphoto", [pair, red]);
  const sheet = "按相纸导出";
  const one = "导出单张照片";
  await range("DPI", 300);
  const snapshot = () => page.locator("#stage canvas").first().evaluate(c => c.toDataURL());
  const withGuide = await snapshot();
  await button("不画").click();
  await page.waitForFunction(url => document.querySelector("#stage canvas").toDataURL() !== url, withGuide);
  await cancel(sheet);
  const jpeg = await save(sheet, "pair-一寸-3x4.jpg");
  checkDensity(jpeg, 300);
  await button("PDF").click();
  checkPdf(await save(sheet, "pair-一寸-3x4.pdf"), ["289.13 430.87"], [[1205, 1795]]);
  await button("单张照片").click();
  assert.ok(await side.getByLabel("间距", { exact: true }).isHidden());
  checkPdf(await save(one, "pair-一寸-单张.pdf"), ["70.87 99.21"], [[295, 413]]);
  await button("PNG").click();
  await range("DPI", 600);
  const filename = "pair-一寸-单张.png";
  let singlePng;
  for (const [x, color] of [[0, [255,0,0,255]], [100,[0,0,255,255]]]) {
    await range("左右取景", x);
    const png = await save(one, filename);
    checkDensity(png, 600);
    singlePng = png;
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [591, 827]);
    assert.deepEqual(await sampleImage(png, [[296, 414]]), [color]);
  }
  await docs.nth(1).click();
  assert.equal(await side.getByLabel("DPI", { exact: true }).inputValue(), "600");
  assert.equal(await button("单张照片").getAttribute("aria-pressed"), "true");
  await button("回到默认").click();
  assert.equal(await button("整张相纸").getAttribute("aria-pressed"), "true");
  assert.equal(await button("JPG").getAttribute("aria-pressed"), "true");
  assert.equal(await side.getByLabel("DPI", { exact: true }).inputValue(), "300");
  await load("info", [
    { name: "print.jpg", mimeType: "image/jpeg", buffer: jpeg },
    { name: "single.png", mimeType: "image/png", buffer: singlePng }, red,
  ]);
  const trial = side.getByLabel("按指定 DPI 试算");
  await side.getByText("300 DPI", { exact: true }).waitFor();
  await side.getByText("102.02 × 151.98 mm", { exact: true }).waitFor();
  await trial.fill("150");
  await side.getByText("204.05 × 303.95 mm", { exact: true }).waitFor();
  await docs.nth(1).click();
  await side.getByText("600 DPI", { exact: true }).waitFor();
  assert.equal(await trial.inputValue(), "150");
  await side.getByText("100.08 × 140.04 mm", { exact: true }).waitFor();
  await trial.fill("");
  await side.getByText("25.02 × 35.01 mm", { exact: true }).waitFor();
  await docs.last().click();
  await side.getByText("未读到带单位的记录", { exact: true }).waitFor();
  await trial.fill("0");
  assert.ok(await side.getByText(/请输入 1 到 65535/).isVisible());
  console.log("重新导入 JPG 和 PNG 后按文件密度查看打印尺寸、手动试算及切图重算通过");
  console.log("证件照单张与相纸 PDF 物理尺寸、参考线、横向取景、300 和 600 DPI 通过");
}

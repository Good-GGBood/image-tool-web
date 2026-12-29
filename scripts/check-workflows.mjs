// 真实下载后核对文件名、内容和编辑状态。只使用当前检查会话中的合成图片。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { studioUrl } from "./browser.mjs";
import { zipEntries } from "./zip-entries.mjs";

export async function checkWorkflows(page, tool, file) {
  const side = page.locator(".side");
  const docs = page.locator(".doc-open");
  const primary = side.locator(".btn-primary:visible").first();
  const act = label => side.getByText(label, { exact: true }).first().click();
  const range = side.locator('input[type="range"]:visible').first();
  const pair = [file("A.png"), file("B.png")];
  async function load(cmd, files = pair) {
    await page.goto(studioUrl() + "?tool=" + cmd);
    await page.locator(".workspace > input[type=file]").setInputFiles(files);
    await docs.nth(files.length - 1).waitFor();
    await page.locator('.tool.active[data-cmd="' + cmd + '"]').first().waitFor({ state: "attached" });
  }
  async function save(expected, action = () => primary.click()) {
    const [d] = await Promise.all([page.waitForEvent("download"), action()]);
    try {
      assert.equal(d.suggestedFilename(), expected);
      return await readFile(await d.path());
    } finally {
      await d.delete();
    }
  }

  await load("convert");
  const name = side.getByLabel("另存为");
  await act("PNG");
  await name.fill("夏日.2026.png");
  await docs.last().click();
  assert.equal(await name.inputValue(), "");
  await docs.first().click();
  assert.equal(await name.inputValue(), "夏日.2026.png");
  assert.equal((await save("夏日.2026.png")).readUInt32BE(0), 0x89504e47);
  await act("JPG");
  assert.equal((await save("夏日.2026.jpg")).readUInt16BE(0), 0xffd8);

  await load("adjust", [...pair, file("C.png")]);
  await range.press("PageUp");
  const changed = await range.inputValue();
  assert.notEqual(changed, "100");
  await page.keyboard.press("Control+z");
  assert.equal(await range.inputValue(), "100");
  await page.locator('.status-line [aria-label="重做"]').click();
  assert.equal(await range.inputValue(), changed);
  await tool("batch");
  await act("PNG");
  await act("奇数");
  await side.getByLabel("统一编号前缀").fill("样张");
  await page.locator('.status-line [aria-label="撤销"]').click();
  assert.deepEqual(zipEntries(await save("样张-batch.zip")).map(e => e.name), ["样张-001.png", "样张-002.png"]);
  await tool("topdf");
  await act("偶数");
  await act("A4");
  await side.getByLabel("PDF 文件名", { exact: true }).fill("节选");
  await page.locator('.status-line [aria-label="重做"]').click();
  const pdf = await save("节选.pdf");
  assert.equal(pdf.toString("latin1").match(/\/Type\s*\/Page\b/g)?.length, 1);
  assert.match(await side.locator(".export-summary").innerText(), /1 页 · A4/);

  await load("aberration");
  await act("很强");
  assert.equal(await range.inputValue(), "70");
  await act("PNG");
  const effect = await save("A-ca.png");
  assert.equal(effect.readUInt32BE(0), 0x89504e47);
  await docs.last().click();
  assert.equal(await range.inputValue(), "0");
  await docs.first().click();
  assert.equal(await range.inputValue(), "70");

  for (const cmd of ["lumamask", "collage", "barcode"]) {
    await load(cmd);
    if (cmd === "lumamask") {
      await act("抬暗部");
      assert.equal(await range.inputValue(), "100");
    }
    if (cmd === "barcode") {
      await side.locator("textarea").fill("ABC-1234");
      await act("只出条码");
    }
    await act("PNG");
    const dimensions = await side.locator(".stats").innerText();
    // 在同一个浏览器任务中点导出、换格式、换图，保证编码回调还没执行。
    const data = await save("A-" + cmd + ".png", () => primary.evaluate(b => {
      b.click();
      [...document.querySelectorAll(".side button")].find(n => n.textContent === "JPG").click();
      document.querySelectorAll(".doc-open")[1].click();
    }));
    assert.equal(data.readUInt32BE(0), 0x89504e47);
    if (cmd === "barcode") {
      assert.ok(dimensions.includes(data.readUInt32BE(16) + " × " + data.readUInt32BE(20) + "px"));
    }
  }
  const transparent = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 216;
    canvas.height = 144;
    const g = canvas.getContext("2d");
    g.fillStyle = "#e45468";
    g.fillRect(0, 0, 216, 144);
    g.clearRect(201, 0, 15, 16);
    return canvas.toDataURL().split(",")[1];
  });
  await load("stegano", [{ ...file("test.png"), buffer: Buffer.from(transparent, "base64") }]);
  await side.locator('input[type="text"]').fill("Studio 2026");
  const buffer = await save("test-stegano.png");
  await load("stegano", [{ ...file("回读.png"), buffer }]);
  await act("从原图读一遍");
  assert.match(await side.locator(".stats").innerText(), /Studio 2026/);
  console.log("切图和切格式、批量撤销、PDF 重做、色差、蒙版预设、条码尺寸和透明 PNG 水印回读通过");
}

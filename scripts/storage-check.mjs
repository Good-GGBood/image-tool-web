// node scripts/storage-check.mjs [port]。使用临时上下文中的真实 IndexedDB。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { launchBrowser, studioUrl } from "./browser.mjs";

const browser = await launchBrowser();
const url = studioUrl() + "?tool=watermark";
const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1280, height: 800 } });
const page = await context.newPage();
const errors = [];
page.on("pageerror", e => errors.push(e.message));
page.setDefaultTimeout(6000);
const badge = page.locator(".badge-local");
const settings = page.locator(".storage-settings");
const toggle = settings.getByRole("checkbox");
const mark = page.locator(".side input[type=text]").first();
const close = () => page.keyboard.press("Escape");
const side = page.locator(".side");
const tool = async (cmd, label) => {
  await page.keyboard.press("Control+k");
  await page.locator(".fz-input").fill(cmd);
  await page.locator('.fz-row[data-cmd="' + cmd + '"]').click();
  await page.locator(".side-title").filter({ hasText: label }).waitFor();
};
const act = text => side.getByText(text, { exact: true }).click();
const savedPresets = () => page.evaluate(() => JSON.parse(localStorage.getItem("image-tool.presets"))?.presets ?? []);
const importBackup = buffer => side.locator('input[type="file"]').setInputFiles({
  name: "预设.json", mimeType: "application/json", buffer,
});
const toast = pattern => page.locator(".toast").filter({ hasText: pattern }).last().waitFor();
const readMark = () => new Promise((resolve, reject) => {
  const req = indexedDB.open("imgtool");
  req.onerror = () => reject(req.error);
  req.onsuccess = () => {
    const db = req.result;
    const get = db.transaction("workspace").objectStore("workspace").get("last");
    get.onsuccess = () => resolve(get.result?.recipe.state.watermark.text ?? null);
    get.onerror = () => reject(get.error);
    db.close();
  };
});

async function expectSaved(text) {
  const end = Date.now() + 5000;
  while (Date.now() < end) {
    if (await page.evaluate(readMark) === text) return;
    await delay(60);
  }
  assert.equal(await page.evaluate(readMark), text);
}

try {
  await page.goto(url);
  await page.locator(".sample").first().click();
  await page.locator(".doc-open").waitFor();
  await mark.fill("保存这份");
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await expectSaved("保存这份");
  await page.reload();
  await page.locator(".rb-go").click();
  await page.waitForFunction(() => document.querySelector(".side input[type=text]")?.value === "保存这份");
  await badge.click();
  await toggle.uncheck();
  await close();
  await mark.fill("不保存这份");
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  assert.equal(await page.evaluate(readMark), "保存这份");
  await page.reload();
  await page.locator(".rb-go").click();
  await page.waitForFunction(() => document.querySelector(".side input[type=text]")?.value === "保存这份");
  await page.setViewportSize({ width: 320, height: 680 });
  await badge.click();
  assert.equal(await toggle.isChecked(), false);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  page.once("dialog", d => d.dismiss());
  await settings.getByText("删除本机存档").click();
  assert.equal(await page.evaluate(readMark), "保存这份");
  page.once("dialog", d => d.accept());
  await settings.getByText("删除本机存档").click();
  await settings.getByText("本机存档已清除。").waitFor();
  assert.equal(await page.evaluate(readMark), null);
  await close();
  assert.equal(await mark.inputValue(), "保存这份");
  await mark.fill("关闭状态");
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  assert.equal(await page.evaluate(readMark), null);
  await badge.click();
  await toggle.check();
  await close();
  await mark.fill("再次保存");
  await expectSaved("再次保存");
  // 用不完整的旧快照模拟升级后丢失字段。失败后仍能正常继续编辑。
  await page.evaluate(() => new Promise((resolve, reject) => {
    const req = indexedDB.open("imgtool");
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction("workspace", "readwrite");
      const store = tx.objectStore("workspace");
      const get = store.get("last");
      get.onsuccess = () => {
        const saved = get.result;
        delete saved.recipe.state.stamp;
        store.put(saved, "last");
      };
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  }));
  await page.reload();
  await page.locator(".rb-go").click();
  await page.getByText(/存档不完整/).waitFor();
  assert.equal(await page.locator(".doc-open").count(), 0);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator(".sample").first().click();
  await page.locator(".doc-open").waitFor();
  await mark.fill("新编辑");
  await expectSaved("新编辑");
  // 只用通道混合也应能保存。真实预设要能经过另一套配方覆盖再恢复。
  await mark.blur();
  await tool("channel", "通道混合");
  await act("换红蓝");
  await tool("preset", "预设");
  await side.getByPlaceholder("给这套参数起个名字").fill("换色");
  await act("存下当前参数");
  const swap = [[0, 0, 100], [0, 100, 0], [100, 0, 0]];
  assert.deepEqual((await savedPresets())[0].effects.channel.matrix, swap);
  await tool("mono", "黑白");
  await act("红滤镜");
  await tool("preset", "预设");
  await side.getByPlaceholder("给这套参数起个名字").fill("换色和黑白");
  await act("存下当前参数");
  assert.equal((await savedPresets())[0].effects.mono.channels.red, 180);
  await act("清爽通透");
  await act("换色和黑白");
  await tool("channel", "通道混合");
  assert.deepEqual(await side.locator(".chan-num").evaluateAll(inputs => inputs.map(el => +el.value)), swap.flat());
  await tool("mono", "黑白");
  assert.deepEqual(await side.locator('input[type="range"]').evaluateAll(inputs => inputs.slice(0, 6).map(el => +el.value)),
    [180, 130, 60, 40, 30, 90]);
  console.log("预设保存、套用及再次打开面板的通道矩阵和黑白六色数值均通过");
  await tool("preset", "预设");
  const exported = page.waitForEvent("download");
  await act("导出预设文件");
  const backup = await readFile(await (await exported).path());
  const original = await savedPresets();
  assert.deepEqual(JSON.parse(backup.toString()).presets, original);
  await importBackup(backup);
  await toast("跳过重复 2 条");
  assert.deepEqual(await savedPresets(), original);
  const remove = page.getByRole("button", { name: "删掉 换色", exact: true });
  await remove.click();
  assert.equal((await savedPresets()).length, 1);
  await act("撤销删除");
  assert.deepEqual(await savedPresets(), original);
  await remove.click();
  const left = await savedPresets();
  await page.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "image-tool.presets") throw new DOMException("full", "QuotaExceededError");
      return set.call(this, key, value);
    };
    window.restorePresetWrites = () => { Storage.prototype.setItem = set; };
  });
  await page.locator(".preset-del").click();
  await toast("未能写入本机预设");
  assert.equal(await page.locator(".preset-del").count(), 1);
  await importBackup(backup);
  await page.waitForFunction(() => Array.from(document.querySelectorAll(".toast"))
    .filter(el => el.textContent.includes("未能写入本机预设")).length === 2);
  assert.equal(await page.locator(".preset-del").count(), 1);
  const name = side.getByPlaceholder("给这套参数起个名字");
  await name.fill("失败后还在");
  await act("存下当前参数");
  assert.equal(await name.inputValue(), "失败后还在");
  assert.deepEqual(await savedPresets(), left);
  await page.evaluate(() => window.restorePresetWrites());
  await importBackup(backup);
  await toast("导入 1 条，跳过重复 1 条");
  assert.deepEqual((await savedPresets()).map(p => p.effects), original.map(p => p.effects));
  await importBackup(Buffer.alloc(1024 * 1024 + 1));
  await toast("预设文件超过");
  await importBackup(Buffer.from('{"v":999,"presets":[]}'));
  await toast("暂不支持");
  // 与另一个标签共享存储，外部修改会同步，并清除可能覆盖新条目的撤销操作。
  const sibling = await context.newPage();
  await sibling.goto(studioUrl());
  await sibling.evaluate(presets => localStorage.setItem("image-tool.presets", JSON.stringify({ v: 1, presets })),
    [{ ...original[0], name: "另一个页面" }, { ...original[0], name: "相同编号" }]);
  await sibling.close();
  await side.getByText("另一个页面", { exact: true }).waitFor();
  await page.getByRole("button", { name: "删掉 相同编号" }).click();
  assert.deepEqual((await savedPresets()).map(p => p.name), ["另一个页面"]);
  await page.evaluate(() => {
    const text = File.prototype.text;
    File.prototype.text = function () {
      return new Promise(resolve => {
        window.completeRead = () => { File.prototype.text = text; resolve(text.call(this)); };
      });
    };
  });
  await importBackup(backup);
  await page.waitForFunction(() => Boolean(window.completeRead));
  await tool("mono", "黑白");
  await page.evaluate(() => window.completeRead());
  await tool("preset", "预设");
  assert.deepEqual((await savedPresets()).map(p => p.name), ["另一个页面"]);
  const damage = JSON.stringify({ v: 1, presets: [null, original[0]] });
  await page.evaluate(raw => localStorage.setItem("image-tool.presets", raw), damage);
  await page.locator(".preset-del").click();
  await toast("无效或超限条目");
  assert.equal(await page.evaluate(() => localStorage.getItem("image-tool.presets")), damage);
  const rawFile = page.waitForEvent("download");
  await act("备份含异常条目的原文件");
  assert.equal(await readFile(await (await rawFile).path(), "utf8"), damage);
  await act("确认备份已保存，仅保留可用的 1 条");
  assert.deepEqual(await savedPresets(), [original[0]]);
  await page.evaluate(() => localStorage.setItem("image-tool.presets", '{"v":222,"presets":[]}'));
  await page.locator(".preset-del").click();
  await toast("无法读取本机预设");
  assert.equal(await page.evaluate(() => localStorage.getItem("image-tool.presets")), '{"v":222,"presets":[]}');
  assert.equal(await side.getByText("备份含异常条目的原文件").isVisible(), false);
  console.log("预设备份、导入去重、撤销删除、写入失败、外部修改、重复编号和延迟读取均通过");
  assert.deepEqual(errors, []);
  console.log("存档、刷新恢复、暂停、取消删除、删除、窄屏和恢复写入均通过");
} finally {
  await browser.close();
}

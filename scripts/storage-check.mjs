// node scripts/storage-check.mjs [port]。使用临时上下文中的真实 IndexedDB。
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { launchBrowser, studioUrl } from "./browser.mjs";

const browser = await launchBrowser();
const url = studioUrl() + "?tool=watermark";
const page = await browser.newPage({ serviceWorkers: "block", viewport: { width: 1280, height: 800 } });
const errors = [];
page.on("pageerror", e => errors.push(e.message));
page.setDefaultTimeout(6000);
const badge = page.locator(".badge-local");
const settings = page.locator(".storage-settings");
const toggle = settings.getByRole("checkbox");
const mark = page.locator(".side input[type=text]").first();
const close = () => page.keyboard.press("Escape");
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
  assert.deepEqual(errors, []);
  console.log("存档、刷新恢复、暂停、取消删除、删除、窄屏和恢复写入均通过");
} finally {
  await browser.close();
}

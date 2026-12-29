// 在生产预览服务器上执行 node scripts/offline-check.mjs 5261 [/image-tool-web/] [构建目录]
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { launchBrowser, studioUrl } from "./browser.mjs";

const root = new URL(process.argv[3] || "/", studioUrl());
assert.equal(root.origin, new URL(studioUrl()).origin);
assert.ok(root.pathname.endsWith("/"), "子路径需以 / 结尾");
const browser = await launchBrowser();
const context = await browser.newContext();
const page = await context.newPage();
const errors = [];
page.on("pageerror", error => errors.push(error.message));
page.setDefaultTimeout(12000);
try {
  await page.goto(root.href + "robots.txt");
  const prefix = "imgtool:" + encodeURIComponent(root.pathname) + ":";
  const other = "imgtool:%2Fneighbor%2F:test";
  await page.evaluate(async names => {
    for (const name of names) await caches.open(name);
  }, [other, prefix + "old", "imgtool-v11"]);
  await page.goto(root.href);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30000 });
  const snapshot = await page.evaluate(async prefix => {
    const { scope } = await navigator.serviceWorker.ready;
    const cacheNames = await caches.keys();
    const cache = await caches.open(cacheNames.find(name => name.startsWith(prefix)));
    const urls = (await cache.keys()).map(request => request.url);
    const manifestUrl = document.querySelector('link[rel="manifest"]').href;
    const manifest = await (await fetch(manifestUrl)).json();
    const launch = [manifest.start_url, manifest.scope, ...manifest.shortcuts.map(item => item.url),
      ...manifest.icons.map(item => item.src)].map(path => new URL(path, manifestUrl).href);
    return { scope, urls, launch, cacheNames };
  }, prefix);
  assert.equal(snapshot.scope, root.href);
  assert.ok(snapshot.cacheNames.includes(other));
  assert.ok(!snapshot.cacheNames.includes(prefix + "old"));
  assert.equal(snapshot.cacheNames.includes("imgtool-v11"), root.pathname !== "/");
  assert.ok([...snapshot.launch, ...snapshot.urls].every(url => url.startsWith(root.href)));
  const assets = (await readdir(join(process.argv[4] || "dist", "assets"))).filter(file => !file.endsWith(".map"));
  assert.ok(assets.length > 0, "缺少可供核对的构建资源");
  assert.deepEqual(assets.filter(file => !snapshot.urls.includes(root.href + "assets/" + file)), []);
  console.log(root.pathname, "已缓存全部", assets.length, "个构建资源");

  // 清理浏览器的 HTTP 缓存，保留 Service Worker 的 Cache Storage。
  const session = await context.newCDPSession(page);
  await session.send("Network.clearBrowserCache");
  await context.setOffline(true);
  await page.goto(root.href + "?tool=crop");
  await page.locator(".side-title").filter({ hasText: "裁剪" }).waitFor();
  await page.locator(".sample").first().click();
  await page.locator(".doc-open").waitFor();
  const buffer = Buffer.from(await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 56;
    c.height = 28;
    c.getContext("2d").fillRect(1, 2, 30, 20);
    return c.toDataURL().split(",")[1];
  }), "base64");
  await page.goto(root.href + "index.html?tool=jpeg");
  await page.locator(".workspace > input[type=file]").setInputFiles({ name: "offline.png", mimeType: "image/png", buffer });
  await page.locator("button.png-row").nth(3).waitFor();
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: /按质量 75 下载/ }).click();
  const data = await readFile(await (await pending).path());
  assert.equal(data.toString("hex", 0, 3), "ffd8ff");
  assert.deepEqual(errors, []);
  console.log("断网直达、示例图、mozjpeg WASM 和真实 JPEG 导出均通过");
} finally {
  await browser.close();
}

// 在生产预览上测量浏览器实际请求的 JS。排除 Service Worker 预缓存、图片、样式和源码映射。
import assert from "node:assert/strict";
import { launchBrowser, studioUrl } from "./browser.mjs";

const browser = await launchBrowser();
const page = await browser.newPage({ serviceWorkers: "block" });
page.setDefaultTimeout(8000);
const errors = [];
page.on("pageerror", error => errors.push(error.message));
page.on("requestfailed", req => errors.push(req.url()));
const input = page.locator(".workspace > input[type=file]");
const docs = page.locator(".doc-open");
const modules = () => page.evaluate(() => performance.getEntriesByType("resource")
  .filter(item => new URL(item.name).pathname.endsWith(".js"))
  .map(item => ({ file: new URL(item.name).pathname.split("/").pop(), bytes: item.decodedBodySize })));
function report(name, scripts) {
  console.log(name, scripts.length, "个 JS，共", scripts.reduce((n, item) => n + item.bytes, 0), "字节");
}
try {
  await page.goto(studioUrl(), { waitUntil: "networkidle" });
  await page.locator(".side-title", { hasText: "图片概览" }).waitFor({ state: "attached" });
  const start = await modules();
  const isEffects = s => /^(editor|effects)-.+\.js$/.test(s.file);
  assert.ok(start.some(s => /^studio-/.test(s.file)), "请先构建生产版");
  assert.ok(!start.some(isEffects), "编辑模块在未开始编辑时提前执行了");
  assert.ok(!start.some(s => /^(edit|layout)-.+\.js$/.test(s.file)));
  assert.equal(await page.locator("[data-ribbon-tab]:not(.active) .tool").count(), 0);
  assert.equal(await page.locator("[data-ribbon-tab].active .tool:not(:has(svg))").count(), 0);
  report("空工作台", start);

  const sample = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 20;
    c.height = 10;
    c.getContext("2d").fillRect(0, 0, 20, 10);
    return c.toDataURL().split(",")[1];
  });
  const file = { name: "startup.png", mimeType: "image/png", buffer: Buffer.from(sample, "base64") };
  await input.setInputFiles(file);
  await docs.first().waitFor();
  await page.locator(".file-title", { hasText: file.name }).waitFor();
  const after = await modules();
  const added = after.filter(s => !start.some(initial => initial.file === s.file));
  report("首次导图新增", added);
  assert.equal(added.filter(isEffects).length, 2, "缺少编辑模块或出现重复加载");
  assert.ok(added.length < 10, "首次导图加载了过多独立脚本");
  await input.setInputFiles(file);
  await docs.nth(1).waitFor();
  assert.equal((await modules()).filter(isEffects).length, 2);
  assert.deepEqual(errors, []);
  console.log("首页按需加载和重复导入通过");
} finally {
  await browser.close();
}

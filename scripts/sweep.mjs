// 生产预览或开发服务器启动后执行 npm run sweep -- 5173。
import assert from "node:assert/strict";
import { launchBrowser, studioUrl } from "./browser.mjs";

const url = studioUrl();
const browser = await launchBrowser();
try {
  for (const width of [1440, 320]) {
    const errors = [];
    const page = await browser.newPage({
      viewport: { width, height: 850 }, serviceWorkers: "block",
    });
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
    await page.goto(url, { waitUntil: "networkidle" });

    // 桌面测空状态，窄屏用两份合成图片，避免依赖本机照片。
    if (width === 320) {
      const data = await page.evaluate(() => {
        const c = document.createElement("canvas");
        c.width = 150;
        c.height = 90;
        const ctx = c.getContext("2d");
        ctx.fillStyle = "#05bd94";
        ctx.fillRect(0, 0, 150, 90);
        ctx.fillStyle = "#f66";
        ctx.fillRect(31, 11, 45, 64);
        return c.toDataURL().split(",")[1];
      });
      const files = [0, 1].map(i => ({
        name: "很长的图片文件名_abcdefghijklmnopqrstuvwxyz0123456789-" + i + ".png",
        mimeType: "image/png", buffer: Buffer.from(data, "base64"),
      }));
      await page.locator(".workspace > input[type=file]").setInputFiles(files);
      await page.waitForSelector(".doc-row");
    }
    const report = await page.evaluate(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      const seen = new Set();
      const failed = [];
      const side = document.querySelector(".side");
      for (const tab of document.querySelectorAll(".rb-tab")) {
        tab.click();
        for (const b of document.querySelectorAll("[data-ribbon-tab].active .tool")) {
          const cmd = b.dataset.cmd;
          if (seen.has(cmd) || cmd === "open" || cmd === "clear") continue;
          seen.add(cmd);
          b.click();
          for (let i = 0; i < 120; i++) {
            await wait(15);
            if (b.classList.contains("active")) break;
          }
          const title = side.querySelector(".side-title").textContent;
          if (!b.classList.contains("active") || !title || /载入失败|undefined|NaN/.test(title)) {
            failed.push({ cmd, title });
          }
          if (!b.querySelector("svg")) failed.push({ cmd, error: "missing icon" });
          for (const input of side.querySelectorAll('input[type="range"]')) {
            if (!input.getClientRects().length) continue;
            if (!input.labels.length && !input.getAttribute("aria-label")?.trim() &&
                !input.getAttribute("aria-labelledby") && !input.title) {
              failed.push({ cmd, error: "滑杆缺少可访问名称" });
            }
          }
          const broken = side.innerText.match(/\[object Object\]|\b(?:NaN|undefined|Infinity)\b/);
          if (broken) failed.push({ cmd, error: "面板含无效文本 " + broken[0] });
          if (side.scrollWidth > side.clientWidth + 2) failed.push({ cmd, error: "panel overflow" });
        }
      }
      return { count: seen.size, failed, width: document.documentElement.scrollWidth };
    });
    console.log({ ...report, errors });
    assert.equal(report.count, 226);
    assert.equal(report.width, width);
    assert.deepEqual(report.failed, []);
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser.close();
}

// node scripts/studio-check.mjs [port]，需 playwright-core 和本机 Chrome。
// 独立无痕上下文；合成条纹而非读取用户的图片，检查下载文件而非只看画布。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { launchBrowser, studioUrl } from "./browser.mjs";

const url = studioUrl();
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
const errors = [];
page.on("pageerror", e => errors.push(e.message));
page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
page.setDefaultTimeout(7000);
const click = selector => page.locator(selector).click();
const title = text => page.locator(".side-title").filter({ hasText: text }).waitFor();
const act = text => page.locator(".side").getByText(text, { exact: true }).click();
const tool = async (cmd) => {
  await page.keyboard.press("Control+k");
  await page.locator(".fz-input").fill(cmd);
  await click('.fz-row[data-cmd="' + cmd + '"]');
  await page.waitForFunction(() => !document.querySelector(".side-title").textContent.includes("载入"));
};
const fileInput = page.locator(".workspace > input[type=file]");
const strip = page.locator(".doc-list .doc-open");
async function exportedPixels(x, y) {
  // 首次大图编码和浏览器下载可能慢于一般交互。只给下载单独的等待时间，
  // 点击仍受面板的短超时约束，两者的失败都交给外层处理。
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 30000 }),
    click(".side .btn-primary"),
  ]);
  const data = readFileSync(await download.path()).toString("base64");
  await download.delete();
  return page.evaluate(async ([b64, x, y]) => {
    const img = new Image();
    img.src = "data:image/png;base64," + b64;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    const line = (x,y) => Array.from(g.getImageData(x,y,100,1).data).filter((_,i) => i % 4 === 0);
    const pixels = line(x,y);
    return {
      width: c.width, height: c.height, max: Math.max(...pixels),
      changes: pixels.filter((v,i) => i && v !== pixels[i-1]).length,
      outside: Math.max(...line(10,10)),
    };
  }, [data, x, y]);
}

try {
  await page.goto(url + "?tool=crop", { waitUntil: "networkidle" });
  assert.ok(await page.getByText("水平翻转", { exact: true }).isDisabled());
  const input = page.locator(".fz-input");
  const first = page.locator(".fz-row").first();
  await page.locator(".fz-btn").focus();
  await page.keyboard.press("Control+k");
  for (const [query, expected] of [
    ["九宫格", "split"], ["去定位", "metastrip"], ["ＴＯＰＤＦ", "topdf"],
    ["tú piàn yā suō", "compress"], ["qt", "split"], ["tiao se", "adjust"],
  ]) {
    await input.fill(query);
    assert.equal(await first.getAttribute("data-cmd"), expected, query);
    assert.equal(await first.locator(".fz-hit").count(), 0, query);
  }
  await input.fill("图");
  await page.keyboard.press("ArrowDown");
  assert.equal(await input.getAttribute("aria-activedescendant"), "result-1");
  await page.keyboard.press("ArrowUp");
  assert.equal(await input.getAttribute("aria-activedescendant"), "result-0");
  await input.fill("没有这个功能");
  assert.equal(await input.getAttribute("aria-activedescendant"), null);
  assert.ok(await page.locator(".fz-empty").isVisible());
  await page.keyboard.press("Escape");
  assert.ok(await page.locator(".fz-btn:focus").count());
  await page.setViewportSize({ width: 320, height: 600 });
  await page.keyboard.press("/");
  await input.fill("图");
  assert.ok(await page.locator(".fz-list").evaluate(el => el.scrollWidth <= el.clientWidth));
  await input.fill("去定位");
  assert.match(await first.locator(".fz-where").innerText(), /去定位/);
  await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  assert.ok(await input.isVisible(), "输入法确认候选词时不应打开工具");
  await page.keyboard.press("Enter");
  await title("隐私体检");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.keyboard.press("Control+k");
  assert.equal(await first.getAttribute("data-cmd"), "metastrip");
  await input.fill("裁剪");
  assert.equal(await first.locator(".fz-hit").count(), 2);
  await page.keyboard.press("Enter");
  await title("裁剪");
  console.log("工具搜索的全拼、常用说法、键盘、输入法、最近使用与窄屏通过");
  const buffer = Buffer.from(await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 2400;
    c.height = 1200;
    const g = c.getContext("2d");
    for (let x = 0; x < c.width; x++) {
      g.fillStyle = x % 2 ? "#333" : "#fff";
      g.fillRect(x, 0, 1, c.height);
    }
    return c.toDataURL().split(",")[1];
  }), "base64");
  await fileInput.setInputFiles(["A.png", "B.png", "C.png"].map(name => ({ name, mimeType: "image/png", buffer })));
  await strip.nth(2).waitFor();
  await tool("redact");
  await title("打码");
  const layer = page.locator(".redact-layer");
  const box = await layer.boundingBox();
  const drag = async (x, y, w, h) => {
    await page.mouse.move(box.x + x*box.width, box.y + y*box.height);
    await page.mouse.down();
    await page.mouse.move(box.x + (x+w)*box.width, box.y + (y+h)*box.height, { steps: 4 });
    await page.mouse.up();
  };
  await drag(.46, .14, .42, .58);
  const mosaic = await exportedPixels(1720,600);
  assert.ok(mosaic.changes < 15 && mosaic.outside === 255, JSON.stringify(mosaic));
  await act("纯黑遮挡");
  const solid = await exportedPixels(1720,600);
  assert.deepEqual(solid, { width: 2400, height: 1200, max: 0, changes: 0, outside: 255 });
  console.log("PNG", { mosaic, solid });
  await click(".compare-btn");
  assert.ok(await layer.isHidden());
  const comparison = page.getByRole("slider", { name: "原图显示比例" });
  assert.equal(await comparison.getAttribute("aria-valuenow"), "50");
  const panes = await comparison.evaluate(node => {
    const panels = [...node.parentElement.querySelectorAll("canvas.preview-grid")];
    window.previewWrites = 0;
    return panels.map(c => {
      const ctx = c.getContext("2d");
      for (const key of ["drawImage", "putImageData", "clearRect"]) {
        const fn = ctx[key];
        ctx[key] = function (...args) {
          window.previewWrites++;
          return fn.apply(this, args);
        };
      }
      return ctx.getImageData(Math.round(c.width * .66), Math.round(c.height / 2), 1, 1).data[0];
    });
  });
  assert.ok(panes.length === 2 && panes[0] === 0 && panes[1] > 0, JSON.stringify(panes));
  await page.keyboard.press("Home");
  await page.keyboard.press("PageUp");
  await page.keyboard.press("ArrowRight");
  assert.equal(await comparison.getAttribute("aria-valuetext"), "原图 11%，处理后 89%");
  await page.keyboard.press("Delete");
  await drag(.1, .4, .72, 0);
  assert.ok(Math.abs(Number(await comparison.getAttribute("aria-valuenow")) - 82) < 1);
  await comparison.dblclick({ position: { x: 60, y: 32 } });
  assert.equal(await comparison.getAttribute("aria-valuenow"), "50");
  assert.equal(await page.evaluate(() => window.previewWrites), 0, "拖动分界线不应重算或重绘任何一侧");
  await page.keyboard.press("Escape");
  assert.ok(await page.locator(".compare-btn").evaluate(b => b === document.activeElement));
  assert.equal(await page.locator(".comparison canvas").evaluate(c => c.width * c.height), 0);
  assert.ok(await layer.isVisible());
  assert.equal(await page.locator(".redact-box").count(), 1);
  await tool("crop");
  await click(".compare-btn");
  await act("顺时针 90°");
  assert.ok(await page.locator(".crop-layer").isHidden());
  assert.deepEqual(await comparison.locator("canvas").evaluate(c => [c.width, c.height]), [800, 1600]);
  await click(".compare-btn");
  assert.ok(await page.locator(".crop-layer").isVisible());
  const rotated = await exportedPixels(500,1720);
  assert.deepEqual(rotated, { width: 1200, height: 2400, max: 0, changes: 0, outside: 255 });
  await act("1:1");
  const rect = await page.locator(".crop-rect").boundingBox();
  assert.ok(Math.abs(rect.width - rect.height) < 2);
  await act("整张图");
  await act("逆时针 90°");
  await tool("redact");
  assert.equal(await page.locator(".redact-box").count(), 1);
  await page.keyboard.press("Control+k");
  await page.locator(".fz-input").fill("123");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".redact-box").count(), 1);
  await tool("watermark");
  const mark = page.locator(".side input[type=text]").first();
  await mark.fill("A only");
  await strip.nth(1).click();
  assert.equal(await mark.inputValue(), "");
  await strip.first().click();
  assert.equal(await mark.inputValue(), "A only");
  const steps = await page.locator(".sb-hist").textContent();
  await page.locator(".doc-list .doc-del").nth(2).click();
  assert.equal(await page.locator(".sb-hist").textContent(), steps);
  await click('[aria-label="撤销"]');
  assert.equal(await mark.inputValue(), "");
  await click('[aria-label="重做"]');
  assert.equal(await mark.inputValue(), "A only");
  await tool("copyedit");
  await click(".side .btn-primary");
  await strip.nth(1).click();
  await tool("watermark");
  assert.equal(await mark.inputValue(), "A only");
  await tool("stitch");
  await page.locator(".batch-row").first().locator('[title="往后挪"]').click();
  await tool("copyedit");
  await act("撤掉上次套的");
  await tool("watermark");
  assert.equal(await mark.inputValue(), "");
  await strip.nth(1).click();
  assert.equal(await mark.inputValue(), "A only");
  await tool("redact");
  assert.equal(await page.locator(".redact-box").count(), 1);
  console.log("Multi-photo isolation, reorder, undo/redo, pinning input focus: OK");
  // 第二张已有纯黑框。从第一张复制参数时先跳过位置，再合并新的打码框。
  await strip.first().click();
  await tool("copyedit");
  const geometry = page.getByLabel(/连裁剪框、打码框一起套/);
  const preserve = page.getByLabel("保留目标图原有的打码框");
  assert.ok(await preserve.isChecked());
  await geometry.uncheck();
  assert.ok(await preserve.isDisabled());
  await click(".side .btn-primary");
  await strip.nth(1).click();
  await tool("redact");
  assert.equal(await page.locator(".redact-box").count(), 1);
  assert.equal((await exportedPixels(1720, 600)).max, 0);
  await strip.first().click();
  await layer.waitFor();
  await drag(.10, .18, .17, .46);
  await act("纯黑遮挡");
  await tool("copyedit");
  await preserve.uncheck();
  await page.getByText(/将覆盖 1 张目标图/).waitFor();
  await preserve.check();
  await click(".side .btn-primary");
  await click(".side .btn-primary");
  await strip.nth(1).click();
  await tool("redact");
  assert.equal(await page.locator(".redact-box").count(), 2);
  assert.equal((await exportedPixels(1720, 600)).max, 0);
  assert.equal((await exportedPixels(345, 600)).max, 0);
  console.log("目标图原有黑框保留、合并和重复套用去重通过，已检查导出 PNG 像素");
  await page.setViewportSize({width:375,height:810});
  await click(".rb-collapse");
  await click('[data-tab="home"]');
  await click('[data-ribbon-tab="home"] [data-pin="crop"]');
  await click(".nav-library");
  assert.equal(await page.locator(".is-pinned .tool[data-cmd=crop]").count(),1);
  await click(".is-pinned .tool[data-cmd=crop]");
  assert.ok(await page.locator(".tool-nav").isHidden());
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
  await click(".sb-hist");
  assert.ok(await page.locator(".hist-pop").isVisible());
  await click(".sb-hist");
  assert.ok(await page.locator(".hist-pop").isHidden());
  await page.locator(".doc-list .doc-del").last().click();
  await page.locator(".doc-list .doc-del").last().click();
  await page.locator(".dropzone").waitFor();
  assert.ok(await page.getByText("水平翻转", { exact: true }).isDisabled());
  assert.deepEqual(errors, []);
  console.log("Mobile drawer, pinning, history, empty crop: OK");
  await page.setViewportSize({ width: 1280, height: 800 });
  const mini = Buffer.from(await page.evaluate(() => document.createElement("canvas").toDataURL().split(",")[1]), "base64");
  await fileInput.setInputFiles(["甲.png", "乙.png", "丙.png"].map(name => ({ name, mimeType: "image/png", buffer: mini })));
  await strip.nth(2).waitFor();
  await tool("watermark");
  await mark.fill("源图文字");
  await strip.nth(2).click();
  await mark.fill("丙原来的文字");
  await strip.first().click();
  await tool("copyedit");
  await act("套用到选中的 2 张");
  await strip.nth(1).click();
  await tool("watermark");
  assert.equal(await mark.inputValue(), "源图文字");
  await mark.fill("乙刚加上的文字");
  await tool("copyedit");
  await act("撤掉上次套的");
  await tool("watermark");
  assert.equal(await mark.inputValue(), "乙刚加上的文字", "整批撤销不应直接丢弃套用后的编辑");
  await tool("copyedit");
  await act("撤掉上次套的");
  await act("只还原未再编辑的 1 张");
  await strip.nth(2).click();
  await tool("watermark");
  assert.equal(await mark.inputValue(), "丙原来的文字");
  await click('[aria-label="撤销"]');
  assert.equal(await mark.inputValue(), "");
  await strip.nth(1).click();
  assert.equal(await mark.inputValue(), "乙刚加上的文字");
  await click('[aria-label="撤销"]');
  assert.equal(await mark.inputValue(), "源图文字");
  await tool("copyedit");
  await act("撤掉上次套的");
  await act("保留现状");
  await click('[aria-label="重做"]');
  await tool("watermark");
  assert.equal(await mark.inputValue(), "乙刚加上的文字");
  await tool("copyedit");
  await act("撤掉上次套的");
  await act("放弃后续修改，还原 1 张");
  await tool("watermark");
  assert.equal(await mark.inputValue(), "");
  assert.deepEqual(errors, []);
  console.log("整批撤销保留后续编辑、只还原未改图片、恢复旧历史和明确放弃后续修改均通过");
  await mark.fill("乙图自有文字");
  await strip.first().click();
  await tool("channel");
  await act("换红蓝");
  await tool("copyedit");
  await act("仅调色预设");
  assert.ok(await geometry.isHidden());
  const third = page.locator('.ce-row[data-i="2"] input');
  await third.uncheck();
  await strip.nth(2).click();
  await strip.first().click();
  assert.ok(!(await third.isChecked()));
  assert.ok(await geometry.isHidden());
  await act("套用到选中的 1 张");
  await act("套用到选中的 1 张");
  await page.getByText("所选图片的调色参数已一致，无需重复套用").waitFor();
  await strip.nth(1).click();
  await tool("watermark");
  assert.equal(await mark.inputValue(), "乙图自有文字");
  await tool("channel");
  const red = page.locator(".side .chan-num").first();
  assert.equal(await red.inputValue(), "0");
  await strip.nth(2).click();
  assert.equal(await red.inputValue(), "100");
  await tool("copyedit");
  await act("撤掉上次套的");
  await strip.nth(1).click();
  await tool("channel");
  assert.equal(await red.inputValue(), "100");
  assert.deepEqual(errors, []);
  console.log("仅同步调色、保留水印和勾选、跳过相同图片、整批还原均通过");
} finally {
  if (errors.length) console.log(errors);
  await browser.close();
}

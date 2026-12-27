// 资源占用自检：反复进出全部工具，量三样东西——JS 堆、DOM 节点数、挂在 document / window 上的监听器数。
//
// 判据是「稳态增量」而不是「每轮平均」：头几轮会把还没进过内存的动态模块（jsqr、UPNG、各个 wasm）都装进来，
// 这一段是热身，不是泄漏。所以只看**最后三轮**的增量 —— 曲线收敛之后还在稳定地涨，那才是漏。
//
// 为什么是这三样：
//   堆 —— 泄漏最直观的表现，但噪声大（GC 时机、碎片），所以只看「每个循环的增量」并且取多次采样里的最小值；
//   节点 —— 面板 dispose 漏了 DOM 就会涨，这个信号很干净；
//   监听器 —— `ws.on(...)` 或 window.addEventListener 忘了摘，是最常见的泄漏源，数量只增不减就是漏。
//
// 用法（项目根目录，dev server 已起）：
//   node scripts/memory-check.mjs 5173
//   node scripts/memory-check.mjs 5173 --rounds 6 --budget-kb 6000

import { launchBrowser, studioUrl } from "./browser.mjs";

const argv = process.argv.slice(3);
const argOf = (name, fallback) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? Number(argv[i + 1]) : fallback;
};
const ROUNDS = argOf("--rounds", 6);
const BUDGET_KB = argOf("--budget-kb", 2000);
const errs = [];
const browser = await launchBrowser();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
page.on("pageerror", (e) => errs.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (m.type() === "error") errs.push(`console: ${m.text()}`);
});

const cdp = await ctx.newCDPSession(page);
await cdp.send("HeapProfiler.enable");

/** 采三次、每次先强制 GC 再读，取最小值 —— 噪声只会把数字抬上去 */
async function sample() {
  let best = Infinity;
  let nodes = 0;
  let docListeners = 0;
  let winListeners = 0;
  for (let i = 0; i < 3; i += 1) {
    await cdp.send("HeapProfiler.collectGarbage");
    await page.waitForTimeout(90);
    const used = await cdp.send("Runtime.getHeapUsage");
    best = Math.min(best, Math.round(used.usedSize / 1024));
    if (i === 0) {
      const info = await page.evaluate(() => ({
        nodes: document.getElementsByTagName("*").length,
      }));
      nodes = info.nodes;
      for (const expr of ["document", "window"]) {
        const { result } = await cdp.send("Runtime.evaluate", { expression: expr });
        const { listeners } = await cdp.send("DOMDebugger.getEventListeners", { objectId: result.objectId });
        if (expr === "document") docListeners = listeners.length;
        else winListeners = listeners.length;
      }
    }
  }
  return { kb: best, nodes, docListeners, winListeners };
}

await page.goto(studioUrl(), { waitUntil: "networkidle" });
await page.waitForTimeout(700);

const load = await page.evaluate(() => {
  const nav = performance.getEntriesByType("navigation")[0] || {};
  let js = 0;
  let wasm = 0;
  const res = performance.getEntriesByType("resource");
  for (const r of res) {
    const n = r.name.split("/").pop() || "";
    const size = r.transferSize || r.encodedBodySize || 0;
    if (n.endsWith(".wasm")) wasm += size;
    else if (/\.(js|css)$/.test(n)) js += size;
  }
  return {
    domContentLoaded: Math.round(nav.domContentLoadedEventEnd || 0),
    load: Math.round(nav.loadEventEnd || 0),
    resources: res.length,
    kb: Math.round(js / 1024),
    wasmKb: Math.round(wasm / 1024),
  };
});

/** 一遍：把三个 tab 的所有工具都点开。单个按钮点失败不算整轮失败 —— 巡测负责查那个。 */
const cycle = () =>
  page.evaluate(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    let opened = 0;
    const seen = new Set(["open", "clear"]);
    for (const tab of [...document.querySelectorAll(".rb-tab")]) {
      tab.click();
      await wait(20);
      for (const btn of [...document.querySelectorAll("[data-ribbon-tab].active .tool")]) {
        if (seen.has(btn.dataset.cmd)) continue;
        seen.add(btn.dataset.cmd);
        try {
          btn.click();
          opened += 1;
        } catch {
          // 面板切换时 ribbon 可能正在重建，这一下点空很正常
        }
        await wait(6);
      }
    }
    return opened;
  });

const marks = [{ round: 0, ...(await sample()) }];
for (let r = 1; r <= ROUNDS; r += 1) {
  const opened = await cycle();
  marks.push({ round: r, opened, ...(await sample()) });
}

const deltas = marks.slice(1).map((m, i) => ({
  round: m.round,
  kb: m.kb - marks[i].kb,
  nodes: m.nodes - marks[i].nodes,
  doc: m.docListeners - marks[i].docListeners,
  win: m.winListeners - marks[i].winListeners,
}));
const avg = (k, list) => (list.length ? Math.round(list.reduce((s, d) => s + d[k], 0) / list.length) : 0);
const steady = deltas.slice(Math.max(1, deltas.length - 3));
const warmup = deltas.slice(0, deltas.length - steady.length);

const summary = {
  load,
  rounds: marks.length - 1,
  openedPerRound: marks[1]?.opened ?? 0,
  first: marks[0],
  last: marks[marks.length - 1],
  warmupKb: avg("kb", warmup),
  steadyKb: avg("kb", steady),
  steadyNodes: avg("nodes", steady),
  steadyDoc: avg("doc", steady),
  steadyWin: avg("win", steady),
  budgetKb: BUDGET_KB,
  errs,
};

console.log("轮次  JS堆(KB)  DOM节点  监听器(document/window)");
for (const m of marks) {
  console.log(
    `${String(m.round).padStart(3)}  ${String(m.kb).padStart(7)}  ${String(m.nodes).padStart(7)}  ${String(m.docListeners).padStart(4)}/${m.winListeners}`,
  );
}
console.log("");
console.log(
  `热身（前 ${deltas.length - steady.length} 轮）：堆 +${summary.warmupKb} KB/轮 —— 动态模块首次进内存，不算泄漏；` +
    `稳态（最后 ${steady.length} 轮）：堆 +${summary.steadyKb} KB/轮（预算 ${BUDGET_KB}） · 节点 +${summary.steadyNodes} · ` +
    `document 监听器 +${summary.steadyDoc} · window 监听器 +${summary.steadyWin}`,
);
console.log(
  `首屏：DOMContentLoaded ${load.domContentLoaded} ms · load ${load.load} ms · ${load.resources} 个资源 · ` +
    `JS/CSS ${load.kb} KB · WASM ${load.wasmKb} KB（按需加载）`,
);
if (errs.length) console.log(`报错 ${errs.length} 条：${errs.slice(0, 3).join(" | ")}`);

const ok =
  errs.length === 0 &&
  steady.length > 0 &&
  summary.steadyKb <= BUDGET_KB &&
  summary.steadyNodes <= 50 &&
  summary.steadyDoc <= 2 &&
  summary.steadyWin <= 2;
console.log(ok ? "自检通过" : "自检不通过");
process.exitCode = ok ? 0 : 1;
await browser.close();

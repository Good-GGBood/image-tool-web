// 离线可用：HTML 走 network-first（保证拿到新版本），带哈希的静态资源走 cache-first。
// 只在生产构建里注册（见 src/ui/chrome.js），dev 时不介入。

const CACHE = "imgtool-v11";

// 装完就把入口页和它的资源都揣进缓存 —— 否则「只逛过首页就断网」会白屏：
// 首页那次请求发生在 SW 接管之前，拦不到，缓存里是空的。
// 单页工作台只有一个入口，所有工具都在这个页面里切，不用挨个页面预缓存。
const PAGES = ["/"];

// 页面里的 manifest / 图标不在 assetsOf 的匹配范围（它只捞 .js .css），
// 单独列出来一起预缓存 —— 否则断网时浏览器去取 manifest 会失败并在控制台报错。
const EXTRA = ["/manifest.webmanifest", "/favicon.svg", "/prints.svg",
  ...["lake", "orange", "night", "puppy"].map((name) => "/samples/" + name + ".jpg")];

/** 从 HTML 里抠出本站的 script / stylesheet 地址 */
function assetsOf(html) {
  const out = new Set();
  const re = /(?:src|href)="(\/[^"]+\.(?:js|css))"/g;
  let m;
  while ((m = re.exec(html))) out.add(m[1]);
  return [...out];
}

// 懒加载的分包不在 HTML 里：AVIF 那个 WASM 编码器（还有它自己的 .wasm）要等到点了导出
// 才 import，扫 HTML 抓不到 —— 断网导出 AVIF 就失败。所以缓存下来的 JS 再扫一遍，
// 把里面引用的 /assets/xxx.js 和 .wasm 也揣进去。
function refsOf(code) {
  const out = new Set();
  // 绝对路径：/assets/avif_enc-Co4TcJko.wasm
  for (const m of code.matchAll(/\/assets\/[A-Za-z0-9_.-]+\.(?:js|wasm)/g)) out.add(m[0]);
  // 相对路径：Vite 的动态 import 写成 "./avif-wasm-gCxotgsp.js"，按 /assets/ 补全
  for (const m of code.matchAll(/"\.?\/?([A-Za-z0-9_-]+-[A-Za-z0-9_-]{8}\.(?:js|wasm))"/g))
    out.add("/assets/" + m[1]);
  return [...out];
}

self.addEventListener("install", (e) => {
  e.waitUntil(
    (async () => {
      self.skipWaiting();
      const cache = await caches.open(CACHE);
      await cache.addAll(PAGES).catch(() => {});
      const assets = new Set();
      for (const page of PAGES) {
        const hit = await cache.match(page);
        if (hit) for (const a of assetsOf(await hit.text())) assets.add(a);
      }
      const extra = new Set([...assets, ...EXTRA]);
      await cache.addAll([...extra]).catch(() => {});
      // 再扫两轮：分包里还会引用更下一层的文件（avif-wasm.js → avif_enc.wasm）
      for (let round = 0; round < 2; round++) {
        const more = new Set();
        for (const url of extra) {
          const hit = await cache.match(url);
          if (!hit) continue;
          const type = hit.headers.get("content-type") || "";
          if (!/javascript|css/.test(type)) continue;
          for (const r of refsOf(await hit.text())) if (!extra.has(r)) more.add(r);
        }
        if (!more.size) break;
        for (const r of more) extra.add(r);
        await cache.addAll([...more]).catch(() => {});
      }
    })(),
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.startsWith("imgtool-") && k !== CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;

  // 导航请求：先要最新的，断网时退回缓存
  if (req.mode === "navigate") {
    e.respondWith(
      (async () => {
        try {
          const fresh = await fetch(req);
          const cache = await caches.open(CACHE);
          cache.put(req, fresh.clone());
          return fresh;
        } catch {
          const hit = await caches.match(req, { ignoreVary: true });
          return hit || (await caches.match("/", { ignoreVary: true })) || Response.error();
        }
      })(),
    );
    return;
  }

  // 静态资源：缓存优先（文件名带哈希，改动即变名）
  // ignoreVary 是必须的：服务器给资源带了 Vary: Origin，而模块脚本请求会带 Origin 头，
  // 安装时预缓存那份没有 —— 一 Vary 就对不上，缓存明明有却还是去联网，断网就白屏。
  e.respondWith(
    (async () => {
      const hit = await caches.match(req, { ignoreVary: true });
      if (hit) return hit;
      // 没缓存又断网时 fetch 会抛，respondWith 收到 rejected promise 会在控制台记一条
      // "FetchEvent.respondWith received an error"（WebKit 上必现）。这里兜住，安静降级。
      try {
        const fresh = await fetch(req);
        if (fresh.ok) {
          const cache = await caches.open(CACHE);
          cache.put(req, fresh.clone());
        }
        return fresh;
      } catch {
        return Response.error();
      }
    })(),
  );
});

// 生产构建时由 vite.config.js 在文件头注入 BUILD。不同部署路径独立持有缓存。
const ROOT = new URL("./", self.location.href);
const PREFIX = "imgtool:" + encodeURIComponent(ROOT.pathname) + ":";
const CACHE = PREFIX + BUILD.version;
const INDEX = new URL("index.html", ROOT).href;
const FILES = BUILD.files.map(file => new URL(file, ROOT).href);
const ASSETS = new Set(FILES.filter(url => url !== INDEX));

async function install() {
  const cache = await caches.open(CACHE);
  try {
    // 分批请求，避免几百个分包同时排队。安装失败时让旧版继续服务。
    for (let i = 0; i < FILES.length; i += 8) {
      await cache.addAll(FILES.slice(i, i + 8).map(url => new Request(url, { cache: "reload" })));
    }
  } catch (error) {
    await caches.delete(CACHE);
    throw error;
  }
}

self.addEventListener("install", event => event.waitUntil(install()));

// 使用默认等待机制，已打开的页面仍可按需加载原版本的工具。
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const obsolete = keys.filter(key =>
      (key.startsWith(PREFIX) && key !== CACHE) ||
      (ROOT.pathname === "/" && /^imgtool-v\d+$/.test(key)));
    await Promise.all(obsolete.map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function cached(url) {
  // 服务器可能设置 Vary: Origin，预缓存请求与模块请求携带的 Origin 不同。
  try {
    const cache = await caches.open(CACHE);
    return await cache.match(url, { ignoreVary: true });
  } catch {
    return undefined; // 本机存储暂不可读时仍可联网使用。
  }
}

async function navigate(request) {
  // 不用新 HTML 单独覆盖旧缓存。安装完完整的新构建后再整体换版。
  let response;
  try {
    response = await fetch(request);
    if (response.ok) return response;
  } catch { /* 断网时使用本版入口，地址栏的 ?tool= 仍然有效 */ }
  return await cached(INDEX) || response || Response.error();
}

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== ROOT.origin) return;
  if (req.mode === "navigate") {
    if (url.pathname === ROOT.pathname || url.pathname === ROOT.pathname + "index.html") {
      event.respondWith(navigate(req));
    }
  } else if (ASSETS.has(url.href)) {
    event.respondWith(cached(url.href).then(hit => hit || fetch(req)));
  }
});

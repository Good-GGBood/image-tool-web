import { defineConfig } from "vite";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// 单页工作台：一个入口装下所有工具，工具在功能区里切。

// 只在生产构建注入 CSP。开发期 vite 的 HMR 走 ws://，会被 connect-src 'self' 拦掉。
// wasm-unsafe-eval 是 AVIF 编码器（WebAssembly.instantiate）必需的；
// img-src blob: 是预览和导出用的 object URL。
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const injectCsp = () => ({
  name: "inject-csp",
  apply: "build",
  transformIndexHtml: (html) =>
    html.replace("<head>", `<head>\n<meta http-equiv="Content-Security-Policy" content="${CSP}">`),
});

// 直接取最终产物清单，覆盖所有层级的懒加载模块、Worker 和 WASM。
const offlineBundle = () => ({
  name: "offline-bundle",
  apply: "build",
  enforce: "post",
  generateBundle: {
    order: "post",
    handler(_, bundle) {
      const worker = readFileSync(new URL("src/service-worker.js", import.meta.url), "utf8");
      const version = createHash("sha256").update(worker);
      const files = ["manifest.webmanifest", "favicon.svg", "prints.svg",
        ...["lake", "orange", "night", "puppy"].map(name => "samples/" + name + ".jpg")];
      for (const file of files) version.update(file).update(readFileSync(new URL("public/" + file, import.meta.url)));
      if (!bundle["index.html"]) this.error("缺少离线入口 index.html");
      for (const name of Object.keys(bundle).sort()) {
        if (name !== "index.html" && (!name.startsWith("assets/") || name.endsWith(".map"))) continue;
        const item = bundle[name];
        version.update(name).update(item.type === "chunk" ? item.code : item.source);
        files.push(name);
      }
      const build = { version: version.digest("hex").slice(0, 16), files };
      this.emitFile({ type: "asset", fileName: "sw.js", source: "const BUILD = " + JSON.stringify(build) + ";\n" + worker });
    },
  },
});

export default defineConfig({
  // 子目录部署可直接执行 npm run build -- --base=/image-tool-web/
  base: "/",
  plugins: [injectCsp(), offlineBundle()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    watch: {
      // 编辑器原子写会生成 *.tmpdir/*.tmp，chokidar 在 Windows 上监听到就被删，直接崩掉。
      ignored: (p) => /\.tmpdir[\\/]|\.tmp$|[\\/]\.image-check-[^\\/]+/.test(p),
    },
  },
  build: {
    target: "es2022",
    cssCodeSplit: false,
    rollupOptions: {
      input: {
        studio: fileURLToPath(new URL("index.html", import.meta.url)),
      },
      output: {
        // 各效果也会被自己的面板引用。集中分包，避免首次选图请求一百多个微型脚本。
        // 与空工作台共享的画布、格式和几何模块由 Rollup 独立处理。
        onlyExplicitManualChunks: true,
        manualChunks(id, { getModuleInfo }) {
          if (!id.includes("/src/core/")) return;
          const parents = getModuleInfo(id).importers;
          if (parents.some(p => p.endsWith("/src/studio/workspace.js"))) return;
          if (parents.some(p => p.endsWith("/src/studio/editor.js") || p.endsWith("/src/core/pipeline.js"))) {
            return "effects";
          }
        },
      },
    },
  },
  optimizeDeps: {
    // jSquash 的 wasm 加载用 import.meta.url 拼路径，预打包会把它改成失效地址，
    // 报 "Failed to construct 'URL': Invalid URL" / "Aborted(both async and sync fetching of the wasm failed)"。
    exclude: ["@jsquash/avif", "@jsquash/oxipng", "@jsquash/resize", "@jsquash/jpeg"],
  },
  worker: {
    // @jsquash/avif 的多线程版内部起 Worker，默认 iife 格式与它自身分包冲突，
    // 报 "Invalid value \"iife\" for option \"worker.format\""。
    format: "es",
  },
});

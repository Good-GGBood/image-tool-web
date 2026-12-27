import { defineConfig } from "vite";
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

export default defineConfig({
  // 部署到子目录时改成 "/子路径/"
  base: "/",
  plugins: [injectCsp()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    watch: {
      // 编辑器原子写会生成 *.tmpdir/*.tmp，chokidar 在 Windows 上监听到就被删，直接崩掉。
      ignored: (p) => /\.tmpdir[\\/]|\.tmp$/.test(p),
    },
  },
  build: {
    target: "es2022",
    cssCodeSplit: false,
    rollupOptions: {
      input: {
        studio: fileURLToPath(new URL("index.html", import.meta.url)),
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

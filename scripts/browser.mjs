import { existsSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

// 优先使用显式路径，其次尝试系统 Chrome 和 Playwright 已安装的 Chromium。
export function launchBrowser() {
  const paths = [
    ...[process.env.LOCALAPPDATA, process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"]]
      .filter(Boolean).map(dir => join(dir, "Google", "Chrome", "Application", "chrome.exe")),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
    chromium.executablePath(),
  ];
  const executablePath = process.env.CHROME_PATH || paths.find(path => existsSync(path));
  if (!executablePath || !existsSync(executablePath)) {
    throw new Error("请设置 CHROME_PATH 指向 Chrome 可执行文件，或运行 npx playwright-core install chromium。");
  }
  const args = ["--mute-audio", "--disable-background-networking", "--disable-component-update"];
  if (process.env.IMAGE_TOOL_LOW_RESOURCE === "1") {
    args.push("--disable-gpu", "--renderer-process-limit=2");
  }
  return chromium.launch({ executablePath, headless: true, args });
}

export function studioUrl() {
  const port = Number(process.argv[2] || 5173);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("无效的本地端口");
  return "http://127.0.0.1:" + port + "/";
}

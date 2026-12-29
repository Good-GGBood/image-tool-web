// node scripts/check-all.mjs [unit] [metadata] [layout] ... 省略名称时依次运行全部检查。
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, preview } from "vite";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const suites = ["unit", "subpath", "offline", "startup", "studio", "clipboard", "storage", "import",
  "export", "codec", "layout", "metadata", "sweep", "memory"];
const args = process.argv.slice(2);
const names = new Set(args.length ? args : suites);
let child;
let stopped = false;

function stop() {
  stopped = true;
  child?.kill();
}
function checkStop() {
  if (stopped) throw new Error("已中止检查");
}

async function run(name, argv) {
  checkStop();
  const start = performance.now();
  console.log("\n▶ " + name);
  const code = await new Promise((resolve, reject) => {
    child = spawn(process.execPath, argv, { cwd: root, windowsHide: true, stdio: "inherit" });
    child.once("error", reject);
    child.once("close", resolve);
  });
  child = null;
  checkStop();
  if (code !== 0) throw new Error(name + " 检查失败");
  console.log("✓ " + name + "  " + ((performance.now() - start) / 1000).toFixed(1) + " s");
}

async function checkProduction(base, selected) {
  if (!selected.length) return;
  checkStop();
  const outDir = await mkdtemp(join(root, ".image-check-"));
  try {
    console.log("\n构建临时生产版 " + base);
    const config = { root, base, logLevel: "warn", build: { outDir, emptyOutDir: false } };
    await build(config);
    checkStop();
    const server = await preview({
      ...config, preview: { host: "127.0.0.1", port: 0, open: false },
    });
    try {
      const port = String(server.httpServer.address().port);
      for (const name of selected) {
        const script = name === "sweep" ? "sweep" : name === "subpath" ? "offline-check" : name + "-check";
        const extra = script === "offline-check" ? [base, outDir] : name === "memory" ? ["--rounds", "4"] : [];
        await run(name, ["scripts/" + script + ".mjs", port, ...extra]);
      }
    } finally {
      await server.close();
    }
  } finally {
    // outDir 是本次 mkdtemp 创建的唯一目录，永远不用用户的 dist。
    await rm(outDir, { recursive: true, maxRetries: 3, retryDelay: 200 });
  }
}

async function main() {
  if (args.includes("--list")) {
    console.log(suites.join(" "));
    return;
  }
  const unknown = args.filter(n => !suites.includes(n));
  if (unknown.length) throw new Error("未知检查项 " + unknown.join(", ") + "。可选 " + suites.join(" "));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    if (names.has("unit")) await run("unit", ["--test", "--test-concurrency=1", "--test-reporter=dot"]);
    if (names.has("subpath")) await checkProduction("/image-tool-web/", ["subpath"]);
    await checkProduction("/", suites.filter(n => names.has(n) && n !== "unit" && n !== "subpath"));
    checkStop();
    console.log("\n已通过 " + names.size + " 组检查");
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}

main().catch(error => {
  console.error(error.message || error);
  process.exitCode = 1;
});

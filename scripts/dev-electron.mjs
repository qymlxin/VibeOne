import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

async function waitForUrl(url, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`等待 ${url} 超时`);
}

async function main() {
  // 1. 构建 Rust vibeone-daemon
  await new Promise((resolve, reject) => {
    const p = spawn("cargo", ["build", "-p", "vibeone-daemon"], {
      cwd: REPO_ROOT,
      stdio: "inherit",
    });
    p.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`cargo build 失败: ${code}`))
    );
  });

  // 2. 启动 Vite 开发服务器
  const vite = spawn("npm", ["run", "desktop:web"], {
    cwd: REPO_ROOT,
    stdio: "inherit",
  });

  const devUrl = "http://127.0.0.1:5174";
  await waitForUrl(devUrl);

  // 3. 启动精简 Electron 展示壳
  const electronBin = path.join(REPO_ROOT, "node_modules", ".bin", "electron");
  const electron = spawn(
    electronBin,
    [path.join(REPO_ROOT, "apps", "desktop", "electron", "main.mjs")],
    {
      cwd: REPO_ROOT,
      stdio: "inherit",
      env: { ...process.env, VIBEONE_DEV_URL: devUrl },
    }
  );

  const shutdown = () => {
    vite.kill("SIGTERM");
    electron.kill("SIGTERM");
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  electron.on("exit", (code) => {
    vite.kill("SIGTERM");
    process.exit(code ?? 0);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

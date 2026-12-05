import { execSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

function stopStaleDevDaemons(): void {
  // 清理当前仓库之前遗留的 debug vibeone-daemon，避免开发重启后继续附着到旧版 Rust 二进制
  const devBinPath = path.join(REPO_ROOT, "target", "debug", "vibeone-daemon");
  try {
    if (process.platform !== "win32") {
      execSync(`pkill -f "${devBinPath}"`, { stdio: "ignore" });
    }
  } catch {
    // 无残留进程时忽略
  }
  const discFile = path.join(
    process.env.VIBEONE_DATA_DIR || path.join(os.homedir(), ".vibeone"),
    "daemon.json"
  );
  try {
    if (fs.existsSync(discFile)) {
      fs.unlinkSync(discFile);
    }
  } catch {
    // 忽略删除失败
  }
}

async function runStep(cmd: string, args: string[]): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const p = spawn(cmd, args, { cwd: REPO_ROOT, stdio: "inherit" });
    p.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(" ")} 失败: ${code}`))
    );
  });
}

async function waitForUrl(url: string, timeoutMs = 20_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      // 等待 Vite 就绪
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`等待 ${url} 超时`);
}

async function main(): Promise<void> {
  // 0. 清理旧开发 daemon，保证本次运行 100% 使用刚编译的最新 Rust 内核
  stopStaleDevDaemons();

  // 1. 编译纯 Rust vibeone-daemon 与 TypeScript Electron 展示壳
  await runStep("cargo", ["build", "-p", "vibeone-daemon"]);
  await runStep("npm", ["run", "build:electron", "-w", "@vibeone/desktop"]);

  // 2. 启动 Vite 前端热更新服务
  const vite = spawn("npm", ["run", "desktop:web"], {
    cwd: REPO_ROOT,
    stdio: "inherit",
  });

  const devUrl = "http://127.0.0.1:5174";
  await waitForUrl(devUrl);

  // 3. 拉起编译后的 Electron TypeScript 展示壳
  const electronBin = path.join(REPO_ROOT, "node_modules", ".bin", "electron");
  const electron = spawn(
    electronBin,
    [path.join(REPO_ROOT, "apps", "desktop", "dist-electron", "main.js")],
    {
      cwd: REPO_ROOT,
      stdio: "inherit",
      env: { ...process.env, VIBEONE_DEV_URL: devUrl },
    }
  );

  const shutdown = (): void => {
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

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});

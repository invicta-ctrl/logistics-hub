// Runs worker-browser tests across N isolated local Worker+D1 shards in parallel, reusing one build.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { resolve } from "node:path";

const rawCount = process.argv[2];
const shards = rawCount && /^\d+$/.test(rawCount) ? Number(rawCount) : 2;
if (!Number.isInteger(shards) || shards < 1 || shards > 8) {
  throw new Error(`Invalid shard count: ${rawCount} (expected integer 1-8)`);
}
const extraArgs = rawCount && /^\d+$/.test(rawCount) ? process.argv.slice(3) : process.argv.slice(2);

if (!fs.existsSync("dist/build.json")) {
  const build = process.platform === "win32"
    ? spawnSync(resolve(process.env.SystemRoot || "C:\\Windows", "System32/cmd.exe"), ["/d", "/s", "/c", "npm.cmd run build"], { stdio: "inherit" })
    : spawnSync("npm", ["run", "build"], { stdio: "inherit" });
  if (build.status !== 0) process.exit(build.status ?? 1);
}

const basePort = 25_000 + (process.pid % 5_000);
const baseInspectorPort = 9_300 + (process.pid % 500);
const runs = Array.from({ length: shards }, (_, idx) => {
  const shardIndex = idx + 1;
  return (async () => {
    if (idx > 0) await new Promise((resolveDelay) => setTimeout(resolveDelay, idx * 2_500));
    const cfgDir = resolve(`.wrangler/e2e-${process.pid}-s${shardIndex}-cfg`);
    fs.mkdirSync(cfgDir, { recursive: true });
    return await new Promise((resolveRun) => {
      const child = spawn(
        process.execPath,
        ["scripts/run-worker-browser-tests.mjs", `--shard=${shardIndex}/${shards}`, ...extraArgs],
        {
          stdio: "inherit",
          env: {
            ...process.env,
            E2E_PORT: String(basePort + shardIndex * 100),
            E2E_INSPECTOR_PORT: String(baseInspectorPort + shardIndex * 10),
            E2E_STATE_DIR: `.wrangler/e2e-${process.pid}-s${shardIndex}`,
            E2E_OUTPUT_DIR: `test-results/worker-shard-${shardIndex}`,
            E2E_SKIP_BUILD: "1",
            XDG_CONFIG_HOME: cfgDir
          }
        }
      );
      child.on("close", (code, signal) => resolveRun(code ?? (signal ? 1 : 0)));
      child.on("error", () => resolveRun(1));
    });
  })();
});

const codes = await Promise.all(runs);
process.exitCode = codes.every((code) => code === 0) ? 0 : 1;

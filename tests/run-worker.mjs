import { execFileSync, spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
const path = process.env.CLASSJOURNAL_TEST_STATE;
if (!path) throw new Error("Missing isolated test database");
execFileSync(
  "pnpm",
  [
    "exec",
    "wrangler",
    "d1",
    "migrations",
    "apply",
    "DB",
    "--config",
    "wrangler.jsonc",
    "--local",
    "--persist-to",
    path,
  ],
  { stdio: "pipe" },
);
const invitation = execFileSync(
  "node",
  [
    "scripts/bootstrap.mjs",
    "--persist-to",
    path,
    "--origin",
    "http://localhost:5181",
  ],
  { encoding: "utf8" },
).trim();
writeFileSync(join(path, "invite-url"), invitation, { mode: 0o600 });
const config = JSON.parse(readFileSync("wrangler.jsonc", "utf8"));
config.main = resolve(config.main);
config.d1_databases[0].migrations_dir = resolve(
  config.d1_databases[0].migrations_dir,
);
writeFileSync(join(path, "wrangler.json"), JSON.stringify(config));
const buildDir = join(path, "dist");
execFileSync("pnpm", ["exec", "vite", "build", "--outDir", buildDir], {
  stdio: "inherit",
});
const server = spawn(
  "pnpm",
  [
    "exec",
    "vite",
    "preview",
    "--outDir",
    buildDir,
    "--host",
    "localhost",
    "--port",
    "5181",
    "--strictPort",
    "--bypass-lock",
  ],
  { stdio: "inherit" },
);
process.on("SIGTERM", () => server.kill("SIGTERM"));
server.on("exit", (code) => process.exit(code ?? 0));

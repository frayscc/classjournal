import { readdir, readFile } from "node:fs/promises";
import { setTimeout } from "node:timers/promises";

const { WORKERS_CI, WORKERS_CI_BRANCH, WORKERS_CI_COMMIT_SHA } = process.env;
if (WORKERS_CI !== "1" || WORKERS_CI_BRANCH !== "main") process.exit(0);
const sha = WORKERS_CI_COMMIT_SHA;
if (!/^[a-f0-9]{40}$/i.test(sha ?? "")) throw new Error("Workers Builds did not provide a commit SHA.");

const github = "https://api.github.com/repos/frayscc/classjournal";
async function readJson(url, githubRequest = false) {
  const response = await fetch(url, {
    headers: githubRequest ? { Accept: "application/vnd.github+json" } : {},
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Release check got HTTP ${response.status} from ${new URL(url).hostname}`);
  return response.json();
}

const deadline = Date.now() + 8 * 60_000;
console.log("Waiting for the GitHub checks job for " + sha);
while (true) {
  const { check_runs: checks } = await readJson(`${github}/commits/${sha}/check-runs?check_name=checks&filter=latest`, true);
  const check = checks.find(({ name, app, details_url: details }) =>
    name === "checks" && app?.slug === "github-actions" &&
    details?.startsWith("https://github.com/frayscc/classjournal/actions/runs/"),
  );
  if (check?.status === "completed") {
    if (check.conclusion !== "success")
      throw new Error("GitHub checks did not succeed for this commit.");
    break;
  }
  if (Date.now() >= deadline) throw new Error("Timed out waiting for GitHub checks.");
  await setTimeout(15_000);
}

const { sha: latest } = await readJson(github + "/commits/main", true);
if (latest !== sha) throw new Error("A newer commit is already on main.");

const config = JSON.parse(await readFile("wrangler.jsonc", "utf8"));
const origin = config.env.production.vars.BETTER_AUTH_URL;
const binding = config.env.production.d1_databases.find(({ binding }) => binding === "DB");
const expected = (await readdir(binding.migrations_dir)).filter((name) => name.endsWith(".sql"));
const { migrations } = await readJson(new URL("/api/release/migrations", origin));
if (!Array.isArray(migrations)) throw new Error("Could not verify migrations on the current Worker.");
const missing = expected.filter((name) => !migrations.includes(name));
if (missing.length) throw new Error("Apply the pending production D1 migrations before rebuilding: " + missing.join(", "));
console.log("GitHub checks passed and production D1 migrations are current.");

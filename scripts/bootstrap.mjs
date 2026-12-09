import { randomBytes, randomUUID, createHash } from "node:crypto";
import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
const remote = args.includes("--remote");
const persist = args.includes("--persist-to")
  ? ["--persist-to", args[args.indexOf("--persist-to") + 1]]
  : [];
const mode = remote ? "--remote" : "--local";
const environment = args.includes("--env") ? ["--env", args[args.indexOf("--env") + 1]] : [];
const read = (flag) => args[args.indexOf(flag) + 1];
const origin = args.includes("--origin")
  ? new URL(read("--origin")).origin
  : "http://localhost:5173";
const email = args.includes("--email") ? read("--email").toLowerCase() : null;
const recovery = args.includes("--recover") ? read("--recover") : null;
if (
  (remote && !origin.startsWith("https://")) ||
  (email && !/^[a-z0-9._+%-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email)) ||
  (recovery && (!/^[a-f0-9-]{36}$/i.test(recovery) || !email))
) {
  throw new Error("请检查 --origin、--email 和 --recover");
}
const token = randomBytes(32).toString("hex");
const code = email ? randomBytes(16).toString("hex") : null;
const hash = (value) => createHash("sha256").update(value).digest("hex");
const literal = (value) =>
  value == null ? "NULL" : "'" + value.replaceAll("'", "''") + "'";
const now = Date.now();
const fields =
  "id,token_hash,email,code_hash,role,created_at,expires_at,bootstrap,recovery_user";
const values = [randomUUID(), hash(token), email, code && hash(code)]
  .map(literal)
  .join(",");
const where = recovery
  ? `EXISTS(SELECT 1 FROM user u JOIN platform_users p ON p.user_id=u.id WHERE u.id=${literal(recovery)} AND u.email=${literal(email)} AND p.status='active')`
  : "NOT EXISTS(SELECT 1 FROM platform_users WHERE role='admin' AND status<>'pending')";
const sql = `INSERT INTO invitations(${fields}) SELECT ${values},'admin',${now},${now + 86_400_000},${recovery ? 0 : 1},${literal(recovery)} WHERE ${where}
${recovery ? "" : "ON CONFLICT(bootstrap) WHERE bootstrap=1 DO UPDATE SET token_hash=excluded.token_hash,email=excluded.email,code_hash=excluded.code_hash,expires_at=excluded.expires_at,revoked_at=NULL WHERE invitations.used_at IS NULL AND (excluded.email IS NULL OR NOT EXISTS(SELECT 1 FROM platform_users p JOIN user u ON u.id=p.user_id WHERE p.invitation_id=invitations.id AND u.email<>excluded.email))"} RETURNING id;`;
const output = JSON.parse(
  execFileSync(
    "pnpm",
    [
      "exec",
      "wrangler",
      "d1",
      "execute",
      "DB",
      "--config",
      "wrangler.jsonc",
      ...environment,
      mode,
      ...persist,
      "--json",
      "--command",
      sql,
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ),
);
if (output[0]?.results?.length !== 1)
  throw new Error("初始化已关闭，或账户不符合恢复条件。");
process.stdout.write(`${origin}/invite/#${token}\n`);
if (code) process.stdout.write(`通过独立邮件发送核验码：${code}\n`);

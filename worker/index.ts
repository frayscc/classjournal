import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { authFor, digest, type Env } from "./auth";
import {
  authRequired,
  classRequired,
  workspaceRequired,
  type App,
} from "./context";
import { localDate, TRASH_DAYS } from "../shared/model";
import { backupJsonLimit } from "../shared/backup";
import { all, batch, discardExpiredEnrollments, statement } from "./db/access";
import { onboarding, platform, profile } from "./routes/accounts";
import { workspaceRoutes, workspaces } from "./routes/workspaces";
import { students } from "./routes/students";
import { events, workspaceEvents } from "./routes/events";
import { exportRoutes, restore } from "./routes/backup";

const app = new Hono<App>();
function secure(request: Request, response: Response, env: Env) {
  const path = new URL(request.url).pathname;
  const local = env.BETTER_AUTH_URL?.startsWith("http://localhost:");
  const secured = new Response(response.body, response);
  const headers = secured.headers;
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (path.startsWith("/api/") || path.startsWith("/invite/"))
    headers.set("Cache-Control", "private, no-store");
  headers.set(
    "Content-Security-Policy",
    `default-src 'none'; script-src 'self'${local ? " 'unsafe-inline'" : ""}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'${local ? " ws:" : ""}; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`,
  );
  if (!local) headers.set("Strict-Transport-Security", "max-age=31536000");
  return secured;
}
app.use("/api/*", async (c, next) => {
  if (
    !c.env.BETTER_AUTH_SECRET ||
    !c.env.BETTER_AUTH_URL ||
    !c.env.PASSKEY_RP_ID
  )
    return c.json({ error: "服务尚未配置" }, 503);
  if (
    !["GET", "HEAD", "OPTIONS"].includes(c.req.method) &&
    c.req.header("Origin") !== c.env.BETTER_AUTH_URL
  )
    return c.json({ error: "请求来源无效" }, 403);
  return next();
});
const requestLimit = bodyLimit({
  maxSize: 4_000_000,
  onError: (c) => c.json({ error: "请求文件过大" }, 413),
});
const restoreLimit = bodyLimit({
  maxSize: backupJsonLimit + 100,
  onError: (c) => c.json({ error: "备份超过 8 MB 恢复容量" }, 413),
});
app.use("/api/*", (c, next) =>
  (c.req.path === "/api/restore" || c.req.path === "/api/restore/" ? restoreLimit : requestLimit)(c, next),
);
app.use("/api/*", async (c, next) => {
  const path = c.req.path;
  const limiting = path === "/api/auth/sign-in/email" || path === "/api/invitations/password-reset" ? "password" : path === "/api/profile/verify-email" ? "verification" : path.startsWith("/api/invitations/")
    ? path
    : path.startsWith("/api/auth/passkey/") &&
        !path.endsWith("/list-user-passkeys")
      ? "passkey"
      : null;
  if (!limiting) return next();
  const bucket = Math.floor(Date.now() / 60_000);
  const ip = c.req.header("cf-connecting-ip") ?? "local";
  const key = await digest(limiting + ":" + ip);
  const counter = await statement(
    c.env.DB,
    `INSERT INTO rate_limits VALUES (?,?,1) ON CONFLICT(key) DO UPDATE SET
    hits=CASE WHEN bucket=excluded.bucket THEN hits+1 ELSE 1 END,bucket=excluded.bucket RETURNING hits`,
    key,
    bucket,
  ).first<{ hits: number }>();
  if (limiting === "password" && counter && counter.hits <= 8) {
    const { email } = await c.req.raw.clone().json<{ email?: unknown }>().catch(() => ({ email: undefined }));
    if (typeof email === "string" && email.length <= 254) {
      const accountKey = await digest("password-account:" + email.toLowerCase().trim());
      const accountBucket = Math.floor(bucket / 15) * 15;
      const account = await statement(c.env.DB,
        `INSERT INTO rate_limits VALUES (?,?,1) ON CONFLICT(key) DO UPDATE SET
         hits=CASE WHEN bucket=excluded.bucket THEN hits+1 ELSE 1 END,bucket=excluded.bucket RETURNING hits`,
        accountKey, accountBucket).first<{ hits: number }>();
      if (account && account.hits > 16) {
        c.header("Retry-After", String((accountBucket + 15 - bucket) * 60));
        return c.json({ error: "操作过于频繁，请稍后再试" }, 429);
      }
    }
  }
  if (counter && counter.hits > (limiting === "password" ? 8 : limiting === "passkey" ? 60 : 20)) {
    c.header("Retry-After", "60");
    return c.json({ error: "操作过于频繁，请稍后再试" }, 429);
  }
  return next();
});
app.get("/api/release/migrations", async (c) => {
  const applied = await all<{ name: string }>(
    c.env.DB,
    "SELECT name FROM d1_migrations ORDER BY name",
  );
  return c.json({ migrations: applied.map(({ name }) => name) });
});
const allowedAuth = new Set([
  "GET /passkey/generate-register-options",
  "POST /passkey/verify-registration",
  "GET /passkey/generate-authenticate-options",
  "POST /passkey/verify-authentication",
  "POST /passkey/update-passkey",
  "GET /get-session",
  "POST /sign-out",
  "POST /sign-in/email",
]);
app.all("/api/auth/*", async (c) => {
  const route = c.req.path.slice("/api/auth".length);
  if (!allowedAuth.has(c.req.method + " " + route))
    return c.json({ error: "此认证操作不可用" }, 404);
  if (route === "/sign-in/email" && !c.env.PASSWORD_PEPPER)
    return c.json({ error: "密码登录尚未启用" }, 503);
  return authFor(c.env).handler(c.req.raw);
});
app.route("/api/invitations", onboarding);
const privateApi = new Hono<App>();
privateApi.use("*", authRequired);
privateApi.route("/profile", profile);
privateApi.route("/platform", platform);
privateApi.route("/restore", restore);
privateApi.route("/workspaces", workspaces);
const scoped = new Hono<App>();
scoped.use("*", workspaceRequired);
scoped.route("/", workspaceRoutes);
scoped.route("/events", workspaceEvents);
scoped.route("/backup", exportRoutes);
const classApi = new Hono<App>();
classApi.use("*", classRequired);
classApi.route("/students", students);
classApi.route("/events", events);
scoped.route("/classes/:classId", classApi);
privateApi.route("/workspaces/:workspaceId", scoped);
app.route("/api", privateApi);
app.all("/api/*", (c) => c.json({ error: "未找到接口" }, 404));
app.get("*", (c) => c.env.ASSETS.fetch(c.req.raw));
app.onError((error, c) => {
  if (error instanceof HTTPException)
    return c.json({ error: error.message }, error.status);
  const detail = error.message;
  if (detail.includes("UNIQUE constraint"))
    return c.json({ error: "名称、学号或关系已存在" }, 409);
  if (detail.includes("FOREIGN KEY constraint"))
    return c.json({ error: "关联对象不可用，请刷新后重试" }, 409);
  return c.json({ error: "操作未完成，请稍后重试" }, 500);
});

async function cleanup(env: Env) {
  const now = Date.now();
  await env.DB.batch([
    statement(
      env.DB,
      "DELETE FROM rate_limits WHERE bucket<?",
      Math.floor(now / 60_000) - 180,
    ),
    statement(
      env.DB,
      "DELETE FROM enrollment_attempts WHERE expires_at<?",
      now,
    ),
    statement(
      env.DB,
      "DELETE FROM enrollment_grants WHERE invitationId IN (SELECT id FROM invitations WHERE used_at<? OR revoked_at<? OR expires_at<?)",
      now - 86_400_000,
      now - 86_400_000,
      now - 86_400_000,
    ),
    statement(
      env.DB,
      "DELETE FROM recovery_grants WHERE invitationId IN (SELECT id FROM invitations WHERE used_at<? OR revoked_at<? OR expires_at<?)",
      now - 86_400_000,
      now - 86_400_000,
      now - 86_400_000,
    ),
    statement(env.DB, "DELETE FROM verification WHERE expires_at<?", now),
    statement(env.DB, "DELETE FROM session WHERE expires_at<?", now),
    statement(env.DB, "DELETE FROM events WHERE id IN (SELECT eventId FROM event_workflow WHERE deletedAt<=?)", now-TRASH_DAYS*86_400_000),
    statement(
      env.DB,
      "DELETE FROM audit_logs WHERE created_at<?",
      now - 90 * 86_400_000,
    ),
  ]);
  await batch(env.DB, discardExpiredEnrollments());
  const { results } = await env.DB.prepare(
    "SELECT id,timezone,retentionDays FROM workspaces WHERE retentionDays>0",
  ).all<{ id: string; timezone: string; retentionDays: number }>();
  for (let index = 0; index < results.length; index += 200) {
    const cutoffs = results
      .slice(index, index + 200)
      .map((row) => ({
        id: row.id,
        date: localDate(
          row.timezone,
          new Date(now - row.retentionDays * 86_400_000),
        ),
      }));
    await statement(
      env.DB,
      `DELETE FROM events WHERE rowid IN (SELECT e.rowid FROM json_each(?) j
      JOIN events e ON e.workspaceId=json_extract(j.value,'$.id') AND e.date<json_extract(j.value,'$.date')
      WHERE NOT EXISTS (SELECT 1 FROM event_workflow w WHERE w.eventId=e.id AND w.deletedAt IS NOT NULL))`,
      JSON.stringify(cutoffs),
    ).run();
  }
}
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    return secure(request, await app.fetch(request, env, ctx), env);
  },
  scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(cleanup(env));
  },
};

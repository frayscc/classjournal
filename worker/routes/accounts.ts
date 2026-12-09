import { Hono } from "hono";
import { z } from "zod";
import { name } from "../../shared/model";
import { actor, admin, body, param, type App } from "../context";
import { attempt, digest, randomToken } from "../auth";
import { passwordHasher, passwordInput } from "../auth/password";
import {
  all,
  audit,
  batch,
  createWorkspace,
  discardExpiredEnrollments,
  fail,
  first,
  statement,
  uid,
} from "../db/access";

export const onboarding = new Hono<App>();
const invitationToken = z.string().regex(/^[a-f0-9]{64}$/);
async function invitation(db: D1Database, value: string) {
  const result = await first<{
    id: string;
    email: string | null;
    codeHash: string | null;
    recovery: string | null;
    role: "teacher" | "admin";
  }>(
    db,
    `SELECT id,email,code_hash AS codeHash,recovery_user AS recovery,role FROM invitations WHERE token_hash=?
      AND expires_at>? AND used_at IS NULL AND revoked_at IS NULL`,
    await digest(value),
    Date.now(),
  );
  if (!result) fail(404, "邀请链接已过期、撤销或使用");
  return result;
}
onboarding.post("/check", async (c) => {
  const { token } = await body(c, z.object({ token: invitationToken }));
  const invite = await invitation(c.env.DB, token);
  return c.json({ bound: !!invite.email, recovery: !!invite.recovery,
    password: !!c.env.PASSWORD_PEPPER && !!invite.email && !invite.recovery && invite.role === "teacher" });
});
onboarding.post("/start", async (c) => {
  const input = await body(
    c,
    z.object({
      token: invitationToken,
      name,
      email: z
        .email()
        .max(254)
        .transform((value) => value.toLowerCase()),
      code: z.string().max(64).default(""),
    }),
  );
  const db = c.env.DB;
  const invite = await invitation(db, input.token);
  if (
    invite.email &&
    (invite.email !== input.email ||
      (await digest(input.code.trim())) !== invite.codeHash)
  )
    fail(403, "邮箱或核验码有误");
  const existingAccount = () =>
    first<{ id: string; status: string }>(
      db,
      `SELECT u.id,p.status FROM user u
    JOIN platform_users p ON p.user_id=u.id WHERE u.email=?`,
      input.email,
    );
  let existing = await existingAccount();
  if (existing?.status === "pending" && existing.id !== invite.id) {
    await batch(db, discardExpiredEnrollments(input.email));
    existing = await existingAccount();
  }
  if (existing && existing.id !== (invite.recovery ?? invite.id))
    fail(409, "此邮箱已有账号，请登录");
  const proof = randomToken();
  await statement(
    db,
    "INSERT INTO enrollment_attempts VALUES (?,?,?,?,?)",
    await digest(proof),
    invite.id,
    input.name,
    input.email,
    Date.now() + 10 * 60_000,
  ).run();
  return c.json({ proof });
});

const passwordReset = (user: string) => "manual-password:" + user;
const resetCode = z.string().trim().regex(/^[a-f0-9]{32}$/i);
onboarding.post("/password", async (c) => {
  const pepper = c.env.PASSWORD_PEPPER;
  if (!pepper) fail(503, "密码登录尚未启用");
  const { proof, password } = await body(c, z.object({ proof: invitationToken, password: passwordInput }));
  const db = c.env.DB;
  let registration: Awaited<ReturnType<typeof attempt>>;
  try { registration = await attempt(db, proof); }
  catch { return fail(400, "邀请已过期，请重新打开邀请"); }
  if (registration.role !== "teacher" || !registration.boundEmail || registration.recoveryUser)
    fail(403, "此邀请需要使用通行密钥");
  const key = registration.id;
  const passwordHash = await passwordHasher(pepper).hash(password);
  const now = Date.now();
  try {
    await batch(db, [
      [`UPDATE invitations SET used_at=? WHERE id=? AND revoked_at IS NULL AND used_at IS NULL
         AND expires_at>? AND EXISTS (SELECT 1 FROM enrollment_attempts WHERE hash=? AND expires_at>?)`,
       now, key, now, await digest(proof), now],
      [`INSERT INTO user(id,name,email,email_verified,created_at,updated_at)
        SELECT ?,?,?,1,?,? WHERE changes()>0`,
       key, registration.name, registration.email, now, now],
      ["INSERT INTO platform_users VALUES (?,'teacher','active',?)", key, key],
      ["INSERT INTO account(id,account_id,provider_id,user_id,password,created_at,updated_at) VALUES (?,?,'credential',?,?,?,?)",
       uid(), key, key, passwordHash, now, now],
      ...createWorkspace(uid(), key, "个人工作空间", "Asia/Shanghai", 0),
      audit(key, "account.create", key),
    ]);
  } catch { return fail(409, "邀请已使用或邮箱已有账号"); }
  return c.json({ ok: true }, 201);
});
onboarding.post("/password-reset", async (c) => {
  const pepper = c.env.PASSWORD_PEPPER;
  if (!pepper) fail(503, "密码登录尚未启用");
  const { email, code, password } = await body(c, z.object({
    email: z.email().max(254).transform((value) => value.toLowerCase()),
    code: resetCode, password: passwordInput,
  }));
  const db = c.env.DB;
  const user = await first<{ id: string }>(db, `SELECT u.id FROM user u JOIN platform_users p ON p.user_id=u.id
    WHERE u.email=? AND u.email_verified=1 AND p.role='teacher' AND p.status='active'`, email);
  if (!user) fail(400, "重置码有误或已过期");
  const value = await digest(code.toLowerCase() + ":" + email);
  const identifier = passwordReset(user.id);
  if (!await first(db, "SELECT 1 FROM verification WHERE identifier=? AND value=? AND expires_at>?", identifier, value, Date.now()))
    fail(400, "重置码有误或已过期");
  const hash = await passwordHasher(pepper).hash(password);
  const now = Date.now();
  const [consumed] = await batch(db, [
    [`DELETE FROM verification WHERE identifier=? AND value=? AND expires_at>?
      AND EXISTS (SELECT 1 FROM user u JOIN platform_users p ON p.user_id=u.id
       WHERE u.id=? AND u.email=? AND u.email_verified=1 AND p.role='teacher' AND p.status='active')`,
      identifier, value, now, user.id, email],
    [`INSERT INTO account(id,account_id,provider_id,user_id,password,created_at,updated_at)
      SELECT ?,?,'credential',?,?,?,? WHERE changes()>0
      ON CONFLICT(provider_id,account_id) DO UPDATE SET password=excluded.password,updated_at=excluded.updated_at`,
      uid(), user.id, user.id, hash, now, now],
    ["DELETE FROM session WHERE user_id=? AND changes()>0", user.id],
  ]);
  if (!consumed.meta.changes) fail(400, "重置码有误或已过期");
  return c.json({ ok: true });
});

export const profile = new Hono<App>();
const emailProof = (user: string) => "manual-email:" + user;
profile.get("/", async (c) => {
  const current = actor(c);
  const preferences = await first<{ theme: string }>(
    c.env.DB,
    "SELECT theme FROM user_preferences WHERE user_id=?",
    current.id,
  );
  return c.json({
    id: current.id,
    name: current.name,
    email: current.email,
    passwordEnabled: !!c.env.PASSWORD_PEPPER,
    hasPassword: current.role === "teacher" && !!c.env.PASSWORD_PEPPER && !!(await first(
      c.env.DB, "SELECT 1 FROM account WHERE user_id=? AND provider_id='credential' AND password IS NOT NULL", current.id,
    )),
    emailVerified: !!(await first(
      c.env.DB,
      "SELECT 1 FROM user WHERE id=? AND email_verified=1",
      current.id,
    )),
    role: current.role,
    theme: preferences?.theme ?? "system",
    fresh: !!current.passkeyAt && Date.now() - current.passkeyAt < 5 * 60_000,
    sessionId: current.sessionId,
  });
});
profile.post("/verify-email", async (c) => {
  const { code } = await body(c, z.object({
    code: z.string().trim().regex(/^[a-f0-9]{32}$/i),
  }));
  const user = actor(c);
  const identifier = emailProof(user.id);
  const db = c.env.DB;
  const now = Date.now();
  const [verified] = await batch(db, [
    [
      `UPDATE user SET email_verified=1,updated_at=? WHERE id=? AND email=? AND email_verified=0
      AND EXISTS (SELECT 1 FROM verification WHERE identifier=? AND value=? AND expires_at>?)`,
      now, user.id, user.email, identifier, await digest(code.toLowerCase() + ":" + user.email), now,
    ],
    ["DELETE FROM verification WHERE identifier=? AND changes()>0", identifier],
  ]);
  if (!verified.meta.changes) fail(400, "核验码无效或已过期，请联系管理员");
  return c.json({ ok: true });
});
profile.patch("/", async (c) => {
  const input = await body(
    c,
    z.object({ name, theme: z.enum(["system", "light", "dark"]) }),
  );
  await batch(c.env.DB, [
    [
      "UPDATE user SET name=?,updated_at=? WHERE id=?",
      input.name,
      Date.now(),
      actor(c).id,
    ],
    [
      "INSERT INTO user_preferences VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET theme=excluded.theme",
      actor(c).id,
      input.theme,
    ],
  ]);
  return c.json({ ok: true });
});
profile.get("/sessions", async (c) =>
  c.json(
    await all(
      c.env.DB,
      `SELECT id,created_at AS createdAt,expires_at AS expiresAt,user_agent AS device
  FROM session WHERE user_id=? AND expires_at>? ORDER BY created_at DESC`,
      actor(c).id,
      Date.now(),
    ),
  ),
);
profile.delete("/sessions/:id", async (c) => {
  const sessionId = c.req.param("id");
  await statement(
    c.env.DB,
    "DELETE FROM session WHERE id=? AND user_id=?",
    sessionId,
    actor(c).id,
  ).run();
  return c.json({ ok: true });
});
profile.get("/passkeys", async (c) =>
  c.json(
    await all(
      c.env.DB,
      "SELECT id,name,created_at AS createdAt FROM passkey WHERE user_id=? ORDER BY created_at DESC",
      actor(c).id,
    ),
  ),
);
profile.delete("/passkeys/:id", async (c) => {
  const result = await statement(
    c.env.DB,
    `DELETE FROM passkey WHERE id=? AND user_id=?
    AND ((SELECT count(*) FROM passkey WHERE user_id=?)>1 OR EXISTS (
      SELECT 1 FROM platform_users p JOIN user u ON u.id=p.user_id
      JOIN account a ON a.user_id=u.id AND a.provider_id='credential' AND a.password IS NOT NULL
      WHERE p.user_id=passkey.user_id AND p.role='teacher' AND u.email_verified=1 AND ?
    ))`,
    c.req.param("id"),
    actor(c).id,
    actor(c).id,
    !!c.env.PASSWORD_PEPPER,
  ).run();
  if (!result.meta.changes) fail(409, "请至少保留一种登录方式");
  return c.json({ ok: true });
});

export const platform = new Hono<App>();
platform.use("*", async (c, next) => {
  admin(c, c.req.method !== "GET");
  await next();
});
platform.get("/", async (c) => {
  const db = c.env.DB;
  const [users, invites, audits, counts] = await db.batch([
    db.prepare(
      "SELECT u.id,u.name,u.email,u.email_verified AS emailVerified,p.role,p.status,u.created_at AS createdAt FROM platform_users p JOIN user u ON u.id=p.user_id ORDER BY u.created_at DESC LIMIT 200",
    ),
    db.prepare(
      "SELECT id,email,role,created_at AS createdAt,expires_at AS expiresAt,used_at AS usedAt,revoked_at AS revokedAt FROM invitations ORDER BY created_at DESC LIMIT 200",
    ),
    db.prepare(
      "SELECT action,actor_id AS actorId,target_id AS targetId,created_at AS createdAt FROM audit_logs ORDER BY created_at DESC LIMIT 100",
    ),
    db.prepare(
      "SELECT (SELECT count(*) FROM platform_users WHERE status='active') AS activeUsers,(SELECT count(*) FROM workspaces) AS workspaces,(SELECT count(*) FROM classes) AS classes",
    ),
  ]);
  return c.json({
    users: users.results,
    passwordEnabled: !!c.env.PASSWORD_PEPPER,
    invites: invites.results,
    audits: audits.results,
    counts: counts.results[0],
  });
});
platform.post("/users/:id/email-verification", async (c) => {
  const id = param(c, "id");
  const db = c.env.DB;
  const target = await first<{ email: string }>(db,
    `SELECT u.email FROM user u JOIN platform_users p ON p.user_id=u.id
    WHERE u.id=? AND u.email_verified=0 AND p.status='active'`, id,
  );
  if (!target) fail(409, "仅启用且尚未核验邮箱的账号可补验");
  const code = randomToken().slice(0, 32);
  const identifier = emailProof(id);
  const now = Date.now();
  const expiresAt = now + 60 * 60_000;
  await batch(db, [
    ["DELETE FROM verification WHERE identifier=?", identifier],
    ["INSERT INTO verification VALUES (?,?,?,?,?,?)",
      uid(), identifier, await digest(code + ":" + target.email), expiresAt, now, now],
    audit(actor(c).id, "account.email_verification", id),
  ]);
  return c.json({ code, email: target.email, expiresAt });
});
platform.post("/invitations", async (c) => {
  const input = await body(
    c,
    z.object({
      email: z
        .email()
        .max(254)
        .transform((value) => value.toLowerCase())
        .nullable(),
      role: z.enum(["teacher", "admin"]),
      hours: z.number().int().min(1).max(720),
    }),
  );
  const value = randomToken();
  const code = input.email ? randomToken().slice(0, 32) : null;
  const id = uid();
  const now = Date.now();
  await batch(c.env.DB, [
    [
      "INSERT INTO invitations(id,token_hash,email,code_hash,role,created_at,expires_at,created_by) VALUES (?,?,?,?,?,?,?,?)",
      id,
      await digest(value),
      input.email,
      code && (await digest(code)),
      input.role,
      now,
      now + input.hours * 3600_000,
      actor(c).id,
    ],
    audit(actor(c).id, "invitation.create", id),
  ]);
  return c.json({
    url: new URL("/invite/#" + value, c.env.BETTER_AUTH_URL).href,
    code,
  });
});
platform.post("/users/:id/password-reset", async (c) => {
  if (!c.env.PASSWORD_PEPPER) fail(503, "密码登录尚未启用");
  const id = param(c, "id");
  const db = c.env.DB;
  const target = await first<{ email: string }>(db,
    `SELECT u.email FROM user u JOIN platform_users p ON p.user_id=u.id
     WHERE u.id=? AND u.email_verified=1 AND p.role='teacher' AND p.status='active'`, id);
  if (!target) fail(409, "只有已启用且邮箱已核验的教师可重设密码");
  const code = randomToken().slice(0, 32);
  const now = Date.now();
  const expiresAt = now + 60 * 60_000;
  const identifier = passwordReset(id);
  await batch(db, [
    ["DELETE FROM verification WHERE identifier=?", identifier],
    ["INSERT INTO verification VALUES (?,?,?,?,?,?)",
      uid(), identifier, await digest(code + ":" + target.email), expiresAt, now, now],
    audit(actor(c).id, "account.password_reset_issued", id),
  ]);
  return c.json({ code, email: target.email, expiresAt });
});
platform.delete("/invitations/:id", async (c) => {
  const id = param(c, "id");
  await batch(c.env.DB, [
    [
      "UPDATE invitations SET revoked_at=? WHERE id=? AND used_at IS NULL",
      Date.now(),
      id,
    ],
    audit(actor(c).id, "invitation.revoke", id),
  ]);
  return c.json({ ok: true });
});
platform.patch("/users/:id", async (c) => {
  const id = param(c, "id");
  const input = await body(
    c,
    z.object({ status: z.enum(["active", "disabled"]) }),
  );
  if (id === actor(c).id) fail(400, "无法停用自己的账号");
  await batch(c.env.DB, [
    [
      "UPDATE platform_users SET status=? WHERE user_id=? AND status<>'pending'",
      input.status,
      id,
    ],
    ...(input.status === "disabled"
      ? [["DELETE FROM session WHERE user_id=?", id] as [string, string]]
      : []),
    audit(actor(c).id, "account." + input.status, id),
  ]);
  return c.json({ ok: true });
});

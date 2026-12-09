import { passwordHasher } from "./password";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { passkey } from "@better-auth/passkey";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../db/auth-schema";
import {
  audit,
  batch,
  createWorkspace,
  first,
  statement,
  uid,
} from "../db/access";

export type Env = {
  DB: D1Database;
  ASSETS: Fetcher;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  PASSKEY_RP_ID: string;
  PASSWORD_PEPPER?: string;
};
export const digest = async (input: string) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input)),
    ),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
export const randomToken = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
export type RequestActor = {
  id: string;
  name: string;
  email: string;
  role: "admin" | "teacher";
  sessionId: string;
  passkeyAt: number | null;
};
type Attempt = {
  id: string;
  name: string;
  email: string;
  boundEmail: string | null;
  role: "admin" | "teacher";
  recoveryUser: string | null;
};
function invalidInvitation(): never {
  throw new APIError("BAD_REQUEST", {
    message: "邀请已失效，请重新打开邀请链接。",
  });
}
export async function attempt(db: D1Database, context: unknown) {
  if (typeof context !== "string" || !/^[a-f0-9]{64}$/.test(context))
    return invalidInvitation();
  const now = Date.now();
  const result = await first<Attempt>(
    db,
    `SELECT i.id,a.name,a.email,i.email AS boundEmail,i.role,i.recovery_user AS recoveryUser
    FROM enrollment_attempts a JOIN invitations i ON i.id=a.invitation_id
    WHERE a.hash=? AND a.expires_at>? AND i.expires_at>? AND i.revoked_at IS NULL AND i.used_at IS NULL`,
    await digest(context),
    now,
    now,
  );
  return result ?? invalidInvitation();
}
export function authFor(env: Env) {
  const db = env.DB;
  return betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    trustedOrigins: [env.BETTER_AUTH_URL],
    database: drizzleAdapter(drizzle(db, { schema }), {
      provider: "sqlite",
      schema,
      transaction: false,
    }),
    emailAndPassword: {
      enabled: !!env.PASSWORD_PEPPER,
      disableSignUp: true,
      requireEmailVerification: true,
      minPasswordLength: 15,
      maxPasswordLength: 128,
      password: passwordHasher(env.PASSWORD_PEPPER ?? ""),
    },
    logger: { disabled: true },
    session: {
      expiresIn: 60 * 60 * 24 * 14,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: false },
    },
    advanced: {
      useSecureCookies: env.BETTER_AUTH_URL.startsWith("https:"),
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
    },
    rateLimit: { enabled: false },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/sign-in/email") {
          const email = typeof ctx.body?.email === "string" ? ctx.body.email.toLowerCase() : "";
          const teacher = await first(db,
            `SELECT 1 FROM user u JOIN platform_users p ON p.user_id=u.id
             WHERE u.email=? AND u.email_verified=1 AND p.role='teacher' AND p.status='active'`, email);
          if (!teacher) {
            if (typeof ctx.body?.password === "string" && ctx.body.password.length <= 128)
              await ctx.context.password.hash(ctx.body.password);
            throw new APIError("UNAUTHORIZED", { message: "邮箱或密码有误" });
          }
        }
        if (
          ctx.path === "/passkey/delete-passkey" ||
          ctx.path === "/passkey/update-passkey" ||
          ctx.path.startsWith("/passkey/generate-register")
        ) {
          const cookieSession = await ctx.context.internalAdapter.findSession?.(
            String(
              (await ctx.getSignedCookie(
                ctx.context.authCookies.sessionToken.name,
                ctx.context.secret,
              )) || "",
            ),
          );
          if (
            cookieSession &&
            !(await first(
              db,
              "SELECT 1 FROM platform_users WHERE user_id=? AND status='active'",
              cookieSession.user.id,
            ))
          ) {
            throw new APIError("FORBIDDEN", { message: "账号不可用" });
          }
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        if (
          ctx.path === "/passkey/verify-authentication" &&
          ctx.context.newSession
        ) {
          const current = ctx.context.newSession;
          const active = await first(
            db,
            "SELECT 1 FROM platform_users WHERE user_id=? AND status='active'",
            current.user.id,
          );
          if (!active) {
            await statement(
              db,
              "DELETE FROM session WHERE id=?",
              current.session.id,
            ).run();
            throw new APIError("FORBIDDEN", { message: "账号不可用" });
          }
          await statement(
            db,
            "UPDATE session SET passkey_at=? WHERE id=?",
            Date.now(),
            current.session.id,
          ).run();
        }
      }),
    },
    plugins: [
      passkey({
        rpID: env.PASSKEY_RP_ID,
        rpName: "ClassJournal · 班级日志",
        origin: env.BETTER_AUTH_URL,
        authenticatorSelection: {
          residentKey: "required",
          userVerification: "required",
        },
        registration: {
          requireSession: false,
          resolveUser: async ({ context }) => {
            const proof = await attempt(db, context);
            return {
              id: proof.recoveryUser ?? proof.id,
              name: proof.email,
              displayName: proof.name,
            };
          },
          afterVerification: async ({ ctx, context, verification, user }) => {
            if (!context) {
              const active = await first(
                db,
                "SELECT 1 FROM platform_users WHERE user_id=? AND status='active'",
                user.id,
              );
              if (!active)
                throw new APIError("FORBIDDEN", { message: "账号不可用" });
              return;
            }
            const proof = await attempt(db, context);
            if ((proof.recoveryUser ?? proof.id) !== user.id)
              return invalidInvitation();
            if (!ctx.body?.createSession)
              throw new APIError("BAD_REQUEST", {
                message: "请重新开始注册。",
              });
            const credential = verification.registrationInfo?.credential.id;
            if (!credential) return invalidInvitation();
            if (proof.recoveryUser) {
              const active = await first(
                db,
                "SELECT 1 FROM platform_users WHERE user_id=? AND status='active'",
                user.id,
              );
              if (!active) return invalidInvitation();
              await statement(
                db,
                "INSERT OR REPLACE INTO recovery_grants VALUES (?,?,?)",
                credential,
                proof.id,
                user.id,
              ).run();
              return { userId: user.id };
            }
            const now = Date.now();
            const alreadyPending = async () =>
              first(
                db,
                `SELECT 1 FROM user u JOIN platform_users p ON p.user_id=u.id
            WHERE u.id=? AND u.email=? AND p.invitation_id=? AND p.status='pending'`,
                proof.id,
                proof.email,
                proof.id,
              );
            if (!(await alreadyPending())) {
              if (
                await first(db, "SELECT 1 FROM user WHERE email=?", proof.email)
              ) {
                throw new APIError("BAD_REQUEST", {
                  message: "此邮箱已有账号，请登录。",
                });
              }
              try {
                await batch(db, [
                  [
                    "INSERT INTO user(id,name,email,email_verified,created_at,updated_at) VALUES(?,?,?,?,?,?)",
                    proof.id,
                    proof.name,
                    proof.email,
                    !!proof.boundEmail,
                    now,
                    now,
                  ],
                  [
                    "INSERT INTO platform_users VALUES(?,?,?,?)",
                    proof.id,
                    proof.role,
                    "pending",
                    proof.id,
                  ],
                  ...createWorkspace(
                    uid(),
                    proof.id,
                    "个人工作空间",
                    "Asia/Shanghai",
                    0,
                  ),
                  audit(proof.id, "account.create", proof.id),
                ]);
              } catch {
                if (!(await alreadyPending())) return invalidInvitation();
              }
            }
            await statement(
              db,
              "INSERT OR REPLACE INTO enrollment_grants VALUES (?,?,?)",
              credential,
              proof.id,
              proof.id,
            ).run();
            return { userId: proof.id };
          },
        },
      }),
    ],
  });
}

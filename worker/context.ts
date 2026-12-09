import type { Context, MiddlewareHandler } from "hono";
import { z } from "zod";
import { authFor, type Env, type RequestActor } from "./auth";
import { fail, first } from "./db/access";
import { id } from "../shared/model";

export type Scope = { workspace: string; role: "owner" | "editor" | "viewer" };
export type ClassroomScope = {
  id: string;
  role: Scope["role"];
  archived: number;
};
export type App = {
  Bindings: Env;
  Variables: { actor: RequestActor; scope: Scope; classroom: ClassroomScope };
};
export type C = Context<App>;
export const actor = (c: C) => c.get("actor");
export const scope = (c: C) => c.get("scope");
export const classroomScope = (c: C) => c.get("classroom");
export async function body<T extends z.ZodType>(
  c: C,
  schema: T,
): Promise<z.output<T>> {
  let input: unknown;
  try {
    input = await c.req.json();
  } catch {
    fail(400, "请求内容无效");
  }
  return parse(schema, input);
}
export function parse<T extends z.ZodType>(
  schema: T,
  input: unknown,
): z.output<T> {
  const result = schema.safeParse(input);
  if (!result.success)
    fail(
      400,
      result.error.issues[0]?.message.startsWith("请")
        ? result.error.issues[0].message
        : "请检查填写内容",
    );
  return result.data;
}
export function param(c: C, key: string) {
  return parse(id, c.req.param(key));
}
export const authRequired: MiddlewareHandler<App> = async (c, next) => {
  const session = await authFor(c.env).api.getSession({
    headers: c.req.raw.headers,
  });
  if (!session) fail(401, "请先登录");
  const account = await first<{
    role: RequestActor["role"];
    passkeyAt: number | null;
  }>(
    c.env.DB,
    `SELECT p.role,s.passkey_at AS passkeyAt FROM platform_users p
    JOIN session s ON s.user_id=p.user_id WHERE p.user_id=? AND p.status='active' AND s.id=?`,
    session.user.id,
    session.session.id,
  );
  if (!account) fail(401, "登录已失效");
  c.set("actor", {
    id: session.user.id,
    name: session.user.name,
    email: session.user.email,
    sessionId: session.session.id,
    ...account,
  });
  await next();
};
export const workspaceRequired: MiddlewareHandler<App> = async (c, next) => {
  const workspace = param(c, "workspaceId");
  const member = await first<{ role: Scope["role"] }>(
    c.env.DB,
    "SELECT role FROM workspace_members WHERE workspaceId=? AND userId=?",
    workspace,
    actor(c).id,
  );
  if (!member) fail(404, "未找到工作空间");
  c.set("scope", { workspace, role: member.role });
  await next();
};
export const classRequired: MiddlewareHandler<App> = async (c, next) => {
  const classId = param(c, "classId");
  const { workspace, role } = scope(c);
  const row = await first<ClassroomScope>(
    c.env.DB,
    `SELECT c.id,c.archived,CASE WHEN ?='owner' THEN 'owner' WHEN ?='viewer' THEN 'viewer' ELSE m.role END AS role
    FROM classes c LEFT JOIN class_members m ON m.classId=c.id AND m.userId=?
    WHERE c.workspaceId=? AND c.id=? AND (?='owner' OR m.userId IS NOT NULL)`,
    role,
    role,
    actor(c).id,
    workspace,
    classId,
    role,
  );
  if (!row) fail(404, "未找到班级");
  c.set("classroom", row);
  await next();
};
export function owner(c: C) {
  if (scope(c).role !== "owner") fail(403, "需要工作空间所有者权限");
}
export function editable(c: C) {
  const row = classroomScope(c);
  if (row.role === "viewer" || row.archived) fail(403, "此班级当前为只读");
}
export function admin(c: C, fresh = false) {
  const current = actor(c);
  if (current.role !== "admin") fail(403, "需要平台管理员权限");
  if (
    fresh &&
    (!current.passkeyAt || Date.now() - current.passkeyAt > 5 * 60_000)
  )
    fail(403, "请使用通行密钥重新验证");
}

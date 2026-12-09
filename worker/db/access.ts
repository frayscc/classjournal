import { HTTPException } from "hono/http-exception";
import { defaultTags } from "../../shared/model";

type Value = string | number | boolean | null;
export type Statement = [string, ...Value[]];
export const uid = () => crypto.randomUUID();
export const statement = (db: D1Database, sql: string, ...values: Value[]) =>
  db
    .prepare(sql)
    .bind(
      ...values.map((value) =>
        typeof value === "boolean" ? Number(value) : value,
      ),
    );
export const first = <T>(db: D1Database, sql: string, ...values: Value[]) =>
  statement(db, sql, ...values).first<T>();
export const all = async <T>(db: D1Database, sql: string, ...values: Value[]) =>
  (await statement(db, sql, ...values).all<T>()).results;
export const batch = (db: D1Database, queries: Statement[]) =>
  queries.length
    ? db.batch(queries.map((query) => statement(db, ...query)))
    : Promise.resolve([]);
export function fail(
  status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 503,
  message: string,
): never {
  throw new HTTPException(status, { message });
}
export function audit(
  actor: string | null,
  action: string,
  target: string | null,
): Statement {
  return [
    "INSERT INTO audit_logs VALUES (?,?,?,?,?)",
    uid(),
    actor,
    action,
    target,
    Date.now(),
  ];
}
export function createWorkspace(
  workspace: string,
  actor: string,
  name: string,
  timezone: string,
  retention: number,
): Statement[] {
  const groups = defaultTags.map(([name, color, labels], position) => ({
    id: uid(),
    name,
    color,
    labels,
    position,
  }));
  const tags = groups.flatMap((group) =>
    group.labels.map((name, position) => ({
      id: uid(),
      name,
      groupId: group.id,
      color: group.color,
      position,
      pinned: Number(position === 0),
      praise: Number(group.name === "表扬激励"),
    })),
  );
  return [
    [
      "INSERT INTO workspaces VALUES (?,?,?,?,?)",
      workspace,
      name,
      timezone,
      retention,
      Date.now(),
    ],
    ["INSERT INTO workspace_members VALUES (?,?,?)", workspace, actor, "owner"],
    [
      `INSERT INTO tag_groups SELECT json_extract(value,'$.id'),?,json_extract(value,'$.name'),json_extract(value,'$.position')
      FROM json_each(?)`,
      workspace,
      JSON.stringify(groups),
    ],
    [
      `INSERT INTO tags SELECT json_extract(value,'$.id'),?,json_extract(value,'$.name'),json_extract(value,'$.color'),
      json_extract(value,'$.groupId'),json_extract(value,'$.position'),json_extract(value,'$.pinned'),0,json_extract(value,'$.praise')
      FROM json_each(?)`,
      workspace,
      JSON.stringify(tags),
    ],
  ];
}

export function discardExpiredEnrollments(email?: string): Statement[] {
  const filter = `SELECT p.user_id FROM platform_users p JOIN invitations i ON i.id=p.invitation_id
    JOIN user u ON u.id=p.user_id WHERE p.status='pending' AND (i.revoked_at IS NOT NULL OR i.expires_at<=?)
    ${email ? "AND u.email=?" : ""}`;
  const inputs = email ? [Date.now(), email] : [Date.now()];
  return [
    [
      `DELETE FROM workspaces WHERE id IN (SELECT workspaceId FROM workspace_members WHERE role='owner' AND userId IN (${filter}))`,
      ...inputs,
    ],
    [`DELETE FROM user WHERE id IN (${filter})`, ...inputs],
  ];
}

import { Hono } from "hono";
import { z } from "zod";
import {
  classroom,
  id,
  name,
  studio,
  tagInput,
  type Classroom,
  type Group,
  type Tag,
  type Workspace,
} from "../../shared/model";
import { actor, body, owner, param, scope, type App } from "../context";
import {
  all,
  audit,
  batch,
  createWorkspace,
  fail,
  first,
  statement,
  uid,
} from "../db/access";

export const workspaces = new Hono<App>();
workspaces.get("/", async (c) =>
  c.json(
    await all<Workspace>(
      c.env.DB,
      `SELECT w.id,w.name,w.timezone,w.retentionDays,m.role FROM workspace_members m
  JOIN workspaces w ON w.id=m.workspaceId WHERE m.userId=? ORDER BY w.createdAt`,
      actor(c).id,
    ),
  ),
);
workspaces.post("/", async (c) => {
  const input = await body(c, studio);
  const workspace = uid();
  await batch(
    c.env.DB,
    createWorkspace(
      workspace,
      actor(c).id,
      input.name,
      input.timezone,
      input.retentionDays,
    ),
  );
  return c.json({ id: workspace }, 201);
});

export const workspaceRoutes = new Hono<App>();
workspaceRoutes.patch("/", async (c) => {
  owner(c);
  const input = await body(c, studio);
  await statement(
    c.env.DB,
    "UPDATE workspaces SET name=?,timezone=?,retentionDays=? WHERE id=?",
    input.name,
    input.timezone,
    input.retentionDays,
    scope(c).workspace,
  ).run();
  return c.json({ ok: true });
});
workspaceRoutes.get("/classes", async (c) => {
  const { workspace, role } = scope(c);
  return c.json(
    await all<Classroom>(
      c.env.DB,
      `SELECT c.id,c.name,c.year,c.grade,c.color,c.icon,c.archived,
    CASE WHEN ?='owner' THEN 'owner' WHEN ?='viewer' THEN 'viewer' ELSE m.role END AS role
    FROM classes c LEFT JOIN class_members m ON m.classId=c.id AND m.userId=?
    WHERE c.workspaceId=? AND (?='owner' OR m.userId IS NOT NULL) ORDER BY c.archived,c.year DESC,c.name`,
      role,
      role,
      actor(c).id,
      workspace,
      role,
    ),
  );
});
workspaceRoutes.post("/classes", async (c) => {
  owner(c);
  const input = await body(c, classroom.extend({ sourceClassId: id.optional() }));
  const classId = uid();
  const workspace = scope(c).workspace;
  const db = c.env.DB;
  if (input.sourceClassId && !await first(db,
    "SELECT 1 FROM classes WHERE workspaceId=? AND id=?", workspace, input.sourceClassId))
    fail(404, "未找到上一学期班级");
  const [created, copied] = await batch(db, [
    [
      "INSERT INTO classes VALUES (?,?,?,?,?,?,?,?)",
      classId, workspace, input.name, input.year, input.grade, input.color, input.icon, input.archived,
    ],
    ...(input.sourceClassId ? [[
      `INSERT INTO class_enrollments(workspaceId,classId,studentId,number,groupName,state)
       SELECT workspaceId,?,studentId,number,groupName,'active' FROM class_enrollments
       WHERE workspaceId=? AND classId=? AND state='active'`,
      classId, workspace, input.sourceClassId,
    ] as [string, string, string, string], audit(actor(c).id, "class.rollover", classId)] : []),
  ]);
  return c.json({ id: classId, copied: copied?.meta.changes ?? 0 }, created.meta.changes ? 201 : 409);
});
workspaceRoutes.patch("/classes/:classId", async (c) => {
  owner(c);
  const input = await body(c, classroom);
  const result = await statement(
    c.env.DB,
    "UPDATE classes SET name=?,year=?,grade=?,color=?,icon=?,archived=? WHERE workspaceId=? AND id=?",
    input.name,
    input.year,
    input.grade,
    input.color,
    input.icon,
    input.archived,
    scope(c).workspace,
    param(c, "classId"),
  ).run();
  if (!result.meta.changes) fail(404, "未找到班级");
  return c.json({ ok: true });
});
workspaceRoutes.get("/tags", async (c) => {
  const workspace = scope(c).workspace;
  const [groups, tags] = await c.env.DB.batch([
    statement(
      c.env.DB,
      "SELECT id,name,position FROM tag_groups WHERE workspaceId=? ORDER BY position,name",
      workspace,
    ),
    statement(
      c.env.DB,
      "SELECT id,name,color,groupId,position,pinned,disabled,praise FROM tags WHERE workspaceId=? ORDER BY pinned DESC,position,name",
      workspace,
    ),
  ]);
  return c.json({
    groups: groups.results as Group[],
    tags: tags.results as Tag[],
  });
});
workspaceRoutes.put("/tags/:id", async (c) => {
  owner(c);
  const workspace = scope(c).workspace;
  const key = c.req.param("id") === "new" ? uid() : param(c, "id");
  const tag = await body(c, tagInput);
  const result = await statement(
    c.env.DB,
    `INSERT INTO tags VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
    name=excluded.name,color=excluded.color,groupId=excluded.groupId,position=excluded.position,pinned=excluded.pinned,disabled=excluded.disabled,
    praise=excluded.praise WHERE tags.workspaceId=excluded.workspaceId`,
    key,
    workspace,
    tag.name,
    tag.color,
    tag.groupId,
    tag.position,
    tag.pinned,
    tag.disabled,
    tag.praise,
  ).run();
  if (!result.meta.changes) fail(404, "未找到标签");
  return c.json({ id: key });
});
workspaceRoutes.delete("/tags/:id", async (c) => {
  owner(c);
  const key = param(c, "id");
  const workspace = scope(c).workspace;
  const [, ...auditValues] = audit(actor(c).id, "tag.delete", key);
  const [deleted] = await batch(c.env.DB, [
    ["DELETE FROM tags WHERE workspaceId=? AND id=?", workspace, key],
    [
      "INSERT INTO audit_logs SELECT ?,?,?,?,? WHERE changes()>0",
      ...auditValues,
    ],
  ]);
  if (!deleted.meta.changes) fail(404, "未找到标签");
  return c.json({ ok: true });
});
workspaceRoutes.put("/groups/:id", async (c) => {
  owner(c);
  const key = c.req.param("id") === "new" ? uid() : param(c, "id");
  const input = await body(
    c,
    z.object({ name, position: z.number().int().min(0).max(9999) }),
  );
  const result = await statement(
    c.env.DB,
    `INSERT INTO tag_groups VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET
    name=excluded.name,position=excluded.position WHERE tag_groups.workspaceId=excluded.workspaceId`,
    key,
    scope(c).workspace,
    input.name,
    input.position,
  ).run();
  if (!result.meta.changes) fail(404, "未找到分组");
  return c.json({ id: key });
});
workspaceRoutes.post("/tags/merge", async (c) => {
  owner(c);
  const { source, target } = await body(
    c,
    z
      .object({ source: id, target: id })
      .refine((value) => value.source !== value.target),
  );
  const workspace = scope(c).workspace;
  const db = c.env.DB;
  if (
    (
      await all(
        db,
        "SELECT id FROM tags WHERE workspaceId=? AND id IN (?,?)",
        workspace,
        source,
        target,
      )
    ).length !== 2
  )
    fail(404, "未找到标签");
  await batch(db, [
    [
      "INSERT OR IGNORE INTO event_tags SELECT workspaceId,eventId,? FROM event_tags WHERE workspaceId=? AND tagId=?",
      target,
      workspace,
      source,
    ],
    ["DELETE FROM tags WHERE workspaceId=? AND id=?", workspace, source],
    audit(actor(c).id, "tag.merge", source),
  ]);
  return c.json({ ok: true });
});
workspaceRoutes.get("/members", async (c) => {
  owner(c);
  return c.json(
    await all(
      c.env.DB,
      `SELECT m.userId,u.name,u.email,m.role,
    (SELECT json_group_array(json_object('classId',cm.classId,'role',cm.role)) FROM class_members cm
    WHERE cm.workspaceId=m.workspaceId AND cm.userId=m.userId) AS permissions
    FROM workspace_members m JOIN user u ON u.id=m.userId WHERE m.workspaceId=? ORDER BY u.name`,
      scope(c).workspace,
    ),
  );
});
workspaceRoutes.put("/members", async (c) => {
  owner(c);
  const input = await body(
    c,
    z.object({
      email: z.email().max(254),
      role: z.enum(["editor", "viewer"]),
      permissions: z
        .array(z.object({ classId: id, role: z.enum(["editor", "viewer"]) }))
        .max(150),
    }),
  );
  const workspace = scope(c).workspace;
  const member = await first<{ id: string; emailVerified: number }>(
    c.env.DB,
    `SELECT u.id,u.email_verified AS emailVerified FROM user u JOIN platform_users p ON p.user_id=u.id WHERE u.email=? AND p.status='active'`,
    input.email.toLowerCase(),
  );
  if (!member) fail(404, "该邮箱没有可用账号");
  if (!member.emailVerified) fail(409, "该账号尚未核验邮箱，请联系平台管理员");
  if (
    await first(
      c.env.DB,
      "SELECT 1 FROM workspace_members WHERE workspaceId=? AND userId=? AND role='owner'",
      workspace,
      member.id,
    )
  )
    fail(400, "所有者的权限不可在此修改");
  await batch(c.env.DB, [
    [
      "INSERT INTO workspace_members VALUES (?,?,?) ON CONFLICT(workspaceId,userId) DO UPDATE SET role=excluded.role WHERE role<>'owner'",
      workspace,
      member.id,
      input.role,
    ],
    [
      "DELETE FROM class_members WHERE workspaceId=? AND userId=?",
      workspace,
      member.id,
    ],
    [
      `INSERT INTO class_members (workspaceId,classId,userId,role) SELECT ?,json_extract(value,'$.classId'),?,json_extract(value,'$.role') FROM json_each(?)`,
      workspace,
      member.id,
      JSON.stringify(input.permissions),
    ],
    audit(actor(c).id, "member.update", member.id),
  ]);
  return c.json({ ok: true });
});
workspaceRoutes.delete("/members/:id", async (c) => {
  owner(c);
  await statement(
    c.env.DB,
    "DELETE FROM workspace_members WHERE workspaceId=? AND userId=? AND role<>'owner'",
    scope(c).workspace,
    param(c, "id"),
  ).run();
  return c.json({ ok: true });
});

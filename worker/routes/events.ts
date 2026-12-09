import { Hono } from "hono";
import { z } from "zod";
import {
  compareStudentNumbers,
  date,
  eventInput,
  id,
  localDate,
  status,
  TRASH_DAYS,
  type Entry,
  type Followup,
} from "../../shared/model";
import {
  actor,
  body,
  classroomScope,
  editable,
  param,
  parse,
  scope,
  type App,
  type C,
} from "../context";
import {
  all,
  audit,
  batch,
  fail,
  first,
  statement,
  uid,
  type Statement,
} from "../db/access";

const filters = z.object({
  from: date.optional(),
  to: date.optional(),
  student: id.optional(),
  tag: id.optional(),
  status: status.optional(),
  q: z.string().trim().max(100).default(""),
  praise: z.enum(["1"]).optional(),
  pending: z.enum(["1"]).optional(),
  classId: id.optional(),
  due: z.enum(["today", "overdue"]).optional(),
  page: z.coerce.number().int().min(0).max(250000).default(0),
  pageSize: z.coerce.number().int().min(1).max(120).default(30),
});
const tagCondition = `EXISTS (SELECT 1 FROM event_tags et JOIN tags t ON t.id=et.tagId AND t.workspaceId=et.workspaceId WHERE et.eventId=e.id AND t.praise=1)`;
type EventRow = Omit<Entry, "studentIds" | "tagIds" | "students" | "tags"> & {
  students: string;
  tags: string;
};
const active = "NOT EXISTS (SELECT 1 FROM event_workflow w WHERE w.eventId=e.id AND w.deletedAt IS NOT NULL)";
const entryFields = `e.id,e.classId,e.date,e.time,e.period,e.title,e.body,e.status,e.createdAt,e.updatedAt,
  (SELECT dueDate FROM event_workflow w WHERE w.eventId=e.id) AS dueDate,
  (SELECT json_group_array(json_object('id',s.id,'name',s.name,'number',ce.number)) FROM event_students es
    JOIN students s ON es.studentId=s.id
    JOIN class_enrollments ce ON ce.studentId=es.studentId AND ce.classId=es.classId AND ce.workspaceId=es.workspaceId
    WHERE es.eventId=e.id) AS students,
  (SELECT json_group_array(json_object('id',t.id,'name',t.name,'color',t.color,'groupId',t.groupId,'position',t.position,'pinned',t.pinned,'disabled',t.disabled,'praise',t.praise))
    FROM event_tags et JOIN tags t ON et.tagId=t.id WHERE et.eventId=e.id) AS tags`;
function hydrate(row: EventRow): Entry {
  const found: { id: string; name: string; number: string }[] = JSON.parse(
    row.students,
  );
  const students = found
    .sort(compareStudentNumbers)
    .map(({ id, name }) => ({ id, name }));
  const tags: Entry["tags"] = JSON.parse(row.tags);
  return {
    ...row,
    students,
    tags,
    studentIds: students.map((item) => item.id),
    tagIds: tags.map((item) => item.id),
  };
}
async function where(c: C, classId?: string) {
  const f = parse(filters, c.req.query());
  const { workspace, role } = scope(c);
  const matches = ["e.workspaceId=?", active];
  classId ??= f.classId;
  const values: (string | number)[] = [workspace];
  if (classId) {
    matches.push("e.classId=?");
    values.push(classId);
  }
  if (role !== "owner") {
    matches.push(
      "EXISTS(SELECT 1 FROM class_members cm WHERE cm.workspaceId=e.workspaceId AND cm.classId=e.classId AND cm.userId=?)",
    );
    values.push(actor(c).id);
  }
  if (f.from) {
    matches.push("e.date>=?");
    values.push(f.from);
  }
  if (f.to) {
    matches.push("e.date<=?");
    values.push(f.to);
  }
  if (f.status) {
    matches.push("e.status=?");
    values.push(f.status);
  }
  if (f.pending) matches.push("e.status IN ('todo','doing')");
  if (f.praise) matches.push(tagCondition);
  if (f.student) {
    matches.push(
      "EXISTS(SELECT 1 FROM event_students s WHERE s.eventId=e.id AND s.studentId=?)",
    );
    values.push(f.student);
  }
  if (f.tag) {
    matches.push(
      "EXISTS(SELECT 1 FROM event_tags t WHERE t.eventId=e.id AND t.tagId=?)",
    );
    values.push(f.tag);
  }
  if (f.q) {
    matches.push(`(instr(lower(e.title),?)>0 OR instr(lower(e.body),?)>0
      OR EXISTS(SELECT 1 FROM event_followups f WHERE f.eventId=e.id AND instr(lower(f.body),?)>0)
      OR EXISTS(SELECT 1 FROM event_tags et JOIN tags t ON t.id=et.tagId WHERE et.eventId=e.id AND instr(lower(t.name),?)>0)
      OR EXISTS(SELECT 1 FROM event_students es JOIN students s ON s.id=es.studentId
        JOIN class_enrollments ce ON ce.studentId=es.studentId AND ce.classId=es.classId
        WHERE es.eventId=e.id AND (instr(lower(s.name),?)>0 OR instr(s.pinyin,?)>0 OR instr(s.initials,?)>0 OR instr(lower(ce.number),?)>0)))`);
    const q = f.q.toLowerCase();
    values.push(q, q, q, q, q, q, q, q);
  }
  if (f.due) {
    matches.push("e.status IN ('todo','doing') AND EXISTS (SELECT 1 FROM event_workflow w WHERE w.eventId=e.id AND w.dueDate" + (f.due === "today" ? "=" : "<") + "?)");
    const workspaceRow = await first<{ timezone: string }>(c.env.DB, "SELECT timezone FROM workspaces WHERE id=?", workspace);
    values.push(localDate(workspaceRow?.timezone));
  }
  return {
    clause: matches.join(" AND "),
    values,
    page: f.page,
    pageSize: f.pageSize,
  };
}
async function list(c: C, classId?: string) {
  const { clause, values, page, pageSize } = await where(c, classId);
  const rows = await all<EventRow>(
    c.env.DB,
    `SELECT ${entryFields} FROM events e WHERE ${clause}
    ORDER BY e.date DESC,e.time DESC,e.id DESC LIMIT ? OFFSET ?`,
    ...values,
    pageSize + 1,
    page * pageSize,
  );
  return c.json({
    entries: rows.slice(0, pageSize).map(hydrate),
    more: rows.length > pageSize,
  });
}
async function statistics(c: C, classId?: string) {
  const { clause, values } = await where(c, classId);
  const base = `WITH filtered AS (SELECT e.id,e.date,e.status FROM events e WHERE ${clause})`;
  const db = c.env.DB;
  const [summary, tags, trend] = await db.batch([
    statement(
      db,
      base +
        ` SELECT count(*) AS total,COALESCE(sum(status IN ('todo','doing')),0) AS pending,
      (SELECT count(DISTINCT es.studentId) FROM event_students es JOIN filtered f ON es.eventId=f.id) AS students,
      (SELECT count(*) FROM event_students es JOIN filtered f ON es.eventId=f.id) AS links,
      (SELECT count(*) FROM filtered e WHERE ${tagCondition}) AS praise FROM filtered`,
      ...values,
    ),
    statement(
      db,
      base +
        " SELECT t.id,t.name,t.color,count(*) AS count FROM filtered f JOIN event_tags et ON et.eventId=f.id JOIN tags t ON t.id=et.tagId GROUP BY t.id ORDER BY count DESC,t.name",
      ...values,
    ),
    statement(
      db,
      base +
        " SELECT date,count(*) AS count FROM filtered GROUP BY date ORDER BY date",
      ...values,
    ),
  ]);
  return c.json({
    summary: summary.results[0],
    tags: tags.results,
    trend: trend.results,
  });
}
function associationRows(
  workspace: string,
  classId: string,
  event: string,
  input: z.output<typeof eventInput>,
  expectedAt?: number,
): Statement[] {
  const guard = expectedAt === undefined ? "" :
    " WHERE EXISTS (SELECT 1 FROM events WHERE id=? AND updatedAt=?)";
  const version = expectedAt === undefined ? [] : [event, expectedAt];
  return [
    [
      "INSERT OR IGNORE INTO event_students SELECT ?,?,?,value FROM json_each(?)" + guard,
      workspace,
      classId,
      event,
      JSON.stringify(input.studentIds),
      ...version,
    ],
    [
      "INSERT OR IGNORE INTO event_tags SELECT ?,?,value FROM json_each(?)" + guard,
      workspace,
      event,
      JSON.stringify(input.tagIds),
      ...version,
    ],
  ];
}
async function eventInClass(c: C, eventId: string) {
  const result = await first<EventRow>(
    c.env.DB,
    `SELECT ${entryFields} FROM events e WHERE e.workspaceId=? AND e.classId=? AND e.id=? AND ${active}`,
    scope(c).workspace,
    classroomScope(c).id,
    eventId,
  );
  if (!result) fail(404, "未找到事件");
  return hydrate(result);
}
export const workspaceEvents = new Hono<App>();
workspaceEvents.get("/", (c) => list(c));
workspaceEvents.get("/stats", (c) => statistics(c));
workspaceEvents.get("/deadline-summary", async (c) => {
  const { workspace, role } = scope(c);
  const zone = await first<{ timezone: string }>(c.env.DB, "SELECT timezone FROM workspaces WHERE id=?", workspace);
  const today = localDate(zone?.timezone);
  const counts = await first<{ today: number; overdue: number }>(c.env.DB,
    `SELECT coalesce(sum(w.dueDate=?),0) AS today,coalesce(sum(w.dueDate<?),0) AS overdue
     FROM event_workflow w JOIN events e ON e.id=w.eventId
     WHERE w.dueDate<=? AND w.deletedAt IS NULL AND e.workspaceId=? AND e.status IN ('todo','doing')
     AND (?='owner' OR EXISTS (SELECT 1 FROM class_members m WHERE m.classId=e.classId AND m.userId=?))`,
    today, today, today, workspace, role, actor(c).id);
  return c.json(counts ?? { today: 0, overdue: 0 });
});
workspaceEvents.get("/search-students", async (c) => {
  const { workspace, role } = scope(c);
  const { q } = parse(filters, c.req.query());
  if (!q) return c.json([]);
  const rows = await all<{
    id: string;
    name: string;
    classId: string;
    number: string;
    className: string;
  }>(
    c.env.DB,
    `SELECT s.id,s.name,ce.classId,ce.number,c.name AS className FROM students s
    JOIN class_enrollments ce ON ce.studentId=s.id JOIN classes c ON c.id=ce.classId
    WHERE s.workspaceId=? AND (?='owner' OR EXISTS(SELECT 1 FROM class_members cm WHERE cm.classId=ce.classId AND cm.userId=?))
    AND (instr(lower(s.name),?)>0 OR instr(s.pinyin,?)>0 OR instr(s.initials,?)>0 OR instr(lower(ce.number),?)>0)
    ORDER BY c.name,c.id,
      CASE WHEN ce.number NOT GLOB '*[^0-9]*' THEN length(ltrim(ce.number,'0')) END,
      CASE WHEN ce.number NOT GLOB '*[^0-9]*' THEN ltrim(ce.number,'0') END,
      ce.number COLLATE NOCASE LIMIT 30`,
    workspace,
    role,
    actor(c).id,
    ...Array<string>(4).fill(q.toLowerCase()),
  );
  return c.json(
    rows.sort(
      (a, b) =>
        a.className.localeCompare(b.className, "zh-CN") ||
        a.classId.localeCompare(b.classId) ||
        compareStudentNumbers(a, b),
    ),
  );
});
export const events = new Hono<App>();
events.get("/", (c) => list(c, classroomScope(c).id));
events.get("/stats", (c) => statistics(c, classroomScope(c).id));
events.post("/", async (c) => {
  editable(c);
  const input = await body(c, eventInput);
  const workspace = scope(c).workspace;
  const classId = classroomScope(c).id;
  const eventId = uid();
  const now = Date.now();
  await batch(c.env.DB, [
    [
      "INSERT INTO events VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
      eventId,
      workspace,
      classId,
      input.date,
      input.time,
      input.period,
      input.title,
      input.body,
      input.status,
      actor(c).id,
      now,
      actor(c).id,
      now,
    ],
    ...associationRows(workspace, classId, eventId, input),
  ]);
  return c.json({ id: eventId }, 201);
});
events.post("/bulk", async (c) => {
  editable(c);
  const input = await body(
    c,
    z.object({
      ids: z.array(id).min(1).max(200),
      action: z.enum(["delete", "tag"]),
      tag: id.optional(),
    }),
  );
  const { workspace } = scope(c);
  const classId = classroomScope(c).id;
  const target = JSON.stringify(input.ids);
  const limit = "workspaceId=? AND classId=? AND id IN (SELECT value FROM json_each(?)) AND id NOT IN (SELECT eventId FROM event_workflow WHERE deletedAt IS NOT NULL)";
  const count = await first<{ total: number }>(
    c.env.DB,
    "SELECT count(*) AS total FROM events WHERE " + limit,
    workspace,
    classId,
    target,
  );
  if (count?.total !== new Set(input.ids).size) fail(404, "所选事件已变化");
  if (
    input.action === "tag" &&
    (!input.tag ||
      !(await first(
        c.env.DB,
        "SELECT 1 FROM tags WHERE workspaceId=? AND id=? AND disabled=0",
        workspace,
        input.tag,
      )))
  )
    fail(400, "请选择可用标签");
  const queries: Statement[] =
    input.action === "delete"
      ? [[`INSERT INTO event_workflow(eventId,deletedAt) SELECT id,? FROM events WHERE ${limit} ON CONFLICT(eventId) DO UPDATE SET deletedAt=excluded.deletedAt`, Date.now(), workspace, classId, target]]
      : [
          [
            "INSERT OR IGNORE INTO event_tags SELECT workspaceId,id,? FROM events WHERE " +
              limit,
            input.tag!,
            workspace,
            classId,
            target,
          ],
          [
            "UPDATE events SET updatedAt=max(?,updatedAt+1),updatedBy=? WHERE " + limit,
            Date.now(),
            actor(c).id,
            workspace,
            classId,
            target,
          ],
        ];
  await batch(c.env.DB, [
    ...queries,
    audit(actor(c).id, "event.bulk." + input.action, classId),
  ]);
  return c.json({ ok: true });
});
events.get("/trash", async (c) => {
  editable(c);
  const rows = await all<EventRow & { deletedAt: number }>(c.env.DB,
    `SELECT ${entryFields},w.deletedAt FROM events e JOIN event_workflow w ON w.eventId=e.id
    WHERE e.workspaceId=? AND e.classId=? AND w.deletedAt>? ORDER BY w.deletedAt DESC LIMIT 100`,
    scope(c).workspace, classroomScope(c).id, Date.now()-TRASH_DAYS*86_400_000);
  return c.json(rows.map(hydrate));
});
events.post("/:id/restore", async (c) => {
  editable(c);
  const eventId = param(c, "id");
  const [restored] = await batch(c.env.DB, [
    [`UPDATE event_workflow SET deletedAt=NULL WHERE eventId IN
      (SELECT id FROM events WHERE workspaceId=? AND classId=? AND id=?) AND deletedAt>?`,
      scope(c).workspace, classroomScope(c).id, eventId, Date.now()-TRASH_DAYS*86_400_000],
    audit(actor(c).id, "event.restore", eventId),
  ]);
  if (!restored.meta.changes) fail(404, "未找到可恢复的事件");
  return c.json({ ok: true });
});
events.patch("/:id/deadline", async (c) => {
  editable(c);
  const eventId = param(c, "id");
  const { dueDate } = await body(c, z.object({ dueDate: date.nullable() }));
  const [result] = await batch(c.env.DB, [
    [`UPDATE events AS e SET updatedAt=max(?,updatedAt+1),updatedBy=?,
      status=CASE WHEN ? IS NOT NULL AND status='none' THEN 'todo' ELSE status END
      WHERE workspaceId=? AND classId=? AND id=? AND ${active}`,
      Date.now(), actor(c).id, dueDate, scope(c).workspace, classroomScope(c).id, eventId],
    [`INSERT INTO event_workflow(eventId,dueDate) SELECT ?,? WHERE changes()>0
      ON CONFLICT(eventId) DO UPDATE SET dueDate=excluded.dueDate`, eventId, dueDate],
  ]);
  if (!result.meta.changes) fail(404, "未找到事件");
  return c.json({ ok: true });
});
events.get("/:id", async (c) => {
  const entry = await eventInClass(c, param(c, "id"));
  const followups = await all<Followup>(
    c.env.DB,
    `SELECT f.id,f.body,f.status,f.occurredAt,COALESCE(u.name,'已删除账号') AS author
    FROM event_followups f LEFT JOIN user u ON f.createdBy=u.id WHERE f.workspaceId=? AND f.eventId=? ORDER BY f.occurredAt,f.id`,
    scope(c).workspace,
    entry.id,
  );
  return c.json({ entry, followups });
});
events.put("/:id", async (c) => {
  editable(c);
  const eventId = param(c, "id");
  await eventInClass(c, eventId);
  const input = await body(c, eventInput.and(z.object({
    expectedAt: z.number().int().nonnegative(),
  })));
  const workspace = scope(c).workspace;
  const classId = classroomScope(c).id;
  const updates = await batch(c.env.DB, [
    [
      "DELETE FROM event_students WHERE workspaceId=? AND classId=? AND eventId=? AND EXISTS (SELECT 1 FROM events WHERE id=? AND updatedAt=?)",
      workspace, classId, eventId, eventId, input.expectedAt,
    ],
    [
      "DELETE FROM event_tags WHERE workspaceId=? AND eventId=? AND EXISTS (SELECT 1 FROM events WHERE id=? AND updatedAt=?)",
      workspace, eventId, eventId, input.expectedAt,
    ],
    ...associationRows(workspace, classId, eventId, input, input.expectedAt),
    [
      "UPDATE events SET date=?,time=?,period=?,title=?,body=?,status=?,updatedBy=?,updatedAt=max(?,updatedAt+1) WHERE workspaceId=? AND classId=? AND id=? AND updatedAt=?",
      input.date,
      input.time,
      input.period,
      input.title,
      input.body,
      input.status,
      actor(c).id,
      Date.now(),
      workspace,
      classId,
      eventId,
      input.expectedAt,
    ],
  ]);
  if (!updates.at(-1)?.meta.changes)
    fail(409, "这条事件已有更新。请保留当前内容，重新打开事件后再编辑");
  return c.json({ id: eventId });
});
events.delete("/:id", async (c) => {
  editable(c);
  const eventId = param(c, "id");
  await eventInClass(c, eventId);
  await batch(c.env.DB, [
    [
      `INSERT INTO event_workflow(eventId,deletedAt) SELECT id,? FROM events e WHERE workspaceId=? AND classId=? AND id=? AND ${active} ON CONFLICT(eventId) DO UPDATE SET deletedAt=excluded.deletedAt`,
      Date.now(),
      scope(c).workspace,
      classroomScope(c).id,
      eventId,
    ],
    audit(actor(c).id, "event.delete", eventId),
  ]);
  return c.json({ ok: true });
});
events.post("/:id/followups", async (c) => {
  editable(c);
  const entry = await eventInClass(c, param(c, "id"));
  const input = await body(
    c,
    z.object({
      body: z.string().trim().min(1).max(12000),
      status,
      occurredAt: z.number().int().min(0).max(8_640_000_000_000_000).optional(),
    }),
  );
  const now = Date.now();
  const workspace = scope(c).workspace;
  await batch(c.env.DB, [
    [
      `INSERT INTO event_followups SELECT ?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM events e WHERE id=? AND ${active})`,
      uid(),
      workspace,
      entry.id,
      input.body,
      input.status,
      input.occurredAt ?? now,
      actor(c).id,
      entry.id,
    ],
    [
      `UPDATE events AS e SET status=?,updatedAt=max(?,updatedAt+1),updatedBy=? WHERE workspaceId=? AND id=? AND ${active}`,
      input.status,
      now,
      actor(c).id,
      workspace,
      entry.id,
    ],
  ]);
  return c.json({ ok: true }, 201);
});

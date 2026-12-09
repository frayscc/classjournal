import { Hono } from "hono";
import { z } from "zod";
import { backupJsonLimit } from "../../shared/backup";
import {
  classroom,
  color,
  date,
  id,
  name,
  status,
  studio,
  student,
  tagInput,
  time,
} from "../../shared/model";
import { actor, body, owner, scope, type App, type C } from "../context";
import {
  audit,
  batch,
  fail,
  first,
  statement,
  uid,
  type Statement,
} from "../db/access";

const checkbox = z.union([z.literal(0), z.literal(1)]);
const millis = z.number().int().min(0).max(8_640_000_000_000_000);
const schemas = {
  classes: classroom
    .omit({ archived: true })
    .extend({ id, archived: checkbox }),
  students: z.object({
    id,
    name,
    pinyin: z.string().max(400),
    initials: z.string().max(100),
    notes: student.shape.notes,
    gender: student.shape.gender,
  }),
  class_enrollments: student
    .pick({ number: true, groupName: true, state: true })
    .extend({ classId: id, studentId: id }),
  tag_groups: z.object({ id, name, position: tagInput.shape.position }),
  tags: z.object({
    id,
    name,
    color,
    groupId: id.nullable(),
    position: tagInput.shape.position,
    pinned: checkbox,
    disabled: checkbox,
    praise: checkbox,
  }),
  events: z.object({
    id,
    classId: id,
    date,
    time: time.nullable(),
    period: z.string().max(30),
    title: z.string().max(120),
    body: z.string().max(12000),
    status,
    createdAt: millis,
    updatedAt: millis,
    dueDate: date.nullable().default(null),
  }),
  event_students: z.object({ classId: id, eventId: id, studentId: id }),
  event_tags: z.object({ eventId: id, tagId: id }),
  event_followups: z.object({
    id,
    eventId: id,
    body: z.string().min(1).max(12000),
    status,
    occurredAt: millis,
  }),
};
const backup = z.object({
  version: z.literal(1),
  workspace: studio,
  classes: z.array(schemas.classes).max(2000),
  students: z.array(schemas.students).max(20000),
  class_enrollments: z.array(schemas.class_enrollments).max(40000),
  tag_groups: z.array(schemas.tag_groups).max(2000),
  tags: z.array(schemas.tags).max(5000),
  events: z.array(schemas.events).max(50000),
  event_students: z.array(schemas.event_students).max(150000),
  event_tags: z.array(schemas.event_tags).max(150000),
  event_followups: z.array(schemas.event_followups).max(50000),
});
type Backup = z.output<typeof backup>;
type Table = keyof typeof schemas;
const tables = Object.keys(schemas) as Table[];
const primaryReferences: Partial<Record<string, Table>> = {
  classId: "classes",
  studentId: "students",
  tagId: "tags",
  groupId: "tag_groups",
  eventId: "events",
};
function inspect(payload: Backup) {
  const counts = Object.fromEntries(
    tables.map((key) => [key, payload[key].length]),
  );
  const identifiers = new Map<Table, Set<string>>();
  for (const table of tables) {
    const values = payload[table].flatMap((row) =>
      "id" in row ? [row.id] : [],
    );
    if (new Set(values).size !== values.length) fail(409, "备份包含重复 ID");
    identifiers.set(table, new Set(values));
  }
  for (const key of tables) {
    for (const row of payload[key]) {
      for (const [column, value] of Object.entries(row)) {
        const table = primaryReferences[column];
        if (
          table &&
          typeof value === "string" &&
          !identifiers.get(table)?.has(value)
        )
          fail(409, "备份包含无效关联");
      }
    }
  }
  const enrollments = new Set(
    payload.class_enrollments.map((row) => JSON.stringify([row.classId, row.studentId])),
  );
  const eventClasses = new Map(
    payload.events.map((row) => [row.id, row.classId]),
  );
  if (
    payload.event_students.some(
      (row) =>
        !enrollments.has(JSON.stringify([row.classId, row.studentId])) ||
        eventClasses.get(row.eventId) !== row.classId,
    )
  )
    fail(409, "备份的学生班级关联不一致");
  function unique<T>(rows: T[], key: (row: T) => string) {
    if (new Set(rows.map(key)).size !== rows.length)
      fail(409, "备份包含重复名称、学号或关联");
  }
  unique(payload.classes, (row) =>
    JSON.stringify([row.year, row.grade, row.name]),
  );
  unique(payload.class_enrollments, (row) =>
    JSON.stringify([row.classId, row.number]),
  );
  unique(payload.class_enrollments, (row) => JSON.stringify([row.classId, row.studentId]));
  unique(payload.tag_groups, (row) => row.name);
  unique(payload.tags, (row) => row.name);
  unique(payload.event_students, (row) => JSON.stringify([row.eventId, row.studentId]));
  unique(payload.event_tags, (row) => JSON.stringify([row.eventId, row.tagId]));
  return { counts };
}
function backupMetrics(c: C, results: D1Result[]) {
  const sum = (metric: "duration" | "rows_read" | "rows_written") =>
    results.reduce((total, result) => total + (result.meta[metric] ?? 0), 0);
  c.header("Server-Timing", "d1;dur=" + sum("duration").toFixed(2));
  c.header("X-D1-Rows-Read", String(sum("rows_read")));
  c.header("X-D1-Rows-Written", String(sum("rows_written")));
}
export const exportRoutes = new Hono<App>();
exportRoutes.get("/", async (c) => {
  owner(c);
  const workspace = scope(c).workspace;
  const db = c.env.DB;
  const active = " NOT IN (SELECT eventId FROM event_workflow WHERE deletedAt IS NOT NULL)";
  const results = await db.batch([
    statement(
      db,
      "SELECT name,timezone,retentionDays FROM workspaces WHERE id=?",
      workspace,
    ),
    ...tables.map((table) =>
      statement(
        db,
        "SELECT " +
          Object.keys(schemas[table].shape).map((key) =>
            key === "dueDate" ? "(SELECT dueDate FROM event_workflow WHERE eventId=events.id) AS dueDate" : key,
          ).join(",") +
          " FROM " +
          table +
          " WHERE workspaceId=?" + (table === "events" ? " AND id" + active :
            table.startsWith("event_") ? " AND eventId" + active : ""),
        workspace,
      ),
    ),
  ]);
  const payload = {
    version: 1,
    workspace: results[0].results[0],
    ...Object.fromEntries(
      tables.map((table, i) => [table, results[i + 1].results]),
    ),
  };
  if (!backup.safeParse(payload).success)
    fail(413, "当前工作空间超过 JSON 备份的可恢复范围");
  const json = JSON.stringify(payload);
  if (new TextEncoder().encode(json).byteLength > backupJsonLimit)
    fail(413, "当前工作空间超过 8 MB 备份容量");
  backupMetrics(c, results);
  return c.body(json, 200, { "Content-Type": "application/json; charset=utf-8" });
});
export const restore = new Hono<App>();
restore.post("/", async (c) => {
  const input = await body(
    c,
    z.object({ mode: z.enum(["preview", "restore"]), backup }),
  );
  const payload = input.backup;
  const report = inspect(payload);
  const db = c.env.DB;
  const user = actor(c).id;
  const conflicts = await first(
    db,
    `SELECT 1 FROM workspaces w JOIN workspace_members m ON m.workspaceId=w.id WHERE m.userId=? AND w.name=?`,
    user,
    payload.workspace.name,
  );
  if (input.mode === "preview")
    return c.json({
      ...report,
      conflict: !!conflicts,
      name: payload.workspace.name,
    });
  const workspace = uid();
  const targetName = conflicts
    ? payload.workspace.name.slice(0, 72) + "（恢复）"
    : payload.workspace.name;
  const maps = new Map(
    tables.map((table) => [
      table,
      new Map(
        payload[table].flatMap((row) =>
          "id" in row ? [[row.id, uid()] as const] : [],
        ),
      ),
    ]),
  );
  const queries: Statement[] = [
    [
      "INSERT INTO workspaces VALUES (?,?,?,?,?)",
      workspace,
      targetName,
      payload.workspace.timezone,
      payload.workspace.retentionDays,
      Date.now(),
    ],
    ["INSERT INTO workspace_members VALUES (?,?,?)", workspace, user, "owner"],
  ];
  for (const table of tables) {
    const fields = Object.keys(schemas[table].shape).filter((key) => key !== "dueDate");
    const extra =
      table === "events"
        ? ["createdBy", "updatedBy"]
        : table === "event_followups"
          ? ["createdBy"]
          : [];
    const writeRow = (row: Backup[Table][number]) =>
      Object.fromEntries(
        Object.entries(row).map(([column, value]) => {
          const reference = column === "id" ? table : primaryReferences[column];
          return [
            column,
            reference && typeof value === "string"
              ? maps.get(reference)?.get(value)
              : value,
          ];
        }),
      );
    let group: string[] = [];
    let size = 2;
    const encoder = new TextEncoder();
    const write = () => {
      if (!group.length) return;
      queries.push([
        `INSERT INTO ${table} (workspaceId,${[...fields, ...extra].join(",")})
        SELECT ?,${[...fields.map((key) => "json_extract(value,'$." + key + "')"), ...extra.map(() => "?")].join(",")} FROM json_each(?)`,
        workspace,
        ...extra.map(() => user),
        "[" + group.join(",") + "]",
      ]);
      group = [];
      size = 2;
    };
    for (const row of payload[table]) {
      const json = JSON.stringify(writeRow(row));
      const next = encoder.encode(json).byteLength + 1;
      if (size + next > 750_000) write();
      group.push(json);
      size += next;
    }
    write();
  }
  const deadlines = payload.events.flatMap((event) => event.dueDate
    ? [{ id: maps.get("events")!.get(event.id), dueDate: event.dueDate }] : []);
  for (let index = 0; index < deadlines.length; index += 1000) {
    queries.push([
      `INSERT INTO event_workflow(eventId,dueDate)
       SELECT json_extract(value,'$.id'),json_extract(value,'$.dueDate') FROM json_each(?)`,
      JSON.stringify(deadlines.slice(index, index + 1000)),
    ]);
  }
  const restored = await batch(db, [...queries, audit(user, "workspace.restore", workspace)]);
  backupMetrics(c, restored);
  return c.json({ id: workspace, name: targetName }, 201);
});

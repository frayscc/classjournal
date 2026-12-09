import { Hono } from "hono";
import { z } from "zod";
import { pinyin } from "pinyin-pro";
import {
  compareStudentNumbers,
  student,
  studentGender,
  id,
  type Student,
} from "../../shared/model";
import {
  body,
  classroomScope,
  editable,
  owner,
  param,
  scope,
  type App,
} from "../context";
import { all, batch, fail, first, statement, uid, type Statement } from "../db/access";

const selection = `SELECT s.id,s.name,s.pinyin,s.initials,s.notes,s.gender,e.classId,e.number,e.groupName,e.state
  FROM class_enrollments e JOIN students s ON s.id=e.studentId AND s.workspaceId=e.workspaceId`;
export const students = new Hono<App>();
students.get("/", async (c) => {
  const rows = await all<Student>(
    c.env.DB,
    selection + " WHERE e.workspaceId=? AND e.classId=?",
    scope(c).workspace,
    classroomScope(c).id,
  );
  return c.json(rows.sort(compareStudentNumbers));
});
students.get("/:id", async (c) => {
  const item = await first<Student>(
    c.env.DB,
    selection + " WHERE e.workspaceId=? AND e.classId=? AND s.id=?",
    scope(c).workspace,
    classroomScope(c).id,
    param(c, "id"),
  );
  if (!item) fail(404, "未找到学生");
  return c.json(item);
});
students.post("/", async (c) => {
  owner(c);
  editable(c);
  const source = await body(
    c,
    z.object({
      rows: z.array(student).max(500),
      groupUpdates: z.array(z.object({
        id,
        number: student.shape.number,
        name: student.shape.name,
        previous: z.string().max(40),
        groupName: z.string().trim().min(1).max(40),
      })).max(500).default([]),
    }).refine(({ rows, groupUpdates }) =>
      rows.length + groupUpdates.length > 0 && rows.length + groupUpdates.length <= 500,
    ),
  );
  const workspace = scope(c).workspace;
  const classId = classroomScope(c).id;
  const rows = source.rows.map((row) => ({
    ...row,
    id: uid(),
    pinyin: pinyin(row.name, { toneType: "none", separator: "" }).toLowerCase(),
    initials: pinyin(row.name, {
      toneType: "none",
      pattern: "first",
      separator: "",
    }).toLowerCase(),
  }));
  const payload = JSON.stringify(rows);
  const numbers = [...rows, ...source.groupUpdates].map((row) => row.number);
  if (new Set(numbers).size !== numbers.length)
    fail(409, "名单包含重复学号");
  const writes: Statement[] = rows.length ? [
    [
      `INSERT INTO students (id,workspaceId,name,pinyin,initials,notes,gender) SELECT json_extract(value,'$.id'),?,json_extract(value,'$.name'),json_extract(value,'$.pinyin'),
      json_extract(value,'$.initials'),json_extract(value,'$.notes'),json_extract(value,'$.gender') FROM json_each(?)`,
      workspace,
      payload,
    ],
    [
      `INSERT INTO class_enrollments SELECT ?,?,json_extract(value,'$.id'),json_extract(value,'$.number'),
      json_extract(value,'$.groupName'),json_extract(value,'$.state') FROM json_each(?)`,
      workspace,
      classId,
      payload,
    ],
  ] : [];
  if (source.groupUpdates.length) {
    writes.push([
      `WITH imported AS (
        SELECT json_extract(value,'$.id') AS studentId,
          json_extract(value,'$.number') AS number,
          json_extract(value,'$.name') AS name,
          json_extract(value,'$.previous') AS previous,
          json_extract(value,'$.groupName') AS groupName
        FROM json_each(?)
      )
      UPDATE class_enrollments AS e SET groupName=imported.groupName
      FROM imported JOIN students s ON s.id=imported.studentId AND s.name=imported.name
      WHERE e.workspaceId=? AND e.classId=? AND e.studentId=imported.studentId
        AND e.number=imported.number AND e.groupName=imported.previous
        AND e.groupName<>imported.groupName
        AND EXISTS (SELECT 1 FROM classes c WHERE c.id=e.classId AND c.archived=0)`,
      JSON.stringify(source.groupUpdates),
      workspace,
      classId,
    ]);
  }
  const writesResult = await batch(c.env.DB, writes);
  const updated = source.groupUpdates.length ? (writesResult.at(-1)?.meta.changes ?? 0) : 0;
  return c.json({ count: rows.length, updated, skipped: source.groupUpdates.length - updated }, 201);
});
students.patch("/gender", async (c) => {
  owner(c);
  editable(c);
  const { changes } = await body(
    c,
    z.object({
      changes: z
        .array(z.object({ id, gender: studentGender }))
        .min(1)
        .max(500),
    }),
  );
  if (new Set(changes.map((row) => row.id)).size !== changes.length)
    fail(400, "名单中有重复学生");
  const result = await statement(
    c.env.DB,
    `WITH selected AS (
      SELECT json_extract(value,'$.id') id, json_extract(value,'$.gender') gender FROM json_each(?)
    )
    UPDATE students AS s SET gender=(SELECT selected.gender FROM selected WHERE selected.id=s.id)
    WHERE s.workspaceId=? AND s.id IN (SELECT id FROM selected)
      AND NOT EXISTS (
        SELECT 1 FROM selected x WHERE NOT EXISTS (
          SELECT 1 FROM class_enrollments ce
          JOIN classes cl ON cl.id=ce.classId AND cl.workspaceId=ce.workspaceId AND cl.archived=0
          WHERE ce.studentId=x.id AND ce.workspaceId=s.workspaceId AND ce.classId=?
        )
      )`,
    JSON.stringify(changes),
    scope(c).workspace,
    classroomScope(c).id,
  ).run();
  if (result.meta.changes !== changes.length)
    fail(409, "名单已变化，请刷新后重试");
  return c.json({ count: result.meta.changes });
});
students.patch("/:id", async (c) => {
  owner(c);
  editable(c);
  const input = await body(
    c,
    student.extend({ gender: studentGender.optional() }),
  );
  const studentId = param(c, "id");
  const workspace = scope(c).workspace;
  const classId = classroomScope(c).id;
  if (
    !(await first(
      c.env.DB,
      "SELECT 1 FROM class_enrollments WHERE workspaceId=? AND classId=? AND studentId=?",
      workspace,
      classId,
      studentId,
    ))
  )
    fail(404, "未找到学生");
  await batch(c.env.DB, [
    [
      "UPDATE students SET name=?,pinyin=?,initials=?,notes=?,gender=coalesce(?,gender) WHERE workspaceId=? AND id=?",
      input.name,
      pinyin(input.name, { toneType: "none", separator: "" }).toLowerCase(),
      pinyin(input.name, {
        toneType: "none",
        pattern: "first",
        separator: "",
      }).toLowerCase(),
      input.notes,
      input.gender ?? null,
      workspace,
      studentId,
    ],
    [
      "UPDATE class_enrollments SET number=?,groupName=?,state=? WHERE workspaceId=? AND classId=? AND studentId=?",
      input.number,
      input.groupName,
      input.state,
      workspace,
      classId,
      studentId,
    ],
  ]);
  return c.json({ ok: true });
});
students.post("/:id/transfer", async (c) => {
  owner(c);
  editable(c);
  const input = await body(
    c,
    z.object({
      classId: id,
      number: student.shape.number,
      groupName: student.shape.groupName,
      state: z.enum(["transferred", "graduated"]),
    }),
  );
  const studentId = param(c, "id");
  const workspace = scope(c).workspace;
  const classId = classroomScope(c).id;
  if (input.classId === classId) fail(400, "请选择另一个班级");
  const db = c.env.DB;
  if (
    !(await first(
      db,
      "SELECT 1 FROM class_enrollments WHERE workspaceId=? AND classId=? AND studentId=?",
      workspace,
      classId,
      studentId,
    ))
  )
    fail(404, "未找到学生");
  if (
    !(await first(
      db,
      "SELECT 1 FROM classes WHERE workspaceId=? AND id=? AND archived=0",
      workspace,
      input.classId,
    ))
  )
    fail(404, "目标班级不可用");
  await batch(db, [
    [
      "INSERT INTO class_enrollments VALUES (?,?,?,?,?,?)",
      workspace,
      input.classId,
      studentId,
      input.number,
      input.groupName,
      "incoming",
    ],
    [
      "UPDATE class_enrollments SET state=? WHERE workspaceId=? AND classId=? AND studentId=?",
      input.state,
      workspace,
      classId,
      studentId,
    ],
  ]);
  return c.json({ ok: true });
});
students.delete("/:id", async (c) => {
  owner(c);
  editable(c);
  const studentId = param(c, "id");
  const workspace = scope(c).workspace;
  const classId = classroomScope(c).id;
  await statement(
    c.env.DB,
    `DELETE FROM students WHERE workspaceId=? AND id=?
    AND EXISTS(SELECT 1 FROM class_enrollments WHERE workspaceId=? AND classId=? AND studentId=?)`,
    workspace,
    studentId,
    workspace,
    classId,
    studentId,
  ).run();
  return c.json({ ok: true });
});

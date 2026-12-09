import { Hono } from "hono";
import { z } from "zod";
import { pinyin } from "pinyin-pro";
import { student, id, type Student } from "../../shared/model";
import {
  body,
  classroomScope,
  editable,
  owner,
  param,
  scope,
  type App,
} from "../context";
import { all, batch, fail, first, statement, uid } from "../db/access";

const selection = `SELECT s.id,s.name,s.pinyin,s.initials,s.notes,e.classId,e.number,e.groupName,e.state
  FROM class_enrollments e JOIN students s ON s.id=e.studentId AND s.workspaceId=e.workspaceId`;
export const students = new Hono<App>();
students.get("/", async (c) =>
  c.json(
    await all<Student>(
      c.env.DB,
      selection +
        " WHERE e.workspaceId=? AND e.classId=? ORDER BY e.number COLLATE NOCASE",
      scope(c).workspace,
      classroomScope(c).id,
    ),
  ),
);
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
    z.object({ rows: z.array(student).min(1).max(500) }),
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
  if (new Set(rows.map((row) => row.number)).size !== rows.length)
    fail(409, "名单包含重复学号");
  await batch(c.env.DB, [
    [
      `INSERT INTO students (id,workspaceId,name,pinyin,initials,notes) SELECT json_extract(value,'$.id'),?,json_extract(value,'$.name'),json_extract(value,'$.pinyin'),
      json_extract(value,'$.initials'),json_extract(value,'$.notes') FROM json_each(?)`,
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
  ]);
  return c.json({ count: rows.length }, 201);
});
students.patch("/:id", async (c) => {
  owner(c);
  editable(c);
  const input = await body(c, student);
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
      "UPDATE students SET name=?,pinyin=?,initials=?,notes=? WHERE workspaceId=? AND id=?",
      input.name,
      pinyin(input.name, { toneType: "none", separator: "" }).toLowerCase(),
      pinyin(input.name, {
        toneType: "none",
        pattern: "first",
        separator: "",
      }).toLowerCase(),
      input.notes,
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

import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import {
  compareStudentNumbers,
  eventInput,
  eventTitle,
  localDate,
} from "../shared/model.ts";
import {
  parseQuickEntry,
  quickCompletionAt,
  quickEntryText,
} from "../shared/quick-entry.ts";
import { parseCsv, readSheet } from "../src/features/sheets.ts";

test("学号按数字顺序排序并保留原文字", () => {
  const rows = ["A10", "10", "2", "001", "A2"].map((number) => ({ number }));
  assert.deepEqual(
    rows.sort(compareStudentNumbers).map((row) => row.number),
    ["001", "2", "10", "A2", "A10"],
  );
});
test("按工作空间时区得到业务日期", () => {
  const instant = new Date("2026-12-08T17:15:00Z");
  assert.equal(localDate("Asia/Shanghai", instant), "2026-12-09");
  assert.equal(localDate("America/Los_Angeles", instant), "2026-12-08");
});
test("支持班级事件和只选标签的记录，拒绝空记录与无效日期", () => {
  const draft = { date: "2026-12-09", title: "班会" };
  assert.equal(eventInput.parse(draft).studentIds.length, 0);
  assert.equal(
    eventInput.safeParse({ date: draft.date, tagIds: [crypto.randomUUID()] })
      .success,
    true,
  );
  assert.equal(eventInput.safeParse({ date: draft.date }).success, false);
  assert.equal(
    eventInput.safeParse({ ...draft, date: "2026-02-29" }).success,
    false,
  );
  assert.equal(
    eventInput.safeParse({ ...draft, time: "24:05" }).success,
    false,
  );
  assert.equal(
    eventTitle({
      title: "",
      tags: [{ name: "课堂表现" }],
      body: "",
      students: [],
    }),
    "课堂表现",
  );
});
test("读取含 BOM、换行与转义引号的 CSV", () => {
  assert.deepEqual(
    parseCsv('\uFEFF姓名,学号,备注\r\n小禾,01,"第一行\n说""好"""\r\n'),
    [
      ["姓名", "学号", "备注"],
      ["小禾", "01", '第一行\n说"好"'],
    ],
  );
  assert.throws(() => parseCsv('姓名\n"小禾'));
});
test("读取旧编码 Excel CSV 并保留学号前导零", async () => {
  const gbk = Buffer.from(
    "d0d5c3fb2cd1a7bac50d0ab3c2d0a1bacc2c3030310d0a",
    "hex",
  );
  const utf16 = Buffer.concat([
    Buffer.from([0xff, 0xfe]),
    Buffer.from("姓名\t学号\r\n陈小禾\t001\r\n", "utf16le"),
  ]);
  const expected = [
    ["姓名", "学号"],
    ["陈小禾", "001"],
  ];
  assert.deepEqual(await readSheet(new File([gbk], "旧名单.csv")), expected);
  assert.deepEqual(
    await readSheet(new File([utf16], "Unicode 名单.csv")),
    expected,
  );
  await assert.rejects(readSheet(new File([""], "名单.xls")), /另存为/);
});
const quickDirectory = {
  students: [
    {
      id: "s1",
      name: "张三",
      number: "01",
      pinyin: "zhangsan",
      initials: "zs",
    },
    { id: "s2", name: "李四", number: "02", pinyin: "lisi", initials: "ls" },
    {
      id: "s3",
      name: "张三",
      number: "03",
      pinyin: "zhangsan",
      initials: "zs",
    },
  ],
  tags: [
    { id: "t1", name: "体育课请假" },
    { id: "t2", name: "课后 跟进" },
  ],
};
const quickClock = {
  today: "2026-12-10",
  yesterday: "2026-12-09",
  time: "08:30",
};
test("解析紧邻的学生标记、时间、标签和正文", () => {
  const parsed = parseQuickEntry(
    '@"张三 · 01"@李四 /now #体育课请假 已联系家长 @老师 #备注 /路径',
    quickDirectory,
    quickClock,
  );
  assert.deepEqual(parsed, {
    studentIds: ["s1", "s2"],
    tagIds: ["t1"],
    date: "2026-12-10",
    time: "08:30",
    body: "已联系家长 @老师 #备注 /路径",
    errors: [],
  });
  assert.deepEqual(
    parseQuickEntry(
      "@ls /yesterday /time 22:15 /todo 已通知",
      quickDirectory,
      quickClock,
    ),
    {
      studentIds: ["s2"],
      tagIds: [],
      date: "2026-12-09",
      time: "22:15",
      status: "todo",
      body: "已通知",
      errors: [],
    },
  );
});
test("有歧义的人名和无效指令禁止静默写入", () => {
  const invalid = parseQuickEntry(
    "@zs /date 2026-02-30 /time 24:05 #不存在 备注",
    quickDirectory,
    quickClock,
  );
  assert.equal(invalid.errors.length, 4);
  assert.match(invalid.errors[0], /匹配多名学生/);
  assert.equal(invalid.body, "备注");
  assert.equal(
    parseQuickEntry("/now123 一段正文", quickDirectory, quickClock).errors
      .length,
    1,
  );
});
test("结构化草稿往返文本时保留同名学生和带特殊字符的正文", () => {
  const draft = {
    studentIds: ["s3"],
    tagIds: ["t2"],
    body: "#中文正文\n/按原文保留",
  };
  const text = quickEntryText(draft, quickDirectory);
  assert.match(text, /@"张三 · 03" #"课后 跟进"/);
  assert.deepEqual(parseQuickEntry(text, quickDirectory, quickClock), {
    ...draft,
    errors: [],
  });
  assert.deepEqual(quickCompletionAt("@张三@ls #体育课请假", 6), {
    marker: "@",
    start: 3,
    end: 6,
    query: "ls",
  });
  assert.equal(quickCompletionAt("正文 @ls", 6), null);
});
function database() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  const migrations = new URL("../db/migrations/", import.meta.url);
  for (const file of readdirSync(migrations).sort())
    db.exec(readFileSync(new URL(file, migrations), "utf8"));
  return db;
}
test("认证迁移以凭据持久化为界原子核销邀请并保护最后一把密钥", () => {
  const db = database();
  db.exec(`INSERT INTO invitations(id,token_hash,role,created_at,expires_at,bootstrap) VALUES
    ('a','hash','admin',0,unixepoch()*1000+60000,1),('b','hash2','teacher',0,1,0);
    INSERT INTO user VALUES('a','老师','admin@example.test',0,NULL,0,0),('b','教师','teacher@example.test',0,NULL,0,0);
    INSERT INTO platform_users VALUES ('a','admin','pending','a'),('b','teacher','pending','b');
    INSERT INTO enrollment_grants VALUES ('credential-a','a','a'),('credential-race','a','a'),('credential-b','b','b');`);
  const insert =
    db.prepare(`INSERT INTO passkey(id,public_key,user_id,credential_id,counter,device_type,backed_up)
    VALUES (?,'fixture',?,?,0,'singleDevice',0)`);
  assert.throws(
    () => insert.run("b1", "b", "credential-b"),
    /INVITE_UNAVAILABLE/,
  );
  assert.equal(
    db.prepare("SELECT status FROM platform_users WHERE user_id='b'").get()
      .status,
    "pending",
  );
  insert.run("a1", "a", "credential-a");
  assert.equal(
    db.prepare("SELECT status FROM platform_users WHERE user_id='a'").get()
      .status,
    "active",
  );
  assert.throws(
    () => insert.run("race", "a", "credential-race"),
    /INVITE_UNAVAILABLE/,
  );
  assert.ok(
    db.prepare("SELECT used_at FROM invitations WHERE id='a'").get().used_at,
  );
  assert.throws(
    () => db.exec("DELETE FROM passkey WHERE id='a1'"),
    /LAST_PASSKEY/,
  );
  insert.run("a2", "a", "credential-a2");
  db.exec("DELETE FROM passkey WHERE id='a1'");
  assert.equal(
    db.prepare("SELECT count(*) AS total FROM passkey").get().total,
    1,
  );
  db.close();
});
test("数据库约束拒绝跨租户标签以及其他班级的学生", () => {
  const db = database();
  db.exec(`INSERT INTO workspaces VALUES ('w1','一','Asia/Shanghai',0,0),('w2','二','Asia/Shanghai',0,0);
    INSERT INTO classes VALUES ('c1','w1','一班','','','#000000','book',0),('c2','w1','二班','','','#000000','book',0);
    INSERT INTO students (id,workspaceId,name,pinyin,initials,notes) VALUES ('s1','w1','小禾','xiaohe','xh','');
    INSERT INTO class_enrollments VALUES ('w1','c2','s1','01','','active');
    INSERT INTO tags VALUES ('t1','w2','学习','#000000',NULL,0,0,0,0);
    INSERT INTO events VALUES ('e1','w1','c1','2026-12-09',NULL,'','事件','','none',NULL,0,NULL,0);`);
  assert.throws(
    () => db.exec("INSERT INTO event_tags VALUES('w1','e1','t1')"),
    /FOREIGN KEY/,
  );
  assert.throws(
    () => db.exec("INSERT INTO event_students VALUES('w1','c1','e1','s1')"),
    /FOREIGN KEY/,
  );
  const plan = db
    .prepare(
      "EXPLAIN QUERY PLAN SELECT id FROM events WHERE workspaceId=? AND classId=? AND date>=? ORDER BY date DESC,time DESC,id DESC",
    )
    .all("w1", "c1", "2026-12-01");
  assert.ok(plan.some((row) => row.detail.includes("event_timeline")));
  db.close();
});

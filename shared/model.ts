import { z } from "zod";

export const id = z.string().uuid();
export const name = z.string().trim().min(1).max(80);
export const color = z.string().regex(/^#[0-9a-f]{6}$/i);
export const date = z.iso.date();
export const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const statuses = {
  none: "无需跟进",
  todo: "待处理",
  doing: "跟进中",
  done: "已处理",
} as const;
export const status = z.enum(["none", "todo", "doing", "done"]);
export const studentStates = {
  active: "在读",
  incoming: "转入",
  transferred: "转出",
  graduated: "毕业",
  archived: "归档",
} as const;
export const studentState = z.enum([
  "active",
  "incoming",
  "transferred",
  "graduated",
  "archived",
]);
export const roles = {
  owner: "所有者",
  editor: "编辑者",
  viewer: "查看者",
} as const;
export const studio = z.object({
  name,
  timezone: z
    .string()
    .max(80)
    .refine((value) => {
      try {
        new Intl.DateTimeFormat("zh-CN", { timeZone: value });
        return true;
      } catch {
        return false;
      }
    })
    .default("Asia/Shanghai"),
  retentionDays: z.number().int().min(0).max(36500).default(0),
});
export const classroom = z.object({
  name,
  year: z.string().trim().max(20),
  grade: z.string().trim().max(20),
  color,
  icon: z.enum(["book", "leaf", "star", "sun"]).default("book"),
  archived: z.boolean().default(false),
});
export const studentGender = z.enum(["unspecified", "male", "female"]);
export type StudentGender = z.infer<typeof studentGender>;
export const studentGenders: Record<StudentGender, string> = {
  unspecified: "未设置",
  male: "男",
  female: "女",
};

const studentNumberOrder = new Intl.Collator("zh-CN", { numeric: true });
export function compareStudentNumbers(
  a: { number: string },
  b: { number: string },
) {
  return (
    studentNumberOrder.compare(a.number, b.number) ||
    a.number.localeCompare(b.number, "en")
  );
}

export const student = z.object({
  gender: studentGender.default("unspecified"),
  name,
  number: z.string().trim().min(1).max(40),
  groupName: z.string().trim().max(40).default(""),
  notes: z.string().trim().max(2000).default(""),
  state: studentState.default("active"),
});
export const eventInput = z
  .object({
    date,
    time: time.nullable().default(null),
    period: z.string().trim().max(30).default(""),
    title: z.string().trim().max(120).default(""),
    body: z.string().trim().max(12000).default(""),
    status: status.default("none"),
    studentIds: z.array(id).max(90).default([]),
    tagIds: z.array(id).max(40).default([]),
  })
  .refine(
    (value) =>
      value.title ||
      value.body ||
      value.tagIds.length ||
      value.studentIds.length,
    "请填写标题、正文，或选择学生与标签",
  );
export const tagInput = z.object({
  name,
  color,
  groupId: id.nullable().default(null),
  position: z.number().int().min(0).max(9999).default(0),
  pinned: z.boolean().default(false),
  disabled: z.boolean().default(false),
  praise: z.boolean().default(false),
});
export const defaultTags = [
  [
    "考勤管理",
    "#99774a",
    ["迟到", "早退", "缺勤", "事假", "病假", "体育课请假"],
  ],
  [
    "纪律管理",
    "#a26057",
    ["上课违纪", "课堂讲话", "午休违纪", "仪容仪表", "违规使用电子设备"],
  ],
  ["学习情况", "#59748a", ["作业未交", "作业订正", "学习进步", "课堂表现"]],
  ["表扬激励", "#52795b", ["主动帮助", "优秀表现", "自我超越", "集体贡献"]],
  ["家校沟通", "#826887", ["学生谈话", "电话沟通", "微信沟通", "家长到校"]],
  ["突发事件", "#a16b46", ["身体不适", "意外受伤", "同学矛盾", "其他事件"]],
] as const;
export type Workspace = z.infer<typeof studio> & {
  id: string;
  role: keyof typeof roles;
};
export type Classroom = Omit<z.infer<typeof classroom>, "archived"> & {
  id: string;
  archived: number;
  role: keyof typeof roles;
};
export type Student = z.infer<typeof student> & {
  id: string;
  classId: string;
  pinyin: string;
  initials: string;
};
export type Tag = Omit<
  z.infer<typeof tagInput>,
  "pinned" | "disabled" | "praise"
> & { id: string; pinned: number; disabled: number; praise: number };
export type Group = { id: string; name: string; position: number };
export const TRASH_DAYS = 14;
export type Entry = z.infer<typeof eventInput> & {
  id: string;
  classId: string;
  createdAt: number;
  updatedAt: number;
  dueDate?: string | null;
  students: { id: string; name: string }[];
  tags: Tag[];
};
export type Followup = {
  id: string;
  body: string;
  status: keyof typeof statuses;
  occurredAt: number;
  author: string;
};
export function localDate(zone = "Asia/Shanghai", value = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  return ["year", "month", "day"]
    .map((type) => parts.find((part) => part.type === type)?.value)
    .join("-");
}
export function eventTitle(
  entry: Pick<Entry, "title" | "body" | "tags" | "students">,
) {
  return (
    entry.title ||
    entry.tags
      .map((tag) => tag.name)
      .slice(0, 3)
      .join(" · ") ||
    entry.body.split("\n")[0]?.slice(0, 38) ||
    (entry.students.length ? "学生记录" : "班级记录")
  );
}

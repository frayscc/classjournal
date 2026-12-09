import type { Entry } from "./model";

type StudentReference = {
  id: string;
  name: string;
  number: string;
  pinyin: string;
  initials: string;
};
type TagReference = { id: string; name: string };
export type QuickDirectory = {
  students: StudentReference[];
  tags: TagReference[];
};
export type QuickClock = { today: string; yesterday: string; time: string };
type Marker = "@" | "#" | "/";
type Token = {
  marker: Marker;
  start: number;
  end: number;
  queryEnd: number;
  value: string;
  argument?: string;
};

export const quickCommands = [
  { name: "now", label: "当前日期和时间" },
  { name: "today", label: "今天" },
  { name: "yesterday", label: "昨天" },
  { name: "date", label: "指定日期 · YYYY-MM-DD", argument: true },
  { name: "time", label: "指定时间 · HH:mm", argument: true },
  { name: "todo", label: "标记待处理" },
  { name: "done", label: "标记已处理" },
] as const;

export function studentMatches(student: StudentReference, query: string) {
  const search = query.toLowerCase();
  return [student.name, student.number, student.pinyin, student.initials].some(
    (value) => value.toLowerCase().includes(search),
  );
}

function qualifiedStudent(student: StudentReference) {
  return student.name + " · " + student.number;
}

export function studentReference(
  student: StudentReference,
  students: StudentReference[],
) {
  return students.some(
    (other) => student.id !== other.id && student.name === other.name,
  )
    ? qualifiedStudent(student)
    : student.name;
}

export function referenceText(marker: "@" | "#", value: string) {
  return marker + (/[\s@#/"\\]/u.test(value) ? JSON.stringify(value) : value);
}

function prefix(text: string) {
  const tokens: Token[] = [];
  let offset = 0;
  while (offset < text.length) {
    const remaining = text.slice(offset);
    const space = /^\s+/u.exec(remaining);
    if (space) {
      offset += space[0].length;
      continue;
    }
    if (/^--(?:\s|$)/u.test(remaining))
      return { tokens, body: remaining.slice(2).trim() };
    const command = /^\/([a-z0-9_-]*)/i.exec(remaining);
    if (command) {
      const start = offset;
      const value = command[1].toLowerCase();
      offset += command[0].length;
      const queryEnd = offset;
      // A command argument stays on the same line, before the prose.
      const argument =
        value === "date" || value === "time"
          ? /^(?:[\t ]+|=)([^\s@#/]+)/u.exec(text.slice(offset))
          : null;
      if (argument) offset += argument[0].length;
      tokens.push({
        marker: "/",
        start,
        end: offset,
        queryEnd,
        value,
        argument: argument?.[1],
      });
      continue;
    }
    const marker = remaining[0];
    if (marker !== "@" && marker !== "#")
      return { tokens, body: remaining.trim() };
    const start = offset++;
    const tail = text.slice(offset);
    const quoted = /^"(?:[^"\\]|\\.)*"/u.exec(tail);
    const unquoted = /^[^\s@#/"]*/u.exec(tail)?.[0] ?? "";
    let value = unquoted;
    if (quoted) {
      try {
        value = JSON.parse(quoted[0]) as string;
      } catch {
        value = "";
      }
      offset += quoted[0].length;
    } else {
      offset += unquoted.length;
    }
    tokens.push({ marker, start, end: offset, queryEnd: offset, value });
  }
  return { tokens, body: "" };
}

export function quickCompletionAt(text: string, cursor: number) {
  const token = prefix(text).tokens.findLast(
    (item) => item.start < cursor && cursor <= item.queryEnd,
  );
  if (!token) return null;
  const query =
    cursor === token.queryEnd || text[token.start + 1] === '"'
      ? token.value
      : text.slice(token.start + 1, cursor);
  return {
    marker: token.marker,
    start: token.start,
    end: token.queryEnd,
    query,
  };
}

function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T12:00:00Z");
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

export function parseQuickEntry(
  text: string,
  directory: QuickDirectory,
  clock: QuickClock,
) {
  const { tokens, body } = prefix(text);
  const studentIds = new Set<string>(),
    tagIds = new Set<string>();
  const errors: string[] = [];
  const fields: { date?: string; time?: string; status?: Entry["status"] } = {};
  for (const { marker, value, argument } of tokens) {
    if (marker === "@") {
      const named = directory.students.filter(
        (row) => row.name === value || qualifiedStudent(row) === value,
      );
      const matching = named.length
        ? named
        : directory.students.filter((row) =>
            [row.number, row.pinyin, row.initials].some(
              (item) => item.toLowerCase() === value.toLowerCase(),
            ),
          );
      if (value && matching.length === 1) studentIds.add(matching[0].id);
      else if (value && matching.length > 1)
        errors.push("“@" + value + "”匹配多名学生，请从候选中选一名");
      else
        errors.push(value ? "找不到学生“@" + value + "”" : "请为 @ 选择学生");
    } else if (marker === "#") {
      const tag = directory.tags.find((item) => item.name === value);
      if (tag) tagIds.add(tag.id);
      else
        errors.push(value ? "找不到标签“#" + value + "”" : "请为 # 选择标签");
    } else {
      switch (value) {
        case "now":
          fields.date = clock.today;
          fields.time = clock.time;
          break;
        case "today":
          fields.date = clock.today;
          break;
        case "yesterday":
          fields.date = clock.yesterday;
          break;
        case "date":
          if (argument && validDate(argument)) fields.date = argument;
          else errors.push("日期格式示例：/date 2026-12-09");
          break;
        case "time":
          if (argument && /^([01]\d|2[0-3]):[0-5]\d$/.test(argument))
            fields.time = argument;
          else errors.push("时间格式示例：/time 08:30");
          break;
        case "todo":
          fields.status = "todo";
          break;
        case "done":
          fields.status = "done";
          break;
        default:
          errors.push(value ? "未知指令 /" + value : "请输入 / 后的指令");
      }
    }
  }
  return {
    ...fields,
    body,
    studentIds: [...studentIds],
    tagIds: [...tagIds],
    errors,
  };
}

export function quickEntryText(
  draft: { studentIds: string[]; tagIds: string[]; body: string },
  directory: QuickDirectory,
) {
  const tokens = [
    ...directory.students
      .filter((row) => draft.studentIds.includes(row.id))
      .map((row) =>
        referenceText("@", studentReference(row, directory.students)),
      ),
    ...directory.tags
      .filter((row) => draft.tagIds.includes(row.id))
      .map((row) => referenceText("#", row.name)),
  ];
  const prose = /^\s*(?:[@#/]|--(?:\s|$))/u.test(draft.body)
    ? "-- " + draft.body
    : draft.body;
  return [tokens.join(" "), prose].filter(Boolean).join("\n");
}

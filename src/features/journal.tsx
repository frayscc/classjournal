import { useEffect, useState, type FormEvent } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import {
  BookOpen,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ListFilter,
  MessageCircle,
  Pencil,
  Plus,
  Search,
  Tag as TagIcon,
  Trash2,
  Users,
} from "lucide-react";
import { api, refresh } from "../api";
import {
  parseQuickEntry,
  quickEntryText,
  studentMatches,
} from "../../shared/quick-entry";
import { QuickEntry } from "./quick-entry";
import {
  eventInput,
  eventTitle,
  localDate,
  statuses,
  type Classroom,
  type Entry,
  type Followup,
  type Group,
  type Student,
  compareStudentNumbers,
  type Tag,
  type Workspace,
} from "../../shared/model";
import {
  CalendarGrid,
  Chip,
  DateRange,
  Empty,
  ErrorLine,
  IconButton,
  Loading,
  Modal,
  Status,
  dateLabel,
  shiftDay,
  shiftMonth,
  submitValues,
  useFormAction,
} from "../components/ui";

export type Filters = {
  from: string;
  to: string;
  tag: string;
  student: string;
  status: string;
  classId?: string;
  due?: string;
  q: string;
  praise: string;
  pending: string;
};
export const blankFilters: Filters = {
  from: "",
  to: "",
  tag: "",
  student: "",
  status: "",
  q: "",
  praise: "",
  pending: "",
};
export const filterQuery = (data: Partial<Filters>) =>
  new URLSearchParams(
    Object.entries(data).filter(([, value]) => value),
  ).toString();
export type Statistics = {
  summary: {
    total: number;
    students: number;
    links: number;
    praise: number;
    pending: number;
  };
  tags: { id: string; name: string; color: string; count: number }[];
  trend: { date: string; count: number }[];
};
export type JournalContext = {
  workspace: Workspace;
  classroom: Classroom;
  students: Student[];
  tags: Tag[];
  groups: Group[];
  base: string;
  classBase: string;
  editable: boolean;
  notify: (value: string) => void;
};
export type Draft = {
  id?: string;
  expectedAt?: number;
  date: string;
  time: string;
  period: string;
  title: string;
  body: string;
  status: Entry["status"];
  studentIds: string[];
  tagIds: string[];
};
export const blankDraft = (date: string, studentId?: string): Draft => ({
  date,
  time: "",
  period: "",
  title: "",
  body: "",
  status: "none",
  studentIds: studentId ? [studentId] : [],
  tagIds: [],
});
export function cloneDraft(entry: Entry, copy = false): Draft {
  return {
    id: copy ? undefined : entry.id,
    expectedAt: copy ? undefined : entry.updatedAt,
    date: entry.date,
    time: entry.time ?? "",
    period: entry.period,
    title: entry.title,
    body: entry.body,
    status: entry.status,
    studentIds: entry.studentIds,
    tagIds: entry.tagIds,
  };
}
const eventTemplates = [
  { name: "请假", tag: "事假", status: "todo", body: "请假起止：\n家长联系情况：" },
  { name: "迟到", tag: "迟到", status: "none", body: "到校时间：\n原因：" },
  { name: "家校沟通", tag: "电话沟通", status: "doing", body: "沟通事项：\n约定与后续安排：" },
] as const;
const repeatOptions = [
  ["studentIds", "学生"], ["tagIds", "标签"], ["time", "沿用时间"],
] as const;

export type SuspendedDraft = { draft: Draft; quickText: string; quick: boolean };
const toggle = (items: string[], id: string) =>
  items.includes(id) ? items.filter((item) => item !== id) : [...items, id];

export function FilterBar({
  filters,
  set,
  students,
  tags,
  keyword = true,
}: {
  filters: Filters;
  set: (key: keyof Filters, value: string) => void;
  students: Student[];
  tags: Tag[];
  keyword?: boolean;
}) {
  return (
    <div className="filters">
      {keyword && (
        <label className="search-field">
          <Search size={16} />
          <input
            aria-label="搜索事件"
            placeholder="搜索事件"
            value={filters.q}
            onChange={(e) => set("q", e.target.value)}
          />
        </label>
      )}
      <DateRange from={filters.from} to={filters.to} onChange={set} />
      {!!students.length && (
        <select
          aria-label="筛选学生"
          value={filters.student}
          onChange={(e) => set("student", e.target.value)}
        >
          <option value="">全部学生</option>
          {students.map((s) => (
            <option value={s.id} key={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      )}
      <select
        aria-label="筛选标签"
        value={filters.tag}
        onChange={(e) => set("tag", e.target.value)}
      >
        <option value="">全部标签</option>
        {tags.map((t) => (
          <option value={t.id} key={t.id}>
            {t.name}
          </option>
        ))}
      </select>
      <select
        aria-label="筛选状态"
        value={filters.status}
        onChange={(e) => set("status", e.target.value)}
      >
        <option value="">全部状态</option>
        {Object.entries(statuses).map(([key, label]) => (
          <option value={key} key={key}>
            {label}
          </option>
        ))}
      </select>
    </div>
  );
}
export function useEntries(
  path: string,
  filters: Partial<Filters>,
  enabled = true,
) {
  const match = filterQuery(filters);
  return useInfiniteQuery({
    queryKey: ["entries", path, match],
    enabled,
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) =>
      api<{ entries: Entry[]; more: boolean }>(
        path + "?" + match + "&page=" + pageParam,
        "GET",
        undefined,
        signal,
      ),
    getNextPageParam: (last, _pages, page) =>
      last.more ? page + 1 : undefined,
  });
}
export function EntryList({
  entries,
  onEntry,
  empty,
  bulk,
  selected = [],
  onSelect,
}: {
  entries: Entry[];
  onEntry: (entry: Entry) => void;
  empty?: React.ReactNode;
  bulk?: boolean;
  selected?: string[];
  onSelect?: (id: string) => void;
}) {
  if (!entries.length) return empty ?? <Empty title="没有符合条件的记录" />;
  return (
    <div className="timeline-list">
      {entries.map((item, index) => (
        <section key={item.id} className="timeline-piece">
          {entries[index - 1]?.date !== item.date && (
            <div className="day-heading">
              <span className="day-number">{Number(item.date.slice(8))}</span>
              <div>
                <strong>
                  {dateLabel(item.date, { month: "long", weekday: "long" })}
                </strong>
                <small>{item.date}</small>
              </div>
              <span className="day-rule" />
            </div>
          )}
          <div className="entry-row">
            {bulk && (
              <input
                type="checkbox"
                aria-label={"选择 " + eventTitle(item)}
                checked={selected.includes(item.id)}
                onChange={() => onSelect?.(item.id)}
              />
            )}
            <button className="entry-button" onClick={() => onEntry(item)}>
              <span className="entry-hour">
                {item.time || item.period || "全天"}
              </span>
              <div className="entry-text">
                <div className="entry-title">
                  {eventTitle(item)}
                  {item.status !== "none" && <Status value={item.status} />}
                </div>
                {!!item.body && <p>{item.body}</p>}
                <div className="entry-meta">
                  {item.students.length > 0 && (
                    <span>
                      <Users size={13} />
                      {item.students.map((student) => student.name).join("、")}
                    </span>
                  )}
                  {item.tags.map((tag) => (
                    <Chip key={tag.id} tag={tag} />
                  ))}
                </div>
              </div>
              <ChevronRight className="entry-arrow" size={17} />
            </button>
          </div>
        </section>
      ))}
    </div>
  );
}
export function EventEditor({
  ctx,
  initial,
  recent,
  onRecent,
  onClose,
  startInQuick = false,
  resume,
  onSuspend,
  lastSaved,
}: {
  ctx: JournalContext;
  initial: Draft;
  startInQuick?: boolean;
  recent: { studentIds: string[]; tagIds: string[] };
  onRecent: (value: Draft) => void;
  onClose: () => void;
  resume?: SuspendedDraft;
  onSuspend?: (value: SuspendedDraft) => void;
  lastSaved?: Draft;
}) {
  const [draft, setDraft] = useState(resume?.draft ?? initial),
    [baseline, setBaseline] = useState(initial),
    [confirmClose, setConfirmClose] = useState(false),
    [mode, setMode] = useState<"form" | "quick">(
      (resume?.quick ?? startInQuick) ? "quick" : "form",
    ),
    [showStudents, setShowStudents] = useState(false),
    [quickText, setQuickText] = useState(() =>
      resume?.quickText ?? (startInQuick ? quickEntryText(initial, ctx) : ""),
    ),
    [studentQ, setStudentQ] = useState(""),
    [tagQ, setTagQ] = useState(""),
    [more, setMore] = useState(!!initial.id),
    [continuous, setContinuous] = useState(false),
    [repeat, setRepeat] = useState<string[]>(["studentIds", "tagIds"]);
  const { error, busy, run, setError } = useFormAction();
  const field = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const eligibleStudents = ctx.students
    .filter(
      (row) =>
        !["archived", "transferred", "graduated"].includes(row.state) ||
        draft.studentIds.includes(row.id),
    )
    .sort(compareStudentNumbers);
  const students = eligibleStudents.filter((row) =>
    studentMatches(row, studentQ),
  );
  const directory = {
    students: eligibleStudents,
    tags: ctx.tags.filter(
      (tag) => !tag.disabled || draft.tagIds.includes(tag.id),
    ),
  };
  function resolveQuick() {
    const now = new Date();
    const today = localDate(ctx.workspace.timezone, now);
    const time = new Intl.DateTimeFormat("en-GB", {
      timeZone: ctx.workspace.timezone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(now);
    const { errors, ...values } = parseQuickEntry(quickText, directory, {
      today,
      yesterday: shiftDay(today, -1),
      time,
    });
    return { errors, values: { ...draft, ...values } };
  }
  function switchMode(next: "form" | "quick") {
    if (next === mode || busy) return;
    if (next === "form") {
      const resolved = resolveQuick();
      if (resolved.errors.length) {
        setError(resolved.errors[0]);
        return;
      }
      setDraft(resolved.values);
    } else setQuickText(quickEntryText(draft, directory));
    setError(null);
    setMode(next);
  }
  function applyToDraft(apply: (value: Draft) => Draft) {
    const current = mode === "quick" ? resolveQuick() : { errors: [], values: draft };
    if (current.errors.length) {
      setError(current.errors[0]);
      return;
    }
    const updated = apply(current.values);
    setDraft(updated);
    if (mode === "quick") setQuickText(quickEntryText(updated, directory));
    else setMore(true);
    setError(null);
  }
  const quickPreview = mode === "quick" ? resolveQuick().values : null;
  function requestClose() {
    if (busy) return;
    const values = mode === "quick" ? resolveQuick() : { errors: [], values: draft };
    if (values.errors.length || JSON.stringify(values.values) !== JSON.stringify(baseline))
      setConfirmClose(true);
    else onClose();
  }
  const tags = ctx.tags.filter(
    (row) =>
      (!row.disabled || draft.tagIds.includes(row.id)) &&
      row.name.includes(tagQ),
  );
  const groups = [
    ...new Set(students.map((row) => row.groupName).filter(Boolean)),
  ];
  const pinned = tags.filter(
    (tag) => !tag.disabled && (tag.pinned || recent.tagIds.includes(tag.id)),
  );
  const frequent = students.filter((student) =>
    recent.studentIds.includes(student.id),
  );
  async function save(next: boolean) {
    if (busy) return;
    const resolved =
      mode === "quick" ? resolveQuick() : { errors: [], values: draft };
    if (resolved.errors.length) {
      setError(resolved.errors[0]);
      return;
    }
    const parsed = eventInput.safeParse({
      ...resolved.values,
      time: resolved.values.time || null,
    });
    if (!parsed.success) {
      setError("请检查日期，并填写标题、正文或选择学生与标签。");
      return;
    }
    await run(async () => {
      await api(
        ctx.classBase + "/events" + (draft.id ? "/" + draft.id : ""),
        draft.id ? "PUT" : "POST",
        draft.id ? { ...parsed.data, expectedAt: draft.expectedAt } : parsed.data,
      );
      onRecent(resolved.values);
      void refresh();
      ctx.notify("事件已保存");
      if (next || continuous) {
        const nextDraft = blankDraft(resolved.values.date);
        setDraft(nextDraft);
        setBaseline(nextDraft);
        setQuickText("");
        setShowStudents(false);
        setStudentQ("");
        setTagQ("");
        setMore(false);
      } else onClose();
    });
  }
  return (
    <Modal title={draft.id ? "编辑事件" : "新增事件"} onClose={requestClose} wide>
      <form
        className="form-stack"
        onSubmit={(event) => {
          event.preventDefault();
          void save(false);
        }}
        onKeyDown={(e) => {
          if (
            !e.nativeEvent.isComposing &&
            e.key === "Enter" &&
            (e.ctrlKey || e.metaKey)
          ) {
            e.preventDefault();
            void save(false);
          }
        }}
      >
        <div className="quick-mode" role="group" aria-label="录入方式">
          <button
            type="button"
            aria-pressed={mode === "form"}
            onClick={() => switchMode("form")}
          >
            表单录入
          </button>
          <button
            type="button"
            aria-pressed={mode === "quick"}
            onClick={() => switchMode("quick")}
          >
            文本快录 <kbd>⇧ N</kbd>
          </button>
        </div>
        {!draft.id && (
          <details>
            <summary>常用模板{lastSaved ? "与上一条记录" : ""}</summary>
            <div className="form-stack">
              <div className="toolbar-actions">
                {eventTemplates.map((template) => (
                  <button type="button" className="button" key={template.name} onClick={() => applyToDraft((current) => {
                    const tag = directory.tags.find((item) => item.name === template.tag);
                    return {
                      ...current,
                      title: current.title || template.name,
                      body: [current.body, template.body].filter(Boolean).join("\n\n").slice(0, 12000),
                      status: current.status === "none" ? template.status : current.status,
                      tagIds: tag && current.tagIds.length < 40 ? [...new Set([...current.tagIds, tag.id])] : current.tagIds,
                    };
                  })}>{template.name}</button>
                ))}
              </div>
              {lastSaved && (
                <div className="toolbar-actions">
                  {repeatOptions.map(([id, title]) => (
                    <label className="check" key={id}><input type="checkbox" checked={repeat.includes(id)}
                      onChange={() => setRepeat(toggle(repeat, id))} />{title}</label>
                  ))}
                  <button className="button" type="button" disabled={!repeat.length} onClick={() => applyToDraft((current) => ({
                    ...current,
                    studentIds: repeat.includes("studentIds")
                      ? lastSaved.studentIds.filter((id) => directory.students.some((item) => item.id === id)) : current.studentIds,
                    tagIds: repeat.includes("tagIds")
                      ? lastSaved.tagIds.filter((id) => directory.tags.some((item) => item.id === id)) : current.tagIds,
                    time: repeat.includes("time") ? lastSaved.time : current.time,
                  }))}>沿用上一条</button>
                </div>
              )}
            </div>
          </details>
        )}
        {quickPreview ? (
          <QuickEntry
            value={quickText}
            onChange={(value) => {
              setQuickText(value);
              setError(null);
            }}
            students={directory.students}
            tags={directory.tags}
            date={quickPreview.date}
            time={quickPreview.time}
            status={quickPreview.status}
            studentIds={quickPreview.studentIds}
            tagIds={quickPreview.tagIds}
          />
        ) : (
          <>
            <div className="editor-fields">
              <label>
                发生日期
                <input
                  type="date"
                  required
                  value={draft.date}
                  onChange={(e) => field("date", e.target.value)}
                />
              </label>
              <label>
                发生时间
                <input
                  type="time"
                  value={draft.time}
                  onChange={(e) => field("time", e.target.value)}
                />
              </label>
              <button
                type="button"
                className="button subtle editor-more"
                onClick={() => setMore(!more)}
                aria-expanded={more}
              >
                更多字段
                <ChevronDown size={15} />
              </button>
            </div>
            {more && (
              <div className="editor-fields">
                <label>
                  标题
                  <input
                    value={draft.title}
                    maxLength={120}
                    onChange={(e) => field("title", e.target.value)}
                  />
                </label>
                <label>
                  时段
                  <input
                    placeholder="如早读"
                    value={draft.period}
                    maxLength={30}
                    onChange={(e) => field("period", e.target.value)}
                  />
                </label>
                <label>
                  处理状态
                  <select
                    value={draft.status}
                    onChange={(e) =>
                      field("status", e.target.value as Entry["status"])
                    }
                  >
                    {Object.entries(statuses).map(([key, value]) => (
                      <option key={key} value={key}>
                        {value}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            <div className="picker">
              <div className="picker-head">
                <h3>
                  关联学生{" "}
                  {draft.studentIds.length > 0 && (
                    <small>{draft.studentIds.length}</small>
                  )}
                </h3>
                <button
                  type="button"
                  className="button subtle"
                  aria-expanded={showStudents}
                  onClick={() => setShowStudents(!showStudents)}
                >
                  {showStudents ? "收起名单" : "展开名单"}{" "}
                  <ChevronDown size={15} />
                </button>
              </div>
              {!showStudents && draft.studentIds.length > 0 && (
                <p className="muted">
                  {eligibleStudents
                    .filter((student) => draft.studentIds.includes(student.id))
                    .map((student) => student.name)
                    .join("、")}
                </p>
              )}
              {showStudents && (
                <>
                  <div className="picker-head">
                    <label className="search-field">
                      <Search size={15} />
                      <input
                        aria-label="查找学生"
                        placeholder="姓名、拼音或学号"
                        value={studentQ}
                        onChange={(e) => setStudentQ(e.target.value)}
                      />
                    </label>
                  </div>
                  {groups.length > 0 && (
                    <div className="picker-groups">
                      {groups.map((group) => {
                        const ids = students
                          .filter((s) => s.groupName === group)
                          .map((s) => s.id);
                        const allSelected = ids.every((id) =>
                          draft.studentIds.includes(id),
                        );
                        return (
                          <button
                            key={group}
                            type="button"
                            className="picker-chip"
                            aria-pressed={allSelected}
                            onClick={() =>
                              field(
                                "studentIds",
                                allSelected
                                  ? draft.studentIds.filter(
                                      (id) => !ids.includes(id),
                                    )
                                  : [...new Set([...draft.studentIds, ...ids])],
                              )
                            }
                          >
                            {group}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {!studentQ && frequent.length > 0 && (
                    <div className="picker-groups">
                      <span>最近</span>
                      {frequent.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          className="picker-chip"
                          aria-pressed={draft.studentIds.includes(s.id)}
                          onClick={() =>
                            field("studentIds", toggle(draft.studentIds, s.id))
                          }
                        >
                          {s.name}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="student-picker">
                    {students.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        className="picker-chip"
                        aria-pressed={draft.studentIds.includes(s.id)}
                        onClick={() =>
                          field("studentIds", toggle(draft.studentIds, s.id))
                        }
                      >
                        <span className="muted">{s.number}</span> {s.name}
                      </button>
                    ))}
                    {!students.length && (
                      <span className="muted">
                        {studentQ
                          ? "没有匹配的学生"
                          : "暂无学生，可直接记录班级事件"}
                      </span>
                    )}
                  </div>
                </>
              )}
            </div>
            <div className="picker">
              <div className="picker-head">
                <h3>
                  事件标签{" "}
                  {draft.tagIds.length > 0 && (
                    <small>{draft.tagIds.length}</small>
                  )}
                </h3>
                <label className="search-field">
                  <Search size={15} />
                  <input
                    aria-label="查找标签"
                    placeholder="搜索标签"
                    value={tagQ}
                    onChange={(e) => setTagQ(e.target.value)}
                  />
                </label>
              </div>
              {!tagQ && pinned.length > 0 && (
                <div className="picker-groups">
                  <span>常用 / 最近</span>
                  {pinned.map((tag) => (
                    <button
                      type="button"
                      className="picker-chip"
                      key={tag.id}
                      aria-pressed={draft.tagIds.includes(tag.id)}
                      onClick={() =>
                        field("tagIds", toggle(draft.tagIds, tag.id))
                      }
                    >
                      <Chip tag={tag} />
                    </button>
                  ))}
                </div>
              )}
              <div className="tag-picker">
                {[...ctx.groups, { id: null, name: "其他" }].map((group) => {
                  const members = tags.filter(
                    (tag) => tag.groupId === group.id,
                  );
                  return (
                    members.length > 0 && (
                      <div className="picker-groups" key={group.id ?? "other"}>
                        <span>{group.name}</span>
                        {members.map((tag) => (
                          <button
                            type="button"
                            className="picker-chip"
                            key={tag.id}
                            aria-pressed={draft.tagIds.includes(tag.id)}
                            onClick={() =>
                              field("tagIds", toggle(draft.tagIds, tag.id))
                            }
                          >
                            <Chip tag={tag} />
                          </button>
                        ))}
                      </div>
                    )
                  );
                })}
                {!tags.length && <span className="muted">没有匹配的标签</span>}
              </div>
            </div>
            <label>
              补充描述
              <textarea
                rows={3}
                value={draft.body}
                maxLength={12000}
                placeholder="写下需要记住的细节…"
                onChange={(e) => field("body", e.target.value)}
              />
            </label>
          </>
        )}
        <ErrorLine error={error} />
        <div className="modal-actions">
          {!draft.id && (
            <label className="check">
              <input
                type="checkbox"
                checked={continuous}
                onChange={(e) => setContinuous(e.target.checked)}
              />
              连续记录
            </label>
          )}
          <div className="spacer" />
          <button className="button" type="button" onClick={requestClose}>
            取消
          </button>
          {!draft.id && (
            <button
              className="button"
              type="button"
              disabled={busy}
              onClick={() => void save(true)}
            >
              保存并继续
            </button>
          )}
          <button className="button primary" disabled={busy}>
            {busy ? "保存中…" : "保存事件"}
          </button>
        </div>
      </form>
      {confirmClose && (
        <Modal title="保留未保存的修改？" onClose={() => setConfirmClose(false)}>
          <div className="form-stack">
            {onSuspend && <p>可在当前登录会话里继续这份草稿。退出或刷新后，草稿会清除。</p>}
            <div className="toolbar-actions">
              <button className="button" onClick={() => setConfirmClose(false)}>继续编辑</button>
              <button className="button danger" onClick={onClose}>放弃修改</button>
              {onSuspend && (
                <button className="button primary" onClick={() => onSuspend({ draft, quickText, quick: mode === "quick" })}>保留草稿</button>
              )}
            </div>
          </div>
        </Modal>
      )}
    </Modal>
  );
}

export function EventDetail({
  entry,
  ctx,
  onClose,
  onEdit,
}: {
  entry: Entry;
  ctx: JournalContext;
  onClose: () => void;
  onEdit: (entry: Entry, copy?: boolean) => void;
}) {
  const path = ctx.classBase + "/events/" + entry.id;
  const details = useQuery({
    queryKey: ["entry", path],
    queryFn: () => api<{ entry: Entry; followups: Followup[] }>(path),
  });
  const record = details.data?.entry ?? entry;
  const { error, busy, run } = useFormAction();
  const [confirm, setConfirm] = useState(false),
    [following, setFollowing] = useState(false);
  const timeFormat = new Intl.DateTimeFormat("zh-CN", {
    timeZone: ctx.workspace.timezone,
    dateStyle: "medium",
    timeStyle: "short",
  });
  function followup(event: FormEvent<HTMLFormElement>) {
    const form = submitValues(event);
    void run(async () => {
      await api(path + "/followups", "POST", {
        body: form.get("body"),
        status: form.get("status"),
      });
      setFollowing(false);
      await refresh();
      ctx.notify("跟进已添加");
    });
  }
  return (
    <Modal title="事件详情" onClose={onClose}>
      <article className="event-detail">
        <span className="detail-date">
          <CalendarDays size={16} />
          {dateLabel(record.date, {
            year: "numeric",
            month: "long",
            day: "numeric",
          })}{" "}
          {record.time} {record.period}
        </span>
        <h3>{eventTitle(record)}</h3>
        <div className="entry-meta">
          <Status value={record.status} />
          {record.tags.map((tag) => (
            <Chip key={tag.id} tag={tag} />
          ))}
        </div>
        {record.students.length > 0 && (
          <p className="detail-students">
            <Users size={17} />
            {record.students.map((s) => s.name).join("、")}
          </p>
        )}
        {record.body && <p className="entry-body">{record.body}</p>}
        <p className="muted">
          录入 {timeFormat.format(record.createdAt)}
          {record.updatedAt !== record.createdAt &&
            " · 修改 " + timeFormat.format(record.updatedAt)}
        </p>
      </article>
      <div className="followups">
        <div className="section-head">
          <h3>跟进记录</h3>
          {ctx.editable && (
            <button className="button" onClick={() => setFollowing(!following)}>
              <MessageCircle size={16} />
              添加跟进
            </button>
          )}
        </div>
        {ctx.editable ? (
          <form className="toolbar-actions" key={record.dueDate ?? "no-deadline"} onSubmit={(event) => {
            const values = submitValues(event);
            void run(async () => {
              await api(path + "/deadline", "PATCH", { dueDate: values.get("dueDate") || null });
              await refresh();
              ctx.notify("跟进截止日期已保存");
            });
          }}>
            <label>跟进截止日期<input name="dueDate" type="date" defaultValue={record.dueDate ?? ""} /></label>
            <button className="button" disabled={busy}>保存截止日期</button>
          </form>
        ) : record.dueDate && <p>跟进截止日期 {record.dueDate}</p>}
        {details.isLoading && <Loading />}
        <ErrorLine error={details.error} />
        {details.data?.followups.map((item) => (
          <div className="followup" key={item.id}>
            <small>
              {timeFormat.format(item.occurredAt)} · {item.author}
            </small>
            <Status value={item.status} />
            <p>{item.body}</p>
          </div>
        ))}
        {details.data?.followups.length === 0 && !following && (
          <p className="muted">暂无跟进</p>
        )}
        {following && (
          <form className="form-stack" onSubmit={followup}>
            <label>
              跟进内容
              <textarea name="body" required maxLength={12000} rows={3} />
            </label>
            <label>
              更新状态
              <select
                name="status"
                defaultValue={
                  record.status === "none" ? "doing" : record.status
                }
              >
                {Object.entries(statuses).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <button className="button primary" disabled={busy}>
              保存跟进
            </button>
          </form>
        )}
      </div>
      <ErrorLine error={error} />
      {ctx.editable && (
        <div className="modal-actions">
          {confirm ? (
            <>
              <span className="danger-text">将此事件及跟进移到回收站？</span>
              <button
                className="button danger"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await api(path, "DELETE");
                    void refresh();
                    onClose();
                    ctx.notify("事件已移到回收站");
                  })
                }
              >
                确认删除
              </button>
              <button className="button" onClick={() => setConfirm(false)}>
                取消
              </button>
            </>
          ) : (
            <>
              <IconButton label="删除事件" onClick={() => setConfirm(true)}>
                <Trash2 size={17} />
              </IconButton>
              <div className="spacer" />
              <button className="button" onClick={() => onEdit(record, true)}>
                <Copy size={16} />
                复制
              </button>
              <button className="button primary" onClick={() => onEdit(record)}>
                <Pencil size={16} />
                编辑
              </button>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
export async function exportEntries(
  path: string,
  filters: Partial<Filters>,
  name: string,
) {
  const rows: Entry[] = [];
  let more = true,
    page = 0;
  while (more) {
    const data = await api<{ entries: Entry[]; more: boolean }>(
      path + "?" + filterQuery(filters) + "&pageSize=120&page=" + page,
    );
    rows.push(...data.entries);
    more = data.more;
    page++;
  }
  const { writeExcel } = await import("./sheets");
  await writeExcel(
    name,
    ["发生日期", "时间", "时段", "标题", "关联学生", "标签", "状态", "记录"],
    rows.map((e) => [
      e.date,
      e.time ?? "",
      e.period,
      eventTitle(e),
      e.students.map((s) => s.name).join("、"),
      e.tags.map((t) => t.name).join("、"),
      statuses[e.status],
      e.body,
    ]),
  );
}
export function Timeline({
  ctx,
  onEntry,
  onAdd,
  onCalendar,
  onDue,
}: {
  ctx: JournalContext;
  onEntry: (entry: Entry) => void;
  onAdd: (date?: string) => void;
  onCalendar: (date: string) => void;
  onDue: (filter: "today" | "overdue") => void;
}) {
  const today = localDate(ctx.workspace.timezone);
  const [filters, setFilters] = useState(blankFilters),
    [advanced, setAdvanced] = useState(false),
    [month, setMonth] = useState(today),
    [bulk, setBulk] = useState(false),
    [selected, setSelected] = useState<string[]>([]),
    [bulkTag, setBulkTag] = useState(""),
    [deleting, setDeleting] = useState<string[] | null>(null);
  const data = useEntries(ctx.classBase + "/events", filters);
  const deadlines = useQuery({
    queryKey: ["deadline-summary", ctx.base],
    queryFn: () => api<{ today: number; overdue: number }>(ctx.base + "/events/deadline-summary"),
  });
  const { error, busy, run } = useFormAction();
  const start = month.slice(0, 7) + "-01",
    end = shiftDay(shiftMonth(start, 1), -1);
  const stats = useQuery({
    queryKey: ["month-summary", ctx.classBase, start, end],
    queryFn: () =>
      api<Statistics>(
        ctx.classBase +
          "/events/stats?" +
          filterQuery({ from: start, to: end }),
      ),
  });
  const filtered = Object.values(filters).some(Boolean);
  const entries = data.data?.pages.flatMap((page) => page.entries) ?? [];
  const set = (key: keyof Filters, value: string) => {
    setSelected([]);
    setFilters((old) => ({ ...old, [key]: value }));
  };
  const monthFilter = () => {
    setSelected([]);
    setFilters((old) => ({ ...old, from: start, to: end }));
    setAdvanced(true);
  };
  async function batchEdit(action: "delete" | "tag", ids: string[]) {
    await run(async () => {
      await api(ctx.classBase + "/events/bulk", "POST", {
        ids,
        action,
        tag: action === "tag" ? bulkTag : undefined,
      });
      setSelected([]);
      setBulk(false);
      setDeleting(null);
      void refresh();
      ctx.notify(action === "tag" ? "标签已添加" : "事件已移到回收站");
    });
  }
  return (
    <div className="journal-layout">
      <main className="journal-main">
        <div className="page-intro">
          <div className="date-overline">
            <CalendarDays size={15} />
            {dateLabel(today, {
              month: "long",
              day: "numeric",
              weekday: "long",
            })}
          </div>
          <h1>班级时间轴</h1>
          <p>
            {ctx.classroom.name}
            {ctx.classroom.year && " · " + ctx.classroom.year}
            {ctx.classroom.archived ? " · 已归档" : ""}
          </p>
        </div>
        {deadlines.data && (deadlines.data.today > 0 || deadlines.data.overdue > 0) && (
          <div className="toolbar-actions">
            <button className="button" onClick={() => onDue("today")}>今天到期 {deadlines.data.today} 条</button>
            <button className="button" onClick={() => onDue("overdue")}>已经逾期 {deadlines.data.overdue} 条</button>
          </div>
        )}
        <div className="journal-toolbar">
          <div className="journal-tabs">
            <button
              className={!filters.pending && !filters.praise ? "active" : ""}
              onClick={() => {
                setFilters(blankFilters);
                setSelected([]);
              }}
            >
              全部记录
            </button>
            <button
              className={filters.pending ? "active" : ""}
              onClick={() => {
                setFilters({ ...blankFilters, pending: "1" });
                setSelected([]);
              }}
            >
              待跟进
            </button>
            <button
              className={filters.praise ? "active" : ""}
              onClick={() => {
                setFilters({ ...blankFilters, praise: "1" });
                setSelected([]);
              }}
            >
              表扬
            </button>
          </div>
          <div className="toolbar-actions">
            <IconButton
              label="筛选"
              aria-pressed={advanced}
              onClick={() => setAdvanced(!advanced)}
            >
              <ListFilter size={19} />
            </IconButton>
            <IconButton
              label="导出事件"
              disabled={busy}
              onClick={() =>
                void run(() =>
                  exportEntries(
                    ctx.classBase + "/events",
                    filters,
                    ctx.classroom.name + "-班级日志",
                  ),
                )
              }
            >
              <Download size={18} />
            </IconButton>
            {ctx.editable && (
              <button
                className="button subtle batch-button"
                aria-pressed={bulk}
                onClick={() => {
                  setBulk(!bulk);
                  setSelected([]);
                  setDeleting(null);
                }}
              >
                {bulk ? "完成" : "批量"}
              </button>
            )}
          </div>
        </div>
        {advanced && (
          <FilterBar
            filters={filters}
            set={set}
            students={ctx.students}
            tags={ctx.tags}
          />
        )}
        {bulk && (
          <div className="bulk-toolbar">
            <span>已选 {selected.length} 条</span>
            <select
              aria-label="批量标签"
              value={bulkTag}
              onChange={(e) => setBulkTag(e.target.value)}
            >
              <option value="">选择标签</option>
              {ctx.tags
                .filter((t) => !t.disabled)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
            </select>
            <button
              className="button"
              disabled={!selected.length || !bulkTag || busy}
              onClick={() => void batchEdit("tag", selected)}
            >
              添加标签
            </button>
            <button
              className="button danger"
              disabled={!selected.length || busy}
              onClick={() => setDeleting([...selected])}
            >
              删除
            </button>
            {deleting && (
              <Modal
                title={`将 ${deleting.length} 条事件移到回收站？`}
                onClose={() => { if (!busy) setDeleting(null); }}
              >
                <div className="form-stack">
                  <p>这些事件及跟进可在回收站恢复。</p>
                  <ErrorLine error={error} />
                  <div className="toolbar-actions">
                    <button className="button" disabled={busy} onClick={() => setDeleting(null)}>
                      返回检查
                    </button>
                    <button className="button danger" disabled={busy} onClick={() => void batchEdit("delete", deleting)}>
                      移到回收站
                    </button>
                  </div>
                </div>
              </Modal>
            )}
          </div>
        )}
        <ErrorLine error={data.error ?? error} />
        {data.isLoading ? (
          <Loading />
        ) : (
          <EntryList
            entries={entries}
            onEntry={onEntry}
            bulk={bulk}
            selected={selected}
            onSelect={(id) => setSelected(toggle(selected, id))}
            empty={
              <Empty
                title={filtered ? "没有符合条件的记录" : "这一页等你写下第一笔"}
                detail={
                  filtered ? undefined : "记录课堂、活动和学生的日常点滴。"
                }
                action={
                  ctx.editable &&
                  !filtered && (
                    <button className="button primary" onClick={() => onAdd()}>
                      <Plus size={17} />
                      新增事件
                    </button>
                  )
                }
              />
            }
          />
        )}
        {data.hasNextPage && (
          <button
            className="button load-more"
            onClick={() => void data.fetchNextPage()}
            disabled={data.isFetchingNextPage}
          >
            加载更多
          </button>
        )}
      </main>
      <aside className="journal-aside">
        <section className="aside-section">
          <h2>
            <CalendarDays size={17} />
            记录日历
          </h2>
          <CalendarGrid
            compact
            month={month}
            day={today}
            zone={ctx.workspace.timezone}
            onDay={onCalendar}
            onMove={(step) => setMonth(shiftMonth(month, step))}
            counts={Object.fromEntries(
              stats.data?.trend.map((row) => [row.date, row.count]) ?? [],
            )}
          />
          <button className="aside-link" onClick={monthFilter}>
            查看本月记录
            <ChevronRight size={16} />
          </button>
        </section>
        <section className="aside-section">
          <h2>
            <BookOpen size={17} />
            本月概览
          </h2>
          <div className="month-summary">
            <div>
              <strong>{stats.data?.summary.total ?? "–"}</strong>
              <span>事件记录</span>
            </div>
            <div>
              <strong>{stats.data?.summary.students ?? "–"}</strong>
              <span>涉及学生</span>
            </div>
            <div>
              <strong>{stats.data?.summary.pending ?? "–"}</strong>
              <span>待跟进</span>
            </div>
          </div>
        </section>
        {ctx.tags.some((t) => t.pinned && !t.disabled) && (
          <section className="aside-section tags-widget">
            <h2>
              <TagIcon size={16} />
              常用标签
            </h2>
            <div>
              {ctx.tags
                .filter((t) => t.pinned && !t.disabled)
                .slice(0, 8)
                .map((t) => (
                  <button
                    key={t.id}
                    className="surface-chip"
                    onClick={() => {
                      set("tag", t.id);
                      setAdvanced(true);
                    }}
                  >
                    <Chip tag={t} />
                  </button>
                ))}
            </div>
          </section>
        )}
      </aside>
    </div>
  );
}

export function CalendarPage({
  ctx,
  selected,
  onDay,
  onEntry,
  onAdd,
}: {
  ctx: JournalContext;
  selected: string;
  onDay: (value: string) => void;
  onEntry: (entry: Entry) => void;
  onAdd: (date: string) => void;
}) {
  const [month, setMonth] = useState(selected),
    [week, setWeek] = useState(false);
  useEffect(() => {
    setMonth(selected);
  }, [selected]);
  const start = month.slice(0, 7) + "-01",
    end = shiftDay(shiftMonth(start, 1), -1);
  const first = week
    ? shiftDay(
        selected,
        -((new Date(selected + "T12:00:00Z").getUTCDay() + 6) % 7),
      )
    : shiftDay(start, -6);
  const last = week ? shiftDay(first, 6) : shiftDay(end, 6);
  const stats = useQuery({
    queryKey: ["calendar", ctx.classBase, first, last],
    queryFn: () =>
      api<Statistics>(
        ctx.classBase +
          "/events/stats?" +
          filterQuery({ from: first, to: last }),
      ),
  });
  const dayEntries = useEntries(ctx.classBase + "/events", {
    from: selected,
    to: selected,
  });
  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>日历</h1>
          <p>{ctx.classroom.name}</p>
        </div>
        <div className="toolbar-actions">
          <select
            aria-label="日历视图"
            value={week ? "week" : "month"}
            onChange={(e) => {
              setWeek(e.target.value === "week");
              setMonth(selected);
            }}
          >
            <option value="month">月视图</option>
            <option value="week">周视图</option>
          </select>
          <input
            type="date"
            aria-label="跳转到日期"
            value={selected}
            onChange={(e) => {
              if (e.target.value) onDay(e.target.value);
            }}
          />
          <button
            className="button"
            onClick={() => onDay(localDate(ctx.workspace.timezone))}
          >
            今天
          </button>
        </div>
      </div>
      <CalendarGrid
        month={month}
        day={selected}
        week={week}
        zone={ctx.workspace.timezone}
        onDay={onDay}
        onMove={(step) =>
          week
            ? onDay(shiftDay(selected, step * 7))
            : setMonth(shiftMonth(month, step))
        }
        counts={Object.fromEntries(
          stats.data?.trend.map((row) => [row.date, row.count]) ?? [],
        )}
      />
      <div className="section-head calendar-day">
        <h2>
          {dateLabel(selected, {
            month: "long",
            day: "numeric",
            weekday: "long",
          })}
        </h2>
        {ctx.editable && (
          <button className="button primary" onClick={() => onAdd(selected)}>
            <Plus size={16} />
            新增事件
          </button>
        )}
      </div>
      <ErrorLine error={dayEntries.error ?? stats.error} />
      {dayEntries.isLoading ? (
        <Loading />
      ) : (
        <EntryList
          entries={dayEntries.data?.pages.flatMap((page) => page.entries) ?? []}
          onEntry={onEntry}
          empty={<Empty title="当天没有记录" />}
        />
      )}
      {dayEntries.hasNextPage && (
        <button
          className="button load-more"
          onClick={() => void dayEntries.fetchNextPage()}
        >
          加载更多
        </button>
      )}
    </main>
  );
}

import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRightLeft,
  ChevronRight,
  Download,
  Grid2X2,
  List,
  Pencil,
  Plus,
  Search,
  Upload,
  Users,
} from "lucide-react";
import {
  compareStudentNumbers,
  type Classroom,
  type Entry,
  student,
  studentStates,
  studentGender,
  studentGenders,
  type StudentGender,
  type Student,
} from "../../shared/model";
import { api, refresh } from "../api";
import {
  Chip,
  Empty,
  ErrorLine,
  IconButton,
  Loading,
  Modal,
  submitValues,
  useFormAction,
} from "../components/ui";
import {
  blankFilters,
  EntryList,
  exportEntries,
  FilterBar,
  filterQuery,
  type Filters,
  type JournalContext,
  type Statistics,
  useEntries,
} from "./journal";

const fields = [
  ["name", "姓名"],
  ["number", "学号"],
  ["groupName", "小组"],
  ["notes", "备注"],
  ["state", "状态"],
  ["gender", "性别"],
] as const;
const rosterAliases = {
  name: ["学生姓名", "学生名字", "名字"],
  number: ["学生学号", "学生编号", "学籍号", "校内学号"],
  groupName: ["分组", "学习小组", "组别"],
  notes: ["学生备注", "说明"],
  state: ["学生状态", "在校状态", "学籍状态"],
  gender: ["学生性别", "sex"],
};
const normalizeHeader = (value: string) =>
  value.normalize("NFKC").trim().replace(/[\s*]/g, "").toLowerCase();
function matchRosterColumns(headers: string[]) {
  return Object.fromEntries(
    fields.map(([key, label]) => {
      const names = [key, label, ...rosterAliases[key]].map(normalizeHeader);
      const index = headers.findIndex((header) =>
        names.includes(normalizeHeader(header)),
      );
      return [key, index < 0 ? "" : String(index)];
    }),
  );
}
const visible = (row: Student, q: string) =>
  [row.name, row.number, row.pinyin, row.initials].some((value) =>
    value.toLowerCase().includes(q.toLowerCase()),
  );
function GenderOptions() {
  return Object.entries(studentGenders).map(([value, label]) => (
    <option key={value} value={value}>
      {label}
    </option>
  ));
}

export function StudentForm({
  ctx,
  item,
  classes,
  onClose,
}: {
  ctx: JournalContext;
  item?: Student;
  classes: Classroom[];
  onClose: () => void;
}) {
  const { error, busy, run } = useFormAction();
  const [mode, setMode] = useState<"edit" | "transfer" | "delete">("edit");
  const path = ctx.classBase + "/students" + (item ? "/" + item.id : "");
  async function done(text: string) {
    await refresh();
    ctx.notify(text);
    onClose();
  }
  return (
    <Modal
      title={
        mode === "transfer" ? "转班或升学" : item ? "编辑学生" : "添加学生"
      }
      onClose={onClose}
    >
      {mode === "edit" && (
        <form
          className="form-stack"
          onSubmit={(event) => {
            const input = Object.fromEntries(submitValues(event));
            void run(async () => {
              await api(
                path,
                item ? "PATCH" : "POST",
                item ? input : { rows: [input] },
              );
              await done("学生资料已保存");
            });
          }}
        >
          <div className="form-grid">
            <label>
              姓名
              <input
                name="name"
                defaultValue={item?.name}
                maxLength={80}
                required
                autoFocus
              />
            </label>
            <label>
              学号
              <input
                name="number"
                defaultValue={item?.number}
                maxLength={40}
                required
              />
            </label>
            <label>
              小组
              <input
                name="groupName"
                defaultValue={item?.groupName}
                maxLength={40}
              />
            </label>
            <label>
              状态
              <select name="state" defaultValue={item?.state ?? "active"}>
                {Object.entries(studentStates).map(([value, text]) => (
                  <option key={value} value={value}>
                    {text}
                  </option>
                ))}
              </select>
            </label>
            <label>
              性别
              <select
                name="gender"
                defaultValue={item?.gender ?? "unspecified"}
              >
                <GenderOptions />
              </select>
            </label>
          </div>
          <label>
            备注
            <textarea
              name="notes"
              defaultValue={item?.notes}
              maxLength={2000}
              rows={3}
            />
          </label>
          <ErrorLine error={error} />
          <div className="modal-actions">
            {item && (
              <>
                <button
                  type="button"
                  className="button danger"
                  onClick={() => setMode("delete")}
                >
                  永久删除
                </button>
                {classes.some(
                  (row) => row.id !== ctx.classroom.id && !row.archived,
                ) && (
                  <button
                    type="button"
                    className="button"
                    onClick={() => setMode("transfer")}
                  >
                    <ArrowRightLeft size={16} />
                    转班
                  </button>
                )}
              </>
            )}
            <div className="spacer" />
            <button className="button primary" disabled={busy}>
              保存
            </button>
          </div>
        </form>
      )}
      {mode === "transfer" && (
        <form
          className="form-stack"
          onSubmit={(e) => {
            const input = Object.fromEntries(submitValues(e));
            void run(async () => {
              await api(path + "/transfer", "POST", input);
              await done("新班级关系已登记");
            });
          }}
        >
          <label>
            目标班级
            <select name="classId" required>
              {classes
                .filter((row) => row.id !== ctx.classroom.id && !row.archived)
                .map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
            </select>
          </label>
          <label>
            新学号
            <input
              name="number"
              defaultValue={item?.number}
              required
              maxLength={40}
            />
          </label>
          <label>
            新小组
            <input name="groupName" maxLength={40} />
          </label>
          <label>
            原班级状态
            <select name="state">
              <option value="transferred">转出</option>
              <option value="graduated">毕业</option>
            </select>
          </label>
          <ErrorLine error={error} />
          <button className="button primary" disabled={busy}>
            保存班级关系
          </button>
        </form>
      )}
      {mode === "delete" && (
        <div className="form-stack">
          <p>
            永久删除 {item?.name}{" "}
            的资料与所有班级关联？原事件正文和跟进记录会保留，请按需处理。
          </p>
          <ErrorLine error={error} />
          <div className="modal-actions">
            <button className="button" onClick={() => setMode("edit")}>
              取消
            </button>
            <button
              className="button danger"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await api(path, "DELETE");
                  await done("学生资料已删除");
                })
              }
            >
              确认永久删除
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
function Import({
  ctx,
  onClose,
}: {
  ctx: JournalContext;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<string[][]>([]),
    [mapping, setMapping] = useState<Record<string, string>>({}),
    [preview, setPreview] = useState(false),
    [incremental, setIncremental] = useState(false),
    [filename, setFilename] = useState("");
  const { error, busy, run, setError } = useFormAction();
  const fileInput = useRef<HTMLInputElement>(null);
  const headers = rows[0] ?? [];
  const imported = rows.slice(1).map((row) => {
    const obj = Object.fromEntries(
      fields.map(([key]) => [
        key,
        row[Number(mapping[key] || -1)]?.trim() ?? "",
      ]),
    ) as Record<(typeof fields)[number][0], string>;
    const state = Object.entries(studentStates).find(
      ([key, label]) => obj.state === key || obj.state === label,
    )?.[0];
    const genderText = obj.gender.normalize("NFKC").toLowerCase();
    const gender = ["男", "男生", "m", "male"].includes(genderText)
      ? "male"
      : ["女", "女生", "f", "female"].includes(genderText)
        ? "female"
        : ["", "未设置", "未填写", "未知"].includes(genderText)
          ? "unspecified"
          : genderText;
    return {
      ...obj,
      gender,
      state:
        state ??
        (["", "正常", "正常在读", "在校"].includes(obj.state)
          ? "active"
          : obj.state),
    };
  });
  const requiredMapped =
    !!mapping.name && !!mapping.number && mapping.name !== mapping.number;
  const currentRoster = new Map(ctx.students.map((row) => [row.number, row]));
  const numbers = new Set<string>();
  const issues = requiredMapped
    ? imported.flatMap((row, index) => {
        const reasons: string[] = [];
        if (!row.name) reasons.push("缺少姓名");
        if (!row.number) reasons.push("缺少学号");
        if (row.number &&
            (numbers.has(row.number) || (!incremental && currentRoster.has(row.number))))
          reasons.push("学号重复");
        if (row.number) numbers.add(row.number);
        if (!studentGender.safeParse(row.gender).success)
          reasons.push("性别请填写男、女或留空");
        if (!student.safeParse(row).success && !reasons.length)
          reasons.push("状态不识别或字段过长");
        return reasons.length
          ? ["第 " + (index + 1) + " 条记录：" + reasons.join("、")]
          : [];
      })
    : [];
  const plan = imported.map((row) => {
    const current = currentRoster.get(row.number);
    if (current && current.name !== row.name) return "学号对应姓名不同，跳过";
    if (current && row.groupName && row.groupName !== current.groupName)
      return "更新小组";
    return current ? "跳过" : "新增";
  });
  const additions = incremental ? imported.filter((_, index) => plan[index] === "新增") : imported;
  const groupUpdates = incremental ? imported.flatMap((row, index) => {
    const current = currentRoster.get(row.number);
    if (!current || plan[index] !== "更新小组") return [];
    return [{
      id: current.id,
      name: row.name,
      number: row.number,
      previous: current.groupName,
      groupName: row.groupName,
    }];
  }) : [];
  const plannedCount = additions.length + groupUpdates.length;
  const skipped = imported.length - plannedCount;
  const valid = plannedCount > 0 && requiredMapped && !issues.length;
  return (
    <Modal title="导入学生名单" onClose={onClose} wide>
      <div className="form-stack">
        <p className="muted">支持 .xlsx 和 .csv，姓名和学号为必填列。</p>
        <div className="flex flex-wrap items-center gap-2">
          <button
            className="button primary"
            type="button"
            disabled={busy}
            onClick={() => fileInput.current?.click()}
          >
            <Upload size={16} />
            {filename ? "更换名单文件" : "选择名单文件"}
          </button>
          <button
            className="button"
            type="button"
            onClick={() =>
              void run(async () => {
                const { writeCsv } = await import("./sheets");
                writeCsv(
                  "学生名单模板",
                  fields.map(([, label]) => label),
                  [],
                );
              })
            }
          >
            <Download size={16} />
            下载 CSV 模板
          </button>
        </div>
        <input
          ref={fileInput}
          type="file"
          hidden
          accept=".csv,.xlsx"
          disabled={busy}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            if (!file) return;
            e.currentTarget.value = "";
            setFilename(file.name);
            setRows([]);
            setPreview(false);
            void run(async () => {
              try {
                const { readSheet } = await import("./sheets");
                const parsed = await readSheet(file);
                const located = parsed.slice(0, 10).findIndex((line) => {
                  const match = matchRosterColumns(line);
                  return match.name !== "" && match.number !== "";
                });
                const roster = parsed.slice(Math.max(0, located));
                if (roster.length < 2) {
                  setError("文件只有表头或没有有效记录，请至少填写一名学生");
                  return;
                }
                if (
                  roster.length > 501 ||
                  roster.some((line) => line.length > 100)
                ) {
                  setError("一次最多导入 500 名学生和 100 列");
                  return;
                }
                setRows(roster);
                setMapping(matchRosterColumns(roster[0]));
              } catch (issue) {
                setError(
                  issue instanceof Error ? issue.message : "无法读取文件",
                );
              }
            });
          }}
        />
        {filename && (
          <p className="muted" role="status">
            已选择：{filename}
          </p>
        )}
        {!!rows.length && (
          <>
            <div className="form-grid">
              {fields.map(([key, label]) => (
                <label key={key}>
                  {label}
                  <select
                    value={mapping[key] ?? ""}
                    onChange={(e) => {
                      setMapping({ ...mapping, [key]: e.target.value });
                      setPreview(false);
                    }}
                  >
                    <option value="">不匹配</option>
                    {headers.map((header, index) => (
                      <option value={index} key={index}>
                        {header || "第 " + (index + 1) + " 列"}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <p className="muted">共 {imported.length} 条记录。</p>
            <label className="check">
              <input
                type="checkbox"
                checked={incremental}
                disabled={busy}
                onChange={(e) => {
                  setIncremental(e.target.checked);
                  setPreview(false);
                }}
              />
              增量导入
            </label>
            {incremental && (
              <p className="muted">已有学生按学号和姓名匹配，只更新文件中填写的小组。姓名不匹配或小组没有变化的学生会跳过。</p>
            )}
            {!requiredMapped && (
              <p role="status" className="danger-text">
                请分别匹配「姓名」和「学号」列。
              </p>
            )}
            {issues.length > 0 && (
              <ul className="danger-text" role="status">
                {issues.slice(0, 8).map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
                {issues.length > 8 && (
                  <li>另有 {issues.length - 8} 条记录需要检查。</li>
                )}
              </ul>
            )}
            {preview && (
              <div className="table-wrap">
                {incremental && (
                  <p role="status">新增 {additions.length} 人 · 更新小组 {groupUpdates.length} 人 · 跳过 {skipped} 人</p>
                )}
                <table>
                  <thead>
                    <tr>
                      <th>姓名</th>
                      <th>学号</th>
                      <th>小组</th>
                      <th>状态</th>
                      <th>性别</th>
                      {incremental && <th>导入操作</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {imported.map((row, i) => (
                      <tr key={i}>
                        <td>{row.name}</td>
                        <td>{row.number}</td>
                        <td>{row.groupName}</td>
                        <td>
                          {studentStates[row.state as Student["state"]] ??
                            row.state}
                        </td>
                        <td>
                          {studentGenders[row.gender as StudentGender] ??
                            row.gender}
                        </td>
                        {incremental && <td>{plan[i]}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
        <ErrorLine error={error} />
        <div className="modal-actions">
          {!preview ? (
            <button
              className="button"
              disabled={!rows.length || !requiredMapped || busy}
              onClick={() => setPreview(true)}
            >
              预览名单
            </button>
          ) : (
            <button
              className="button primary"
              disabled={!valid || busy}
              onClick={() =>
                void run(async () => {
                  const result = await api<{ count: number; updated: number; skipped: number }>(
                    ctx.classBase + "/students",
                    "POST",
                    { rows: additions, groupUpdates },
                  );
                  await refresh();
                  ctx.notify(incremental
                    ? `新增 ${result.count} 人，更新小组 ${result.updated} 人，跳过 ${skipped + result.skipped} 人`
                    : "名单已导入");
                  onClose();
                })
              }
            >
              确认导入 {plannedCount} 人
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
function BulkGender({
  ctx,
  rows,
  onClose,
}: {
  ctx: JournalContext;
  rows: Student[];
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<Record<string, StudentGender>>({});
  const [fill, setFill] = useState<StudentGender | "">("");
  const { error, busy, run } = useFormAction();
  const changes = rows.flatMap((row) => {
    const gender = draft[row.id];
    return gender && gender !== row.gender ? [{ id: row.id, gender }] : [];
  });
  return (
    <Modal title="批量设置性别" wide onClose={onClose}>
      <div className="form-stack">
        <div className="toolbar-actions flex-wrap">
          <select
            aria-label="统一设置为"
            value={fill}
            onChange={(e) => setFill(e.target.value as StudentGender | "")}
          >
            <option value="">选择性别</option>
            <GenderOptions />
          </select>
          <button
            className="button"
            disabled={!fill || busy || rows.length > 500}
            onClick={() => {
              if (fill)
                setDraft(Object.fromEntries(rows.map((row) => [row.id, fill])));
            }}
          >
            应用到当前 {rows.length} 人
          </button>
        </div>
        <div className="table-wrap student-gender-table">
          <table>
            <thead>
              <tr>
                <th>学号</th>
                <th>姓名</th>
                <th>性别</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>{row.number}</td>
                  <td>{row.name}</td>
                  <td>
                    <select
                      aria-label={row.name + "（" + row.number + "）的性别"}
                      value={draft[row.id] ?? row.gender}
                      disabled={busy}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          [row.id]: e.target.value as StudentGender,
                        })
                      }
                    >
                      <GenderOptions />
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {changes.length > 500 && (
          <p className="danger-text">一次最多修改 500 人，请先缩小名单范围。</p>
        )}
        <ErrorLine error={error} />
        <div className="modal-actions">
          <button
            className="button primary"
            disabled={!changes.length || changes.length > 500 || busy}
            onClick={() =>
              void run(async () => {
                const result = await api<{ count: number }>(
                  ctx.classBase + "/students/gender",
                  "PATCH",
                  { changes },
                );
                await refresh();
                ctx.notify("已更新 " + result.count + " 名学生");
                onClose();
              })
            }
          >
            保存 {changes.length} 项修改
          </button>
        </div>
      </div>
    </Modal>
  );
}
export function StudentPage({
  ctx,
  classes,
  onStudent,
}: {
  ctx: JournalContext;
  classes: Classroom[];
  onStudent: (student: Student) => void;
}) {
  const [search, setSearch] = useState(""),
    [group, setGroup] = useState(""),
    [grid, setGrid] = useState(false),
    [editing, setEditing] = useState(false),
    [importing, setImporting] = useState(false),
    [settingGender, setSettingGender] = useState(false),
    [archived, setArchived] = useState(false);
  const { error, busy, run } = useFormAction();
  const groups = [
    ...new Set(ctx.students.map((row) => row.groupName).filter(Boolean)),
  ];
  const rows = ctx.students
    .filter(
      (row) =>
        visible(row, search) &&
        (!group || row.groupName === group) &&
        (archived || row.state !== "archived"),
    )
    .sort(compareStudentNumbers);
  async function saveList(format: "csv" | "xlsx") {
    const { writeCsv, writeExcel } = await import("./sheets");
    const data = rows.map((row) => [
      row.name,
      row.number,
      row.groupName,
      row.notes,
      studentStates[row.state],
      row.gender === "unspecified" ? "" : studentGenders[row.gender],
    ]);
    const headers = fields.map((field) => field[1]);
    if (format === "csv")
      writeCsv(ctx.classroom.name + "-学生名单", headers, data);
    else await writeExcel(ctx.classroom.name + "-学生名单", headers, data);
  }
  const writable = ctx.classroom.role === "owner" && ctx.editable;
  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>学生</h1>
          <p>
            {ctx.classroom.name} · {ctx.students.length} 人
          </p>
        </div>
        {writable && (
          <div className="toolbar-actions">
            <button
              className="button"
              disabled={!rows.length}
              onClick={() => setSettingGender(true)}
            >
              批量设置性别
            </button>
            <button className="button" onClick={() => setImporting(true)}>
              <Upload size={16} />
              导入名单
            </button>
            <button className="button primary" onClick={() => setEditing(true)}>
              <Plus size={17} />
              添加学生
            </button>
          </div>
        )}
      </div>
      <div className="filters student-filters">
        <label className="search-field">
          <Search size={17} />
          <input
            aria-label="搜索学生"
            placeholder="姓名、拼音或学号"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <select
          aria-label="筛选小组"
          value={group}
          onChange={(e) => setGroup(e.target.value)}
        >
          <option value="">全部小组</option>
          {groups.map((g) => (
            <option key={g}>{g}</option>
          ))}
        </select>
        <label className="check">
          <input
            type="checkbox"
            checked={archived}
            onChange={(e) => setArchived(e.target.checked)}
          />
          含归档
        </label>
        <div className="spacer" />
        <IconButton
          label={grid ? "列表视图" : "网格视图"}
          onClick={() => setGrid(!grid)}
        >
          {grid ? <List size={19} /> : <Grid2X2 size={19} />}
        </IconButton>
        <button
          className="button"
          disabled={busy || !rows.length}
          onClick={() => void run(() => saveList("csv"))}
        >
          <Download size={16} />
          CSV
        </button>
        <button
          className="button"
          disabled={busy || !rows.length}
          onClick={() => void run(() => saveList("xlsx"))}
        >
          <Download size={16} />
          Excel
        </button>
      </div>
      <ErrorLine error={error} />
      {rows.length ? (
        <div className={grid ? "student-grid" : "student-list"}>
          {rows.map((row) => (
            <button
              className="student-row"
              key={row.id}
              onClick={() => onStudent(row)}
            >
              <span className="avatar">{row.name.slice(-2)}</span>
              <span className="student-info">
                <strong>{row.name}</strong>
                <small>
                  {row.number}
                  {row.groupName && " · " + row.groupName}
                </small>
              </span>
              <span className="muted">
                {row.gender === "unspecified"
                  ? ""
                  : studentGenders[row.gender] + " · "}
                {studentStates[row.state]}
              </span>
              <ChevronRight size={17} />
            </button>
          ))}
        </div>
      ) : (
        <Empty
          icon={Users}
          title={ctx.students.length ? "没有匹配的学生" : "还没有学生"}
          action={
            writable &&
            !ctx.students.length && (
              <button
                className="button primary"
                onClick={() => setImporting(true)}
              >
                <Upload size={16} />
                导入名单
              </button>
            )
          }
        />
      )}
      {editing && (
        <StudentForm
          ctx={ctx}
          classes={classes}
          onClose={() => setEditing(false)}
        />
      )}
      {importing && <Import ctx={ctx} onClose={() => setImporting(false)} />}
      {settingGender && (
        <BulkGender
          ctx={ctx}
          rows={rows}
          onClose={() => setSettingGender(false)}
        />
      )}
    </main>
  );
}
export function StudentProfile({
  ctx,
  student: initial,
  classes,
  onBack,
  onEntry,
  onAdd,
}: {
  ctx: JournalContext;
  student: Student;
  classes: Classroom[];
  onBack: () => void;
  onEntry: (entry: Entry) => void;
  onAdd: () => void;
}) {
  const row = ctx.students.find((s) => s.id === initial.id) ?? initial;
  const [filters, setFilters] = useState(blankFilters),
    [editing, setEditing] = useState(false);
  const { error, busy, run } = useFormAction();
  const path = ctx.base + "/events";
  const filter = { ...filters, student: row.id };
  const listed = useEntries(path, filter);
  const stats = useQuery({
    queryKey: ["student-summary", path, row.id],
    queryFn: () =>
      api<Statistics>(path + "/stats?" + filterQuery({ student: row.id })),
  });
  const writable = ctx.classroom.role === "owner" && ctx.editable;
  return (
    <main className="page">
      <button className="button subtle back-button" onClick={onBack}>
        <ArrowLeft size={17} />
        学生
      </button>
      <div className="page-head profile-head">
        <div className="student-hero">
          <span className="avatar large">{row.name.slice(-2)}</span>
          <div>
            <h1>{row.name}</h1>
            <p>
              {row.number} · {ctx.classroom.name}
              {row.groupName && " · " + row.groupName} ·{" "}
              {studentStates[row.state]}
              {row.gender !== "unspecified" &&
                " · " + studentGenders[row.gender]}
            </p>
          </div>
        </div>
        <div className="toolbar-actions">
          {writable && (
            <button className="button" onClick={() => setEditing(true)}>
              <Pencil size={16} />
              编辑资料
            </button>
          )}
          <button
            className="button"
            disabled={busy}
            onClick={() =>
              void run(() =>
                exportEntries(path, filter, row.name + "-历史事件"),
              )
            }
          >
            <Download size={16} />
            导出
          </button>
          {ctx.editable && (
            <button className="button primary" onClick={onAdd}>
              <Plus size={16} />
              新增事件
            </button>
          )}
        </div>
      </div>
      {row.notes && <p className="profile-note">{row.notes}</p>}
      <div className="metric-strip">
        <div>
          <strong>{stats.data?.summary.total ?? "–"}</strong>
          <span>历史事件</span>
        </div>
        <button
          onClick={() =>
            setFilters({ ...blankFilters, pending: filters.pending ? "" : "1" })
          }
          aria-pressed={!!filters.pending}
        >
          <strong>{stats.data?.summary.pending ?? "–"}</strong>
          <span>待跟进</span>
        </button>
        <button
          onClick={() =>
            setFilters({ ...blankFilters, praise: filters.praise ? "" : "1" })
          }
          aria-pressed={!!filters.praise}
        >
          <strong>{stats.data?.summary.praise ?? "–"}</strong>
          <span>表扬记录</span>
        </button>
      </div>
      {!!stats.data?.tags.length && (
        <div className="surface-chips">
          {stats.data.tags.slice(0, 7).map((t) => (
            <button
              key={t.id}
              className="surface-chip"
              onClick={() =>
                setFilters({
                  ...filters,
                  tag: filters.tag === t.id ? "" : t.id,
                })
              }
            >
              <Chip tag={t} />
              <small>{t.count}</small>
            </button>
          ))}
        </div>
      )}
      <div className="section-head">
        <h2>成长记录</h2>
      </div>
      <FilterBar
        filters={filters}
        set={(key, value) => setFilters({ ...filters, [key]: value })}
        tags={ctx.tags}
        students={[]}
      />
      <ErrorLine error={error ?? listed.error ?? stats.error} />
      {listed.isLoading ? (
        <Loading />
      ) : (
        <EntryList
          entries={listed.data?.pages.flatMap((p) => p.entries) ?? []}
          onEntry={onEntry}
        />
      )}
      {listed.hasNextPage && (
        <button
          className="button load-more"
          onClick={() => void listed.fetchNextPage()}
        >
          加载更多
        </button>
      )}
      {editing && (
        <StudentForm
          ctx={ctx}
          item={row}
          classes={classes}
          onClose={() => setEditing(false)}
        />
      )}
    </main>
  );
}

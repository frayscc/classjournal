import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, refresh } from "../api";
import { defaultTags, eventTitle, localDate, statuses, TRASH_DAYS, type Classroom, type Entry, type Followup, type Workspace } from "../../shared/model";
import { Empty, ErrorLine, Loading, shiftDay, useFormAction } from "../components/ui";
import { EntryList, useEntries } from "./journal";

const reportTags = new Set<string>(defaultTags.flatMap(([, , names]) => [...names]));

export default function Workbench({ base, workspace, classes, onEntry, notify, initialDue = "" }: {
  base: string;
  workspace: Workspace;
  classes: Classroom[];
  onEntry: (entry: Entry) => void;
  notify: (text: string) => void;
  initialDue?: string;
}) {
  const [view, setView] = useState<"pending" | "weekly" | "trash">("pending");
  const [classId, setClass] = useState("");
  const [due, setDue] = useState(initialDue);
  const today = localDate(workspace.timezone);
  const [start, setStart] = useState(() => shiftDay(today, -6));
  const [end, setEnd] = useState(today);
  const [after, setAfter] = useState("");
  const [before, setBefore] = useState("");
  const [selection, setSelection] = useState<string[]>([]);
  const [report, setReport] = useState("");
  const [includeNotes, setIncludeNotes] = useState(false);
  const { error, busy, run } = useFormAction();
  const editable = classes.filter((row) => row.role !== "viewer" && !row.archived);
  const trashClass = editable.find((row) => row.id === classId)?.id ?? editable[0]?.id;
  const classPath = (id: string) => base + "/classes/" + id + "/events";
  const filters = view === "weekly" ? { classId, from: start, to: end } :
    { classId, pending: "1", due, from: after, to: before };
  const entries = useEntries(base + "/events", filters, view !== "trash");
  const trash = useQuery({
    queryKey: ["trash", base, trashClass],
    queryFn: () => api<Entry[]>(classPath(trashClass!) + "/trash"),
    enabled: view === "trash" && !!trashClass,
  });
  const rows = entries.data?.pages.flatMap((page) => page.entries) ?? [];

  function generateReport() {
    void run(async () => {
      const chosen = rows.filter((row) => selection.includes(row.id));
      const details: { entry: Entry; followups: Followup[] }[] = [];
      for (let index = 0; index < chosen.length; index += 5) {
        details.push(...await Promise.all(chosen.slice(index, index + 5).map((row) =>
          api<{ entry: Entry; followups: Followup[] }>(classPath(row.classId) + "/" + row.id),
        )));
      }
      const lines = details.map(({ entry, followups }) => {
        const labels = entry.tags.filter((tag) => reportTags.has(tag.name)).map((tag) => tag.name).join("、");
        const title = includeNotes ? eventTitle(entry) : labels || "班级事件";
        const summary = `- ${entry.date} ${title}（${statuses[entry.status]}，${followups.length} 条跟进）`;
        if (!includeNotes) return summary;
        return [summary, entry.body, ...followups.map((item) => item.body)].filter(Boolean).join("\n  ");
      });
      setReport([`班级周报 ${start} 至 ${end}`, "", ...lines].join("\n"));
    });
  }

  return (
    <main className="page">
      <div className="page-head"><h1>跟进工作台</h1></div>
      <div className="journal-tabs" aria-label="工作台视图">
        {([["pending", "待跟进"], ["weekly", "班级周报"], ["trash", "回收站"]] as const).map(([id, title]) => (
          <button className={view === id ? "active" : ""} key={id} onClick={() => {
            setView(id);
            setSelection([]);
            setReport("");
          }}>{title}</button>
        ))}
      </div>
      <section className="setting-section form-stack">
        <div className="form-grid">
          <label>班级
            <select value={view === "trash" ? trashClass ?? "" : classId} onChange={(event) => {
              setClass(event.target.value);
              setSelection([]);
              setReport("");
            }}>
              {view !== "trash" && <option value="">全部可访问班级</option>}
              {(view === "trash" ? editable : classes).map((row) => (
                <option value={row.id} key={row.id}>{row.name}</option>
              ))}
            </select>
          </label>
          {view === "pending" && (
            <>
              <label>截止日期筛选<select value={due} onChange={(event) => setDue(event.target.value)}>
                <option value="">所有待跟进</option><option value="today">今天到期</option><option value="overdue">已经逾期</option>
              </select></label>
              <label>事件始于<input type="date" value={after} onChange={(event) => setAfter(event.target.value)} /></label>
              <label>事件止于<input type="date" value={before} onChange={(event) => setBefore(event.target.value)} /></label>
            </>
          )}
          {view === "weekly" && (
            <>
              <label>周报起始<input type="date" value={start} onChange={(event) => {
                setStart(event.target.value); setSelection([]); setReport("");
              }} /></label>
              <label>周报结束<input type="date" value={end} onChange={(event) => {
                setEnd(event.target.value); setSelection([]); setReport("");
              }} /></label>
            </>
          )}
        </div>
        <ErrorLine error={error ?? (view === "trash" ? trash.error : entries.error)} />
        {view === "trash" ? (
          <>
            <p className="muted">删除的事件保留 {TRASH_DAYS} 天。恢复时会带回跟进和现有学生关联。</p>
            {trash.isLoading && <Loading />}
            {(!trashClass || trash.data?.length === 0) && <Empty title="没有可恢复的事件" />}
            {trash.data?.map((row) => (
              <div className="management-row" key={row.id}>
                <div><strong>{eventTitle(row)}</strong><small>{row.date}</small></div>
                <button className="button" disabled={busy} onClick={() => void run(async () => {
                  await api(classPath(row.classId) + "/" + row.id + "/restore", "POST");
                  await refresh();
                  notify("事件已恢复");
                })}>恢复事件</button>
              </div>
            ))}
          </>
        ) : (
          <>
            {entries.isLoading ? <Loading /> : view === "weekly" ? (
              <EntryList entries={rows} onEntry={onEntry} bulk selected={selection} onSelect={(id) =>
                setSelection((old) => old.includes(id) ? old.filter((item) => item !== id) :
                  old.length < 30 ? [...old, id] : old)} />
            ) : rows.length === 0 ? <Empty title="没有符合条件的待跟进事件" /> : (
              rows.map((row) => (
                <div className="management-row" key={row.id}>
                  <div>
                    <button className="button subtle" onClick={() => onEntry(row)}>{eventTitle(row)}</button>
                    <small>{classes.find((item) => item.id === row.classId)?.name} · {row.date}
                      {row.dueDate && ` · ${row.dueDate} 截止`}</small>
                  </div>
                  {editable.some((item) => item.id === row.classId) && (
                    <button className="button" disabled={busy} onClick={() => void run(async () => {
                      await api(classPath(row.classId) + "/" + row.id + "/followups", "POST", { body: "已完成跟进", status: "done" });
                      await refresh();
                      notify("跟进已完成");
                    })}>标记完成</button>
                  )}
                </div>
              ))
            )}
            {entries.hasNextPage && <button className="button" onClick={() => void entries.fetchNextPage()} disabled={entries.isFetchingNextPage}>加载更多</button>}
            {view === "weekly" && (
              <>
                <span className="muted">已选 {selection.length} 条，最多 30 条</span>
                <label className="check"><input type="checkbox" checked={includeNotes} onChange={(event) => {
                  setIncludeNotes(event.target.checked);
                  setReport("");
                }} />加入原文和跟进内容（分享前请检查姓名及敏感信息）</label>
                <button className="button primary" disabled={!selection.length || busy || !start || !end || start > end} onClick={generateReport}>生成周报草稿</button>
                {report && (
                  <>
                    <label>周报草稿<textarea value={report} rows={12} onChange={(event) => setReport(event.target.value)} /></label>
                    <button className="button" onClick={() => void run(async () => {
                      await navigator.clipboard.writeText(report);
                      notify("周报已复制");
                    })}>复制周报</button>
                  </>
                )}
              </>
            )}
          </>
        )}
      </section>
    </main>
  );
}

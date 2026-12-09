import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import {
  BarChart3,
  BookOpen,
  CalendarDays,
  ChevronDown,
  ChevronsUpDown,
  ClipboardList,
  FolderPlus,
  LogOut,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Users,
} from "lucide-react";
import { api, ApiError, auth, query, type Profile } from "./api";
import {
  localDate,
  type Classroom,
  type Entry,
  type Group,
  type Student,
  type Tag,
  type Workspace,
} from "../shared/model";
import {
  Brand,
  classIcons,
  Empty,
  ErrorLine,
  IconButton,
  Loading,
  Modal,
  Toast,
} from "./components/ui";
import { Access } from "./features/access";
import {
  CalendarPage,
  cloneDraft,
  EventDetail,
  EventEditor,
  blankDraft,
  type Draft,
  type SuspendedDraft,
  type JournalContext,
  Timeline,
} from "./features/journal";
import { StudentPage, StudentProfile } from "./features/students";
import { SearchPage } from "./features/explore";
const Workbench = lazy(() => import("./features/workbench"));
const StatisticsPage = lazy(() => import("./features/statistics"));
import {
  ClassroomForm,
  Platform,
  SettingsPage,
  WorkspaceForm,
} from "./features/settings";
import "./styles.css";

const views = [
  ["timeline", "时间轴", BookOpen],
  ["students", "学生", Users],
  ["calendar", "日历", CalendarDays],
  ["statistics", "统计", BarChart3],
  ["workbench", "跟进", ClipboardList],
  ["settings", "设置", Settings],
] as const;
type View = (typeof views)[number][0] | "platform" | "search";
type Target = { classId: string; id: string };
function Shell({
  profile,
  onLogout,
}: {
  profile: Profile;
  onLogout: () => void;
}) {
  const [view, setView] = useState<View>("timeline"),
    [workspaceId, setWorkspace] = useState(""),
    [classId, setClass] = useState(""),
    [workspaceMenu, setWorkspaceMenu] = useState(false),
    [classMenu, setClassMenu] = useState(false);
  const [workspaceForm, setWorkspaceForm] = useState(false),
    [classForm, setClassForm] = useState(false),
    [selectedDay, setDay] = useState(""),
    [dueFilter, setDueFilter] = useState("");
  const [studentTarget, setStudentTarget] = useState<Target | null>(null),
    [entry, setEntry] = useState<Entry | null>(null),
    [draft, setDraft] = useState<Draft | null>(null),
    [suspended, setSuspended] = useState<Record<string, SuspendedDraft>>({}),
    [lastSaved, setLastSaved] = useState<Record<string, Draft>>({}),
    [resume, setResume] = useState<SuspendedDraft>(),
    [startInQuick, setStartInQuick] = useState(false),
    [editClass, setEditClass] = useState(""),
    [text, setText] = useState(""),
    [toast, setToast] = useState("");
  const [recent, setRecent] = useState({
    studentIds: [] as string[],
    tagIds: [] as string[],
  });
  const notify = useCallback((value: string) => setToast(value), []);
  const dismissToast = useCallback(() => setToast(""), []);
  const searchRef = useRef<HTMLInputElement>(null);

  const workspaces = useQuery({
    queryKey: ["workspaces"],
    queryFn: () => api<Workspace[]>("/workspaces"),
  });
  const workspace =
    workspaces.data?.find((row) => row.id === workspaceId) ??
    workspaces.data?.[0];
  const base = workspace ? "/workspaces/" + workspace.id : "";
  const classes = useQuery({
    queryKey: ["classes", base],
    queryFn: () => api<Classroom[]>(base + "/classes"),
    enabled: !!base,
  });
  const classroom =
    classes.data?.find((row) => row.id === classId) ??
    classes.data?.find((row) => !row.archived) ??
    classes.data?.[0];
  const tagData = useQuery({
    queryKey: ["tags", base],
    queryFn: () => api<{ tags: Tag[]; groups: Group[] }>(base + "/tags"),
    enabled: !!base,
  });
  const focusClass =
    classes.data?.find(
      (row) =>
        row.id === (entry?.classId ?? (draft ? editClass : classroom?.id)),
    ) ?? classroom;
  const focusBase = focusClass ? base + "/classes/" + focusClass.id : "";
  const currentBase = classroom ? base + "/classes/" + classroom.id : "";
  const currentRoster = useQuery({
    queryKey: ["roster", currentBase],
    queryFn: () => api<Student[]>(currentBase + "/students"),
    enabled: !!currentBase,
  });
  const detailRoster = useQuery({
    queryKey: ["roster", focusBase],
    queryFn: () => api<Student[]>(focusBase + "/students"),
    enabled: !!focusBase && focusBase !== currentBase,
  });
  const tags = tagData.data?.tags ?? [],
    groups = tagData.data?.groups ?? [];
  const today = localDate(workspace?.timezone);
  const currentDay = selectedDay || today;
  const makeContext = (
    row: Classroom | undefined,
    roster: Student[] | undefined,
  ): JournalContext | undefined =>
    row && workspace
      ? {
          classroom: row,
          workspace,
          base,
          classBase: base + "/classes/" + row.id,
          students: roster ?? [],
          tags,
          groups,
          editable: row.role !== "viewer" && !row.archived,
          notify,
        }
      : undefined;
  const ctx = makeContext(classroom, currentRoster.data);
  const detail = makeContext(
    focusClass,
    focusBase === currentBase ? currentRoster.data : detailRoster.data,
  );
  const student = currentRoster.data?.find(
    (row) =>
      row.id === studentTarget?.id && row.classId === studentTarget.classId,
  );
  const selection = Boolean(view === "students" && student);
  function changeView(next: View) {
    setWorkspaceMenu(false);
    setClassMenu(false);
    setStudentTarget(null);
    setView(next);
    setDueFilter("");
  }
  function changeWorkspace(id: string) {
    setWorkspace(id);
    setClass("");
    setDay("");
    setRecent({ studentIds: [], tagIds: [] });
    changeView("timeline");
  }
  function changeClass(id: string) {
    setClass(id);
    setDay("");
    changeView("timeline");
  }
  function openDraft(date?: string, studentId?: string, quick = false) {
    if (!ctx?.editable) return;
    setEditClass(ctx.classroom.id);
    setStartInQuick(quick);
    setResume(suspended[ctx.classBase]);
    setDraft(
      blankDraft(
        date ?? (view === "calendar" ? currentDay : today),
        studentId ?? (selection ? student?.id : undefined),
      ),
    );
  }
  function related(entry: Entry, copy?: boolean) {
    setEntry(null);
    setEditClass(entry.classId);
    setStartInQuick(false);
    setResume(undefined);
    setDraft(cloneDraft(entry, copy));
  }
  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      if (
        document.querySelector("dialog[open]") ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.defaultPrevented
      )
        return;
      const target = event.target as HTMLElement;
      if (target?.matches("input,textarea,select,[contenteditable]")) return;
      if (event.key.toLowerCase() === "n" && ctx?.editable) {
        event.preventDefault();
        openDraft(undefined, undefined, event.shiftKey);
      }
      if (event.key === "/") {
        event.preventDefault();
        if (searchRef.current?.offsetWidth) searchRef.current.focus();
        else changeView("search");
      }
    }
    document.addEventListener("keydown", keyboard);
    return () => document.removeEventListener("keydown", keyboard);
  });
  const error =
    workspaces.error ?? classes.error ?? tagData.error ?? currentRoster.error;
  const needClass =
    view !== "settings" && view !== "platform" && view !== "search" && view !== "workbench";
  const ClassIcon = classroom ? classIcons[classroom.icon] : BookOpen;
  const [logoutConfirm, setLogoutConfirm] = useState(false);
  return (
    <div className="shell">
      <aside className="sidebar">
        <button
          className="brand-home"
          aria-label="ClassJournal 首页"
          onClick={() => changeView("timeline")}
        >
          <Brand />
        </button>
        <div className="workspace-wrap">
          <button
            className="workspace-switch"
            onClick={() => {
              setWorkspaceMenu(!workspaceMenu);
              setClassMenu(false);
            }}
            aria-expanded={workspaceMenu}
            aria-label="切换工作空间"
          >
            <span className="workspace-icon">
              {workspace?.name.slice(0, 1) ?? "班"}
            </span>
            <span className="workspace-label">
              <strong>{workspace?.name ?? "工作空间"}</strong>
              <small>
                {workspace?.role === "owner" ? "我的工作台" : "协作工作台"}
              </small>
            </span>
            <ChevronsUpDown size={15} />
          </button>
          {workspaceMenu && (
            <div className="menu workspace-menu">
              {workspaces.data?.map((row) => (
                <button key={row.id} onClick={() => changeWorkspace(row.id)}>
                  {row.name}
                  {row.id === workspace?.id && <span>当前</span>}
                </button>
              ))}
              <button
                onClick={() => {
                  setWorkspaceForm(true);
                  setWorkspaceMenu(false);
                }}
              >
                <FolderPlus size={17} />
                新建工作空间
              </button>
              <button
                className="mobile-logout"
                onClick={() => {
                  setWorkspaceMenu(false);
                  setLogoutConfirm(true);
                }}
              >
                <LogOut size={17} />
                退出登录
              </button>
            </div>
          )}
        </div>
        <div className="nav-caption">工作台</div>
        <nav aria-label="主导航">
          {views.map(([key, label, Icon]) => (
            <button
              key={key}
              aria-current={view === key ? "page" : undefined}
              title={label}
              onClick={() => changeView(key)}
            >
              <Icon size={19} />
              <span>{label}</span>
            </button>
          ))}
          {profile.role === "admin" && (
            <button
              aria-current={view === "platform" ? "page" : undefined}
              title="平台管理"
              onClick={() => changeView("platform")}
            >
              <ShieldCheck size={19} />
              <span>平台管理</span>
            </button>
          )}
        </nav>
        <div className="sidebar-bottom">
          <div className="account-row">
            <button
              className="profile-button"
              onClick={() => changeView("settings")}
              title="个人设置"
            >
              <span className="avatar">{profile.name.slice(-2)}</span>
              <span>
                <strong>{profile.name}</strong>
                <small>{profile.role === "admin" ? "管理员" : "教师"}</small>
              </span>
            </button>
            <IconButton label="退出登录" onClick={() => setLogoutConfirm(true)}>
              <LogOut size={17} />
            </IconButton>
          </div>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div className="class-menu-wrap">
            <button
              type="button"
              className="class-trigger"
              aria-expanded={classMenu}
              onClick={() => {
                setClassMenu(!classMenu);
                setWorkspaceMenu(false);
              }}
            >
              <span className="class-icon" style={{ color: classroom?.color }}>
                <ClassIcon size={17} />
              </span>
              <strong>{classroom?.name ?? "选择班级"}</strong>
              <ChevronDown size={15} />
            </button>
            {classMenu && (
              <div className="menu class-menu">
                {classes.data?.map((row) => (
                  <button key={row.id} onClick={() => changeClass(row.id)}>
                    {row.name}
                    {row.archived ? (
                      <span>已归档</span>
                    ) : row.id === classroom?.id ? (
                      <span>当前</span>
                    ) : null}
                  </button>
                ))}
                {workspace?.role === "owner" && (
                  <button
                    onClick={() => {
                      setClassMenu(false);
                      setClassForm(true);
                    }}
                  >
                    <Plus size={17} />
                    创建班级
                  </button>
                )}
                {!classes.data?.length && workspace?.role !== "owner" && (
                  <span className="menu-note">暂无可访问班级</span>
                )}
              </div>
            )}
          </div>
          <div className="header-actions">
            {base && (
              <>
                <form
                  className="header-search"
                  role="search"
                  onSubmit={(e) => {
                    e.preventDefault();
                    changeView("search");
                  }}
                >
                  <Search size={17} />
                  <input
                    ref={searchRef}
                    placeholder="搜索班级日志"
                    aria-label="搜索班级日志"
                    value={text}
                    onFocus={() => {
                      if (view !== "search") changeView("search");
                    }}
                    onChange={(e) => {
                      setText(e.target.value);
                      if (view !== "search") changeView("search");
                    }}
                  />
                  <kbd>/</kbd>
                </form>
                <IconButton
                  className="icon-button mobile-search"
                  label="搜索班级日志"
                  onClick={() => changeView("search")}
                >
                  <Search size={21} />
                </IconButton>
              </>
            )}
            {ctx?.editable && (
              <button
                className="button primary add-global"
                onClick={() => openDraft()}
              >
                <Plus size={19} />
                <span>新增事件</span>
                <kbd>N</kbd>
              </button>
            )}
            {!classroom && workspace?.role === "owner" && (
              <button
                className="button primary add-global"
                onClick={() => setClassForm(true)}
              >
                <Plus size={19} />
                <span>创建班级</span>
              </button>
            )}
            <button
              className="mobile-account avatar"
              title="切换工作空间"
              aria-label="切换工作空间"
              onClick={() => {
                setWorkspaceMenu(!workspaceMenu);
                setClassMenu(false);
              }}
            >
              {profile.name.slice(-2)}
            </button>
          </div>
        </header>
        <div className="content-scroll">
          {error && (
            <div className="page inline-error">
              <ErrorLine error={error} />
            </div>
          )}
          {needClass &&
            !classroom &&
            (workspaces.isLoading || classes.isLoading ? (
              <div className="page">
                <Loading />
              </div>
            ) : (
              <main className="page">
                <div className="page-intro">
                  <div className="date-overline">
                    <BookOpen size={16} />
                    {workspace?.name ?? "ClassJournal"}
                  </div>
                  <h1>
                    {view === "students"
                      ? "学生"
                      : view === "calendar"
                        ? "日历"
                        : view === "statistics"
                          ? "统计"
                          : "班级时间轴"}
                  </h1>
                </div>
                <Empty
                  title="还没有班级"
                  detail={
                    workspace?.role === "owner"
                      ? "创建班级后即可添加学生和记录事件。"
                      : "获得班级访问权限后，这里会显示班级日志。"
                  }
                  action={
                    workspace?.role === "owner" && (
                      <button
                        className="button primary"
                        onClick={() => setClassForm(true)}
                      >
                        <Plus size={17} />
                        创建班级
                      </button>
                    )
                  }
                />
              </main>
            ))}
          {ctx && view === "timeline" && (
            <Timeline
              key={ctx.classBase}
              ctx={ctx}
              onEntry={setEntry}
              onAdd={openDraft}
              onDue={(filter) => {
                changeView("workbench");
                setDueFilter(filter);
              }}
              onCalendar={(day) => {
                setDay(day);
                changeView("calendar");
              }}
            />
          )}
          {ctx &&
            view === "students" &&
            (student ? (
              <StudentProfile
                key={student.id + "-" + student.classId}
                ctx={ctx}
                student={student}
                classes={classes.data ?? []}
                onBack={() => setStudentTarget(null)}
                onEntry={setEntry}
                onAdd={() => openDraft(today, student.id)}
              />
            ) : (
              <StudentPage
                key={ctx.classBase}
                ctx={ctx}
                classes={classes.data ?? []}
                onStudent={(row) =>
                  setStudentTarget({ id: row.id, classId: row.classId })
                }
              />
            ))}
          {ctx && view === "calendar" && (
            <CalendarPage
              key={ctx.classBase}
              ctx={ctx}
              selected={currentDay}
              onDay={setDay}
              onEntry={setEntry}
              onAdd={openDraft}
            />
          )}
          {ctx && view === "statistics" && (
            <Suspense
              fallback={
                <div className="page">
                  <Loading />
                </div>
              }
            >
              <StatisticsPage
                key={ctx.classBase}
                ctx={ctx}
                classes={classes.data ?? []}
              />
            </Suspense>
          )}
          {workspace && view === "workbench" && (
            <Suspense fallback={<div className="page"><Loading /></div>}>
              <Workbench key={base} base={base} workspace={workspace} classes={classes.data ?? []}
                onEntry={setEntry} notify={notify} initialDue={dueFilter} />
            </Suspense>
          )}
          {base && view === "search" && (
            <SearchPage
              key={base}
              base={base}
              ctx={ctx}
              q={text}
              onQuery={setText}
              onEntry={setEntry}
              onStudent={(row) => {
                setClass(row.classId);
                changeView("students");
                setStudentTarget({ id: row.id, classId: row.classId });
              }}
            />
          )}
          {view === "settings" && (
            <SettingsPage
              profile={profile}
              workspace={workspace}
              classes={classes.data ?? []}
              tags={tags}
              groups={groups}
              notify={notify}
              onWorkspace={changeWorkspace}
              onClass={changeClass}
              logout={onLogout}
              onPlatform={
                profile.role === "admin"
                  ? () => changeView("platform")
                  : undefined
              }
            />
          )}
          {view === "platform" && profile.role === "admin" && (
            <Platform profile={profile} notify={notify} />
          )}
        </div>
      </div>
      <nav className="mobile-nav" aria-label="移动导航">
        {views.map(([key, label, Icon]) => (
          <button
            key={key}
            aria-current={view === key ? "page" : undefined}
            onClick={() => changeView(key)}
          >
            <Icon size={20} />
            <span>{label}</span>
          </button>
        ))}
      </nav>
      {workspaceMenu && (
        <button
          className="menu-dismiss"
          aria-label="关闭工作空间菜单"
          onClick={() => setWorkspaceMenu(false)}
        />
      )}
      {classMenu && (
        <button
          className="menu-dismiss"
          aria-label="关闭班级菜单"
          onClick={() => setClassMenu(false)}
        />
      )}
      {workspaceForm && (
        <WorkspaceForm
          onClose={() => setWorkspaceForm(false)}
          onSave={(id) => {
            changeWorkspace(id);
            notify("工作空间已创建");
          }}
        />
      )}
      {classForm && workspace && (
        <ClassroomForm
          base={base}
          sources={classes.data ?? []}
          onClose={() => setClassForm(false)}
          onSave={(id) => {
            changeClass(id);
            notify("班级已创建");
          }}
        />
      )}
      {entry && detail && (
        <EventDetail
          key={entry.id}
          ctx={detail}
          entry={entry}
          onClose={() => setEntry(null)}
          onEdit={related}
        />
      )}
      {draft && detail && (
        <EventEditor
          key={draft.id ?? "new"}
          ctx={detail}
          initial={draft}
          startInQuick={startInQuick}
          resume={resume}
          lastSaved={lastSaved[detail.classBase]}
          recent={recent}
          onClose={() => {
            if (resume) {
              setSuspended(({ [detail.classBase]: _closed, ...remaining }) => remaining);
            }
            setResume(undefined);
            setDraft(null);
          }}
          onSuspend={draft.id ? undefined : (value) => {
            setSuspended((current) => ({ ...current, [detail.classBase]: value }));
            setResume(undefined);
            setDraft(null);
            notify("草稿已保留，再次录入可继续编辑");
          }}
          onRecent={(item) => {
            setLastSaved((current) => ({ ...current, [detail.classBase]: item }));
            if (resume) {
              setSuspended(({ [detail.classBase]: _saved, ...remaining }) => remaining);
              setResume(undefined);
            }
            setRecent((old) => ({
              studentIds: [
                ...new Set([...item.studentIds, ...old.studentIds]),
              ].slice(0, 8),
              tagIds: [...new Set([...item.tagIds, ...old.tagIds])].slice(0, 8),
            }));
          }}
        />
      )}
      {logoutConfirm && (
        <Modal title="退出登录" onClose={() => setLogoutConfirm(false)}>
          <div className="modal-actions">
            <button className="button" onClick={() => setLogoutConfirm(false)}>
              取消
            </button>
            <button className="button primary" onClick={onLogout}>
              退出登录
            </button>
          </div>
        </Modal>
      )}
      {toast && <Toast text={toast} onClose={dismissToast} />}
    </div>
  );
}

function App() {
  const profile = useQuery({
    queryKey: ["profile"],
    queryFn: () => api<Profile>("/profile"),
  });
  const [error, setError] = useState("");
  const token = /^\/invite\/?$/.test(location.pathname)
    ? location.hash.match(/^#([a-f0-9]{64})$/)?.[1]
    : undefined;
  const theme = profile.data?.theme ?? "system";
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  useEffect(() => {
    if (profile.error instanceof ApiError && profile.error.status === 401) {
      query.removeQueries({
        predicate: (item) =>
          !["profile", "invite"].includes(String(item.queryKey[0])),
      });
    }
  }, [profile.error]);
  async function logout() {
    setError("");
    try {
      const result = await auth.signOut();
      if (result.error) {
        setError("暂时无法退出，请重试");
        return;
      }
      await query.cancelQueries();
      await profile.refetch();
    } catch {
      setError("暂时无法退出，请检查网络");
    }
  }
  if (profile.isPending)
    return (
      <div className="startup">
        <Brand />
        <Loading />
      </div>
    );
  if (profile.error instanceof ApiError && profile.error.status === 401)
    return <Access token={token} />;
  if (profile.error)
    return (
      <div className="startup">
        <Brand />
        <ErrorLine error={profile.error} />
        <button className="button" onClick={() => void profile.refetch()}>
          重试
        </button>
      </div>
    );
  return profile.data ? (
    <>
      <Shell
        key={profile.data.id}
        profile={profile.data}
        onLogout={() => void logout()}
      />
      {error && (
        <div className="toast" role="alert">
          {error}
          <button onClick={() => setError("")}>关闭</button>
        </div>
      )}
    </>
  ) : (
    <Access token={token} />
  );
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={query}>
    <App />
  </QueryClientProvider>,
);

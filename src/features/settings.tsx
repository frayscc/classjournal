import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Archive,
  BookOpen,
  Check,
  Clipboard,
  Download,
  Fingerprint,
  FolderPlus,
  KeyRound,
  Laptop,
  Link,
  Plus,
  Settings2,
  Shield,
  Tags,
  Trash2,
  Upload,
  UserRound,
  Users,
} from "lucide-react";
import { api, auth, refresh, type Profile } from "../api";
import { backupFileLimit, backupJsonLimit } from "../../shared/backup";
import {
  type Classroom,
  type Group,
  type Tag,
  type Workspace,
  roles,
} from "../../shared/model";
import {
  Chip,
  Empty,
  ErrorLine,
  IconButton,
  Loading,
  Modal,
  classIcons,
  submitValues,
  useFormAction,
} from "../components/ui";

const hues = ["#446b52", "#8f7047", "#547389", "#84617c", "#a36356"];
export function ClassroomForm({
  base,
  item,
  sources = [],
  onClose,
  onSave,
}: {
  base: string;
  item?: Classroom;
  sources?: Classroom[];
  onClose: () => void;
  onSave: (id: string) => void;
}) {
  const { error, busy, run } = useFormAction();
  const [color, setColor] = useState(item?.color ?? hues[0]);
  function update(e: FormEvent<HTMLFormElement>) {
    const values = submitValues(e);
    void run(async () => {
      const result = await api<{ id?: string }>(
        base + "/classes" + (item ? "/" + item.id : ""),
        item ? "PATCH" : "POST",
        {
          ...Object.fromEntries(values),
          sourceClassId: values.get("sourceClassId") || undefined,
          color,
          archived: !!values.get("archived"),
        },
      );
      await refresh();
      onSave(result.id ?? item!.id);
      onClose();
    });
  }
  return (
    <Modal title={item ? "班级设置" : "创建班级"} onClose={onClose}>
      <form className="form-stack" onSubmit={update}>
        <label>
          班级名称
          <input
            name="name"
            required
            maxLength={80}
            autoFocus
            defaultValue={item?.name}
            placeholder="例如 七年级 2 班"
          />
        </label>
        <div className="form-grid">
          <label>
            学年
            <input
              name="year"
              maxLength={20}
              defaultValue={item?.year}
              placeholder="例如 2026–2027"
            />
          </label>
          <label>
            年级
            <input
              name="grade"
              maxLength={20}
              defaultValue={item?.grade}
              placeholder="例如 七年级"
            />
          </label>
        </div>
        {!item && sources.length > 0 && (
          <label>
            沿用上一学期名单
            <select name="sourceClassId">
              <option value="">创建空班</option>
              {sources.map((row) => <option key={row.id} value={row.id}>{[row.year, row.grade, row.name].filter(Boolean).join(" · ")}</option>)}
            </select>
            <small>复制在读学生的学号和小组，可在新班级中重新调整。以前的日志仍在原班级。</small>
          </label>
        )}
        <label>
          班级图标
          <select name="icon" defaultValue={item?.icon ?? "book"}>
            <option value="book">书本</option>
            <option value="leaf">嫩芽</option>
            <option value="star">星星</option>
            <option value="sun">太阳</option>
          </select>
        </label>
        <div className="color-row" aria-label="班级颜色">
          {hues.map((hue) => (
            <button
              key={hue}
              aria-label={"使用颜色 " + hue}
              aria-pressed={hue === color}
              onClick={() => setColor(hue)}
              type="button"
              style={{ background: hue }}
            >
              {hue === color && <Check size={16} />}
            </button>
          ))}
          <input
            aria-label="自定义班级颜色"
            type="color"
            value={color}
            onChange={(e) => setColor(e.target.value)}
          />
        </div>
        {item && (
          <label className="check">
            <input
              type="checkbox"
              name="archived"
              defaultChecked={!!item.archived}
            />
            归档班级（只读）
          </label>
        )}
        <ErrorLine error={error} />
        <div className="modal-actions">
          <button className="button" type="button" onClick={onClose}>
            取消
          </button>
          <button className="button primary" disabled={busy}>
            {item ? "保存班级" : "创建班级"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
export function WorkspaceForm({
  item,
  onClose,
  onSave,
}: {
  item?: Workspace;
  onClose: () => void;
  onSave: (id: string) => void;
}) {
  const { error, busy, run } = useFormAction();
  return (
    <Modal title={item ? "工作空间设置" : "创建工作空间"} onClose={onClose}>
      <form
        className="form-stack"
        onSubmit={(e) => {
          const values = submitValues(e);
          void run(async () => {
            const result = await api<{ id?: string }>(
              "/workspaces" + (item ? "/" + item.id : ""),
              item ? "PATCH" : "POST",
              {
                name: values.get("name"),
                timezone: values.get("timezone"),
                retentionDays: Number(values.get("retentionDays")),
              },
            );
            await refresh();
            onSave(result.id ?? item!.id);
            onClose();
          });
        }}
      >
        <label>
          工作空间名称
          <input
            name="name"
            required
            maxLength={80}
            defaultValue={item?.name}
            autoFocus
          />
        </label>
        <label>
          时区
          <input
            name="timezone"
            required
            maxLength={80}
            defaultValue={item?.timezone ?? "Asia/Shanghai"}
          />
        </label>
        <label>
          事件保留天数（0 为长期保留）
          <input
            name="retentionDays"
            type="number"
            required
            min={0}
            max={36500}
            defaultValue={item?.retentionDays ?? 0}
          />
        </label>
        <ErrorLine error={error} />
        <div className="modal-actions">
          <button className="button primary" disabled={busy}>
            保存工作空间
          </button>
        </div>
      </form>
    </Modal>
  );
}
function deviceLabel(value: string | null) {
  if (!value) return "未知设备";
  const browser = value.includes("Edg/")
    ? "Edge"
    : value.includes("Firefox/")
      ? "Firefox"
      : /Chrome\/|Chromium\//.test(value)
        ? "Chrome"
        : value.includes("Safari/")
          ? "Safari"
          : "浏览器";
  const platform = /iPhone|iPad/.test(value)
    ? "iOS"
    : value.includes("Android")
      ? "Android"
      : value.includes("Windows")
        ? "Windows"
        : value.includes("Macintosh")
          ? "macOS"
          : value.includes("Linux")
            ? "Linux"
            : "";
  return [browser, platform].filter(Boolean).join(" · ");
}
function PreferenceSettings({
  profile,
  notify,
  logout,
}: {
  profile: Profile;
  notify: (text: string) => void;
  logout: () => void;
}) {
  const { error, busy, run, setError } = useFormAction();
  const [rename, setRename] = useState<{ id: string; name: string } | null>(
      null,
    ),
    [remove, setRemove] = useState<{
      kind: "passkeys" | "sessions";
      id: string;
    } | null>(null);
  const keys = useQuery({
    queryKey: ["passkeys"],
    queryFn: () =>
      api<{ id: string; name: string | null; createdAt: number }[]>(
        "/profile/passkeys",
      ),
  });
  const sessions = useQuery({
    queryKey: ["sessions"],
    queryFn: () =>
      api<{ id: string; device: string | null; createdAt: number }[]>(
        "/profile/sessions",
      ),
  });
  const when = (value: number) =>
    new Intl.DateTimeFormat("zh-CN", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(value);
  return (
    <div className="settings-content">
      <section className="setting-section">
        <h2>
          <UserRound size={19} />
          个人资料
        </h2>
        <form
          className="form-stack inline-form"
          onSubmit={(e) => {
            const values = submitValues(e);
            void run(async () => {
              await api("/profile", "PATCH", Object.fromEntries(values));
              await refresh();
              notify("个人资料已保存");
            });
          }}
        >
          <label>
            姓名
            <input
              name="name"
              required
              maxLength={80}
              defaultValue={profile.name}
            />
          </label>
          <label>
            邮箱
            <input value={profile.email} readOnly />
          </label>
          <label>
            外观
            <select name="theme" defaultValue={profile.theme}>
              <option value="system">跟随系统</option>
              <option value="light">浅色</option>
              <option value="dark">深色</option>
            </select>
          </label>
          <button className="button primary" disabled={busy}>
            保存
          </button>
        </form>
      </section>
      {!profile.emailVerified && (
        <section className="setting-section">
          <h2>核验邮箱</h2>
          <p className="muted">请联系平台管理员，将核验码发到 {profile.email}。</p>
          <form className="form-stack inline-form" onSubmit={(e) => {
            const values = submitValues(e);
            void run(async () => {
              await api("/profile/verify-email", "POST", { code: values.get("code") });
              await refresh();
              notify("邮箱已核验");
            });
          }}>
            <label>
              邮箱核验码
              <input name="code" required maxLength={32} autoComplete="one-time-code" />
            </label>
            <button className="button" disabled={busy}>核验邮箱</button>
          </form>
        </section>
      )}
      <section className="setting-section">
        <div className="section-head">
          <h2>
            <KeyRound size={19} />
            通行密钥
          </h2>
          <button
            className="button"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const result = await auth.passkey.addPasskey({
                  name: "通行密钥",
                });
                if (result.error) {
                  setError("未能添加通行密钥");
                  return;
                }
                await refresh();
                notify("通行密钥已添加");
              })
            }
          >
            <Plus size={16} />
            添加密钥
          </button>
        </div>
        {keys.isLoading && <Loading />}
        <ErrorLine error={keys.error} />
        {keys.data?.map((key) => (
          <div className="management-row" key={key.id}>
            <Fingerprint size={18} />
            <div>
              <strong>{key.name ?? "通行密钥"}</strong>
              <small>{when(key.createdAt)}</small>
            </div>
            <button
              className="button subtle"
              onClick={() => setRename({ id: key.id, name: key.name ?? "" })}
            >
              重命名
            </button>
            <IconButton
              label="删除通行密钥"
              disabled={keys.data.length <= 1 && !profile.hasPassword}
              onClick={() => setRemove({ kind: "passkeys", id: key.id })}
            >
              <Trash2 size={16} />
            </IconButton>
          </div>
        ))}
      </section>
      <section className="setting-section">
        <h2>
          <Laptop size={19} />
          登录会话
        </h2>
        {sessions.isLoading && <Loading />}
        <ErrorLine error={sessions.error} />
        {sessions.data?.map((session) => (
          <div className="management-row" key={session.id}>
            <Laptop size={18} />
            <div>
              <strong>
                {session.id === profile.sessionId ? "当前会话" : "其他会话"}
              </strong>
              <small>
                {when(session.createdAt)} · {deviceLabel(session.device)}
              </small>
            </div>
            <button
              className="button"
              onClick={() => setRemove({ kind: "sessions", id: session.id })}
            >
              撤销
            </button>
          </div>
        ))}
      </section>
      <ErrorLine error={error} />
      {rename && (
        <Modal title="重命名通行密钥" onClose={() => setRename(null)}>
          <form
            className="form-stack"
            onSubmit={(e) => {
              const values = submitValues(e);
              void run(async () => {
                const result = await auth.passkey.updatePasskey({
                  id: rename.id,
                  name: String(values.get("name")),
                });
                if (result.error) {
                  setError("未能重命名通行密钥");
                  return;
                }
                await refresh();
                setRename(null);
                notify("名称已更新");
              });
            }}
          >
            <label>
              密钥名称
              <input
                name="name"
                defaultValue={rename.name}
                required
                autoFocus
                maxLength={80}
              />
            </label>
            <ErrorLine error={error} />
            <button className="button primary" disabled={busy}>
              保存名称
            </button>
          </form>
        </Modal>
      )}
      {remove && (
        <Modal
          title={remove.kind === "passkeys" ? "删除通行密钥" : "撤销会话"}
          onClose={() => setRemove(null)}
        >
          <div className="form-stack">
            <p>
              确认
              {remove.kind === "passkeys"
                ? "永久删除这把通行密钥"
                : "撤销此设备的登录会话"}
              ？
            </p>
            <ErrorLine error={error} />
            <button
              className="button danger"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await api(
                    "/profile/" + remove.kind + "/" + remove.id,
                    "DELETE",
                  );
                  if (
                    remove.kind === "sessions" &&
                    remove.id === profile.sessionId
                  ) {
                    logout();
                    return;
                  }
                  setRemove(null);
                  await refresh();
                  notify("操作已完成");
                })
              }
            >
              确认
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
function TagSettings({
  base,
  tags,
  groups,
  notify,
}: {
  base: string;
  tags: Tag[];
  groups: Group[];
  notify: (value: string) => void;
}) {
  const { error, busy, run } = useFormAction();
  const [tag, setTag] = useState<Tag | true | null>(null),
    [group, setGroup] = useState<Group | true | null>(null),
    [merge, setMerge] = useState(false),
    [confirm, setConfirm] = useState(false),
    [deleting, setDeleting] = useState(false);
  const current = tag === true ? undefined : tag;
  const currentGroup = group === true ? undefined : group;
  async function done(text: string) {
    await refresh();
    setTag(null);
    setDeleting(false);
    setGroup(null);
    setMerge(false);
    setConfirm(false);
    notify(text);
  }
  return (
    <div className="settings-content">
      <div className="section-head">
        <h2>标签</h2>
        <div className="toolbar-actions">
          <button className="button" onClick={() => setGroup(true)}>
            新建分组
          </button>
          <button
            className="button"
            onClick={() => setMerge(true)}
            disabled={tags.length < 2}
          >
            合并标签
          </button>
          <button className="button primary" onClick={() => setTag(true)}>
            <Plus size={16} />
            添加标签
          </button>
        </div>
      </div>
      {tags.some((tag) => tag.pinned && !tag.disabled) && (
        <section className="setting-section">
          <div className="section-head">
            <h3>常用标签</h3>
          </div>
          <div className="surface-chips">
            {tags
              .filter((tag) => tag.pinned && !tag.disabled)
              .map((tag) => (
                <button
                  key={tag.id}
                  className="surface-chip"
                  aria-label={"编辑常用标签 " + tag.name}
                  onClick={() => setTag(tag)}
                >
                  <Chip tag={tag} />
                </button>
              ))}
          </div>
        </section>
      )}
      {[...groups, { id: null, name: "未分组", position: 0 }].map((g) => (
        <section className="setting-section" key={g.id ?? "none"}>
          <div className="section-head">
            <h3>{g.name}</h3>
            {g.id && (
              <button
                className="button subtle"
                onClick={() => setGroup(g as Group)}
              >
                编辑分组
              </button>
            )}
          </div>
          <div className="surface-chips">
            {tags
              .filter((t) => t.groupId === g.id)
              .map((t) => (
                <button
                  className="surface-chip"
                  key={t.id}
                  aria-label={"编辑标签 " + t.name}
                  onClick={() => setTag(t)}
                >
                  <Chip tag={t} />
                  {t.disabled ? (
                    <small>停用</small>
                  ) : t.pinned ? (
                    <small>常用</small>
                  ) : null}
                </button>
              ))}
          </div>
        </section>
      ))}
      {tag && (
        <Modal
          title={deleting ? "删除标签" : current ? "编辑标签" : "添加标签"}
          onClose={() => {
            setDeleting(false);
            setTag(null);
          }}
        >
          {deleting && current ? (
            <div className="form-stack">
              <p>
                删除「{current.name}」会移除它在此工作空间内的所有事件关联。
              </p>
              <ErrorLine error={error} />
              <div className="modal-actions">
                <button
                  className="button"
                  type="button"
                  disabled={busy}
                  onClick={() => setDeleting(false)}
                >
                  返回编辑
                </button>
                <button
                  className="button danger"
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await api(base + "/tags/" + current.id, "DELETE");
                      await done("标签已删除");
                    })
                  }
                >
                  确认删除标签
                </button>
              </div>
            </div>
          ) : (
            <form
              className="form-stack"
              onSubmit={(e) => {
                const values = submitValues(e);
                void run(async () => {
                  await api(base + "/tags/" + (current?.id ?? "new"), "PUT", {
                    name: values.get("name"),
                    color: values.get("color"),
                    groupId: values.get("groupId") || null,
                    position: Number(values.get("position")),
                    pinned: !!values.get("pinned"),
                    disabled: !!values.get("disabled"),
                    praise: !!values.get("praise"),
                  });
                  await done("标签已保存");
                });
              }}
            >
              <label>
                名称
                <input
                  name="name"
                  required
                  maxLength={80}
                  defaultValue={current?.name}
                  autoFocus
                />
              </label>
              <div className="form-grid">
                <label>
                  标签组
                  <select name="groupId" defaultValue={current?.groupId ?? ""}>
                    <option value="">未分组</option>
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  排序
                  <input
                    name="position"
                    type="number"
                    min={0}
                    max={9999}
                    defaultValue={current?.position ?? 0}
                  />
                </label>
              </div>
              <label>
                颜色
                <input
                  name="color"
                  type="color"
                  defaultValue={current?.color ?? hues[0]}
                />
              </label>
              <div className="toolbar-actions">
                <label className="check">
                  <input
                    type="checkbox"
                    name="pinned"
                    defaultChecked={!!current?.pinned}
                  />
                  设为常用标签
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    name="disabled"
                    defaultChecked={!!current?.disabled}
                  />
                  停用
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    name="praise"
                    defaultChecked={!!current?.praise}
                  />
                  计入表扬
                </label>
              </div>
              <ErrorLine error={error} />
              <div className="modal-actions">
                {current && (
                  <button
                    type="button"
                    className="button danger"
                    disabled={busy}
                    onClick={() => setDeleting(true)}
                  >
                    删除标签
                  </button>
                )}
                <button className="button primary" disabled={busy}>
                  保存标签
                </button>
              </div>
            </form>
          )}
        </Modal>
      )}
      {group && (
        <Modal
          title={currentGroup ? "编辑分组" : "新建分组"}
          onClose={() => setGroup(null)}
        >
          <form
            className="form-stack"
            onSubmit={(e) => {
              const values = submitValues(e);
              void run(async () => {
                await api(
                  base + "/groups/" + (currentGroup?.id ?? "new"),
                  "PUT",
                  {
                    name: values.get("name"),
                    position: Number(values.get("position")),
                  },
                );
                await done("分组已保存");
              });
            }}
          >
            <label>
              分组名称
              <input
                name="name"
                defaultValue={currentGroup?.name}
                autoFocus
                maxLength={80}
                required
              />
            </label>
            <label>
              排序
              <input
                name="position"
                type="number"
                min={0}
                max={9999}
                defaultValue={currentGroup?.position ?? 0}
              />
            </label>
            <ErrorLine error={error} />
            <button className="button primary" disabled={busy}>
              保存分组
            </button>
          </form>
        </Modal>
      )}
      {merge && (
        <Modal
          title="合并标签"
          onClose={() => {
            setMerge(false);
            setConfirm(false);
          }}
        >
          <form
            className="form-stack"
            onSubmit={(e) => {
              const values = submitValues(e);
              if (!confirm) {
                setConfirm(true);
                return;
              }
              void run(async () => {
                await api(
                  base + "/tags/merge",
                  "POST",
                  Object.fromEntries(values),
                );
                await done("标签已合并");
              });
            }}
          >
            <label>
              要移除的标签
              <select name="source" required onChange={() => setConfirm(false)}>
                <option value="">请选择</option>
                {tags.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              保留的标签
              <select name="target" required onChange={() => setConfirm(false)}>
                <option value="">请选择</option>
                {tags.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            {confirm && <p>源标签将从所有事件移除，并由保留标签替代。</p>}
            <ErrorLine error={error} />
            <button className="button primary" disabled={busy}>
              {confirm ? "确认合并" : "检查并合并"}
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}
type Member = {
  userId: string;
  name: string;
  email: string;
  role: keyof typeof roles;
  permissions: string;
};
function Members({
  base,
  classes,
  notify,
}: {
  base: string;
  classes: Classroom[];
  notify: (value: string) => void;
}) {
  const result = useQuery({
    queryKey: ["members", base],
    queryFn: () => api<Member[]>(base + "/members"),
  });
  const [editing, setEditing] = useState<Member | true | null>(null),
    [removing, setRemoving] = useState<Member | null>(null);
  const { error, busy, run } = useFormAction();
  const member = editing === true ? null : editing;
  const permissions: { classId: string; role: string }[] = member
    ? JSON.parse(member.permissions)
    : [];
  return (
    <div className="settings-content">
      <div className="section-head">
        <h2>成员与班级权限</h2>
        <button className="button primary" onClick={() => setEditing(true)}>
          <Plus size={17} />
          添加成员
        </button>
      </div>
      {result.isLoading && <Loading />}
      <ErrorLine error={result.error} />
      {result.data?.map((row) => (
        <div key={row.userId} className="management-row">
          <span className="avatar">{row.name.slice(-2)}</span>
          <div>
            <strong>{row.name}</strong>
            <small>
              {row.email} · {roles[row.role]}
            </small>
          </div>
          {row.role !== "owner" && (
            <>
              <button className="button" onClick={() => setEditing(row)}>
                权限
              </button>
              <IconButton label="移除成员" onClick={() => setRemoving(row)}>
                <Trash2 size={16} />
              </IconButton>
            </>
          )}
        </div>
      ))}
      {editing && (
        <Modal
          title={member ? "修改成员权限" : "添加工作空间成员"}
          onClose={() => setEditing(null)}
        >
          <form
            className="form-stack"
            onSubmit={(e) => {
              const values = submitValues(e);
              void run(async () => {
                await api(base + "/members", "PUT", {
                  email: values.get("email"),
                  role: values.get("role"),
                  permissions: classes.flatMap((row) => {
                    const role = values.get(row.id);
                    return role ? [{ classId: row.id, role }] : [];
                  }),
                });
                setEditing(null);
                await refresh();
                notify("成员权限已保存");
              });
            }}
          >
            <label>
              已注册教师邮箱
              <input
                name="email"
                type="email"
                defaultValue={member?.email}
                readOnly={!!member}
                required
              />
            </label>
            <label>
              工作空间角色
              <select name="role" defaultValue={member?.role ?? "editor"}>
                <option value="editor">编辑者</option>
                <option value="viewer">查看者</option>
              </select>
            </label>
            {classes.map((row) => (
              <label key={row.id}>
                {row.name}
                <select
                  name={row.id}
                  defaultValue={
                    permissions.find((p) => p.classId === row.id)?.role ?? ""
                  }
                >
                  <option value="">无权限</option>
                  <option value="editor">可编辑</option>
                  <option value="viewer">只读</option>
                </select>
              </label>
            ))}
            <ErrorLine error={error} />
            <button className="button primary" disabled={busy}>
              保存成员权限
            </button>
          </form>
        </Modal>
      )}
      {removing && (
        <Modal title="移除成员" onClose={() => setRemoving(null)}>
          <div className="form-stack">
            <p>确认移除 {removing.name} 的访问权限？</p>
            <ErrorLine error={error} />
            <button
              className="button danger"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await api(base + "/members/" + removing.userId, "DELETE");
                  setRemoving(null);
                  await refresh();
                  notify("成员已移除");
                })
              }
            >
              确认移除
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
function Backups({
  base,
  workspace,
  notify,
  onWorkspace,
}: {
  base: string;
  workspace: Workspace;
  notify: (text: string) => void;
  onWorkspace: (id: string) => void;
}) {
  const { error, busy, run, setError } = useFormAction();
  const [backup, setBackup] = useState<unknown>(null),
    [preview, setPreview] = useState<{
      name: string;
      counts: Record<string, number>;
      conflict: boolean;
    } | null>(null),
    [confirm, setConfirm] = useState(false);
  return (
    <div className="settings-content">
      <section className="setting-section">
        <h2>工作空间备份</h2>
        <p className="muted">
          备份包含班级日志和学生资料。请存放在受保护的位置。
        </p>
        <button
          className="button"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const result = await api(base + "/backup");
              const { download } = await import("./sheets");
              download(
                workspace.name + "-班级日志备份.json",
                new Blob([JSON.stringify(result)], {
                  type: "application/json",
                }),
              );
              notify("备份已导出");
            })
          }
        >
          <Download size={17} />
          下载 JSON 备份
        </button>
      </section>
      <section className="setting-section">
        <h2>恢复至新工作空间</h2>
        <label className="file-label">
          <Upload size={16} />
          选择 JSON 备份
          <input
            type="file"
            accept=".json,application/json"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              setPreview(null);
              setBackup(null);
              setConfirm(false);
              void run(async () => {
                if (file.size > backupFileLimit) {
                  setError("备份文件超过 20 MB");
                  return;
                }
                let parsed: unknown;
                try {
                  parsed = JSON.parse(await file.text());
                } catch {
                  setError("备份文件格式无效");
                  return;
                }
                if (new Blob([JSON.stringify(parsed)]).size > backupJsonLimit) {
                  setError("备份超过 8 MB 恢复容量");
                  return;
                }
                const result = await api<NonNullable<typeof preview>>(
                  "/restore",
                  "POST",
                  { mode: "preview", backup: parsed },
                );
                setBackup(parsed);
                setPreview(result);
              });
            }}
          />
        </label>
        {preview && (
          <div className="form-stack restore-preview">
            <h3>{preview.name}</h3>
            <p>
              {preview.counts.classes} 个班级 · {preview.counts.students} 名学生
              · {preview.counts.events} 条事件 ·{" "}
              {preview.counts.event_followups} 条跟进
            </p>
            {preview.conflict && (
              <p>已有同名工作空间，恢复副本将添加“恢复”后缀。</p>
            )}
            <label className="check">
              <input
                type="checkbox"
                checked={confirm}
                onChange={(e) => setConfirm(e.target.checked)}
              />
              确认创建恢复副本
            </label>
            <button
              className="button primary"
              disabled={!confirm || busy}
              onClick={() =>
                void run(async () => {
                  const result = await api<{ id: string }>("/restore", "POST", {
                    mode: "restore",
                    backup,
                  });
                  await refresh();
                  notify("工作空间已恢复");
                  onWorkspace(result.id);
                })
              }
            >
              恢复备份
            </button>
          </div>
        )}
        <ErrorLine error={error} />
      </section>
    </div>
  );
}
type AdminData = {
  passwordEnabled: boolean;
  users: {
    id: string;
    name: string;
    email: string;
    emailVerified: number;
    role: "admin" | "teacher";
    status: "active" | "pending" | "disabled";
  }[];
  invites: {
    id: string;
    email: string | null;
    role: string;
    expiresAt: number;
    usedAt: number | null;
    revokedAt: number | null;
  }[];
  audits: {
    action: string;
    actorId: string | null;
    targetId: string | null;
    createdAt: number;
  }[];
  counts: { activeUsers: number; workspaces: number; classes: number };
};
const auditLabels: Record<string, string> = {
  "account.create": "开通账号",
  "account.password_reset_issued": "签发密码重置码",
  "account.email_verification": "签发邮箱核验码",
  "account.disabled": "停用账号",
  "account.active": "恢复账号",
  "invitation.create": "新建邀请",
  "invitation.revoke": "撤销邀请",
  "member.update": "修改成员权限",
  "event.delete": "删除事件",
  "event.bulk.delete": "批量删除事件",
  "event.bulk.tag": "批量添加标签",
  "tag.merge": "合并标签",
  "tag.delete": "删除标签",
  "workspace.restore": "恢复工作空间",
};
export function Platform({
  profile,
  notify,
}: {
  profile: Profile;
  notify: (value: string) => void;
}) {
  const data = useQuery({
    queryKey: ["platform"],
    queryFn: () => api<AdminData>("/platform"),
  });
  const [create, setCreate] = useState(false),
    [emailProof, setEmailProof] = useState<{ code: string; email: string; expiresAt: number; reset?: boolean } | null>(null),
    [generated, setGenerated] = useState<{
      url: string;
      code: string | null;
    } | null>(null),
    [target, setTarget] = useState<{
      id: string;
      kind: "invitation" | "user";
      status?: string;
    } | null>(null);
  const { error, busy, run, setError } = useFormAction();
  const when = (value: number) =>
    new Intl.DateTimeFormat("zh-CN", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(value);
  async function stepUp() {
    await run(async () => {
      const result = await auth.signIn.passkey();
      if (result.error) {
        setError("通行密钥验证未完成");
        return;
      }
      await refresh();
      notify("已完成验证");
    });
  }
  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>平台管理</h1>
          <p>账号、邀请和审计</p>
        </div>
        {profile.fresh ? (
          <button className="button primary" onClick={() => setCreate(true)}>
            <Link size={17} />
            创建邀请
          </button>
        ) : (
          <button
            className="button primary"
            disabled={busy}
            onClick={() => void stepUp()}
          >
            <Fingerprint size={17} />
            验证通行密钥
          </button>
        )}
      </div>
      <ErrorLine error={error ?? data.error} />
      {data.isLoading && <Loading />}
      {data.data && (
        <>
          <div className="metric-strip">
            <div>
              <strong>{data.data.counts.activeUsers}</strong>
              <span>活跃账号</span>
            </div>
            <div>
              <strong>{data.data.counts.workspaces}</strong>
              <span>工作空间</span>
            </div>
            <div>
              <strong>{data.data.counts.classes}</strong>
              <span>班级</span>
            </div>
          </div>
          <section className="setting-section">
            <h2>账号</h2>
            {data.data.users.map((user) => (
              <div className="management-row" key={user.id}>
                <span className="avatar">{user.name.slice(-2)}</span>
                <div>
                  <strong>{user.name}</strong>
                  <small>
                    {user.email} · {user.emailVerified ? "邮箱已核验" : "邮箱未核验"} ·{" "}
                    {user.role === "admin" ? "平台管理员" : "教师"} ·{" "}
                    {
                      { active: "启用", pending: "待开通", disabled: "停用" }[
                        user.status
                      ]
                    }
                  </small>
                </div>
                {user.status === "active" && !user.emailVerified && (
                  <button className="button" disabled={!profile.fresh || busy} onClick={() => void run(async () => {
                    setEmailProof(await api<typeof emailProof>("/platform/users/" + user.id + "/email-verification", "POST"));
                  })}>
                    生成核验码
                  </button>
                )}
                {data.data?.passwordEnabled && user.role === "teacher" && user.status === "active" && !!user.emailVerified && (
                  <button className="button" disabled={!profile.fresh || busy} onClick={() => void run(async () => {
                    const grant = await api<{ code: string; email: string; expiresAt: number }>("/platform/users/" + user.id + "/password-reset", "POST");
                    setEmailProof({ ...grant, reset: true });
                  })}>生成重置码</button>
                )}
                {user.status !== "pending" && user.id !== profile.id && (
                  <button
                    className="button"
                    disabled={!profile.fresh}
                    onClick={() =>
                      setTarget({
                        kind: "user",
                        id: user.id,
                        status:
                          user.status === "active" ? "disabled" : "active",
                      })
                    }
                  >
                    {user.status === "active" ? "停用" : "恢复"}
                  </button>
                )}
              </div>
            ))}
          </section>
          <section className="setting-section">
            <h2>邀请</h2>
            {data.data.invites.map((invite) => (
              <div className="management-row" key={invite.id}>
                <Link size={17} />
                <div>
                  <strong>{invite.email ?? "未绑定邮箱"}</strong>
                  <small>
                    {invite.usedAt
                      ? "已使用"
                      : invite.revokedAt
                        ? "已撤销"
                        : invite.expiresAt < Date.now()
                          ? "已过期"
                          : "有效"}{" "}
                    · {when(invite.expiresAt)} 到期
                  </small>
                </div>
                {!invite.usedAt &&
                  !invite.revokedAt &&
                  invite.expiresAt > Date.now() && (
                    <button
                      className="button"
                      disabled={!profile.fresh}
                      onClick={() =>
                        setTarget({ kind: "invitation", id: invite.id })
                      }
                    >
                      撤销
                    </button>
                  )}
              </div>
            ))}
          </section>
          <section className="setting-section">
            <h2>审计日志</h2>
            {data.data.audits.map((item, i) => (
              <div className="management-row" key={i}>
                <Shield size={16} />
                <div>
                  <strong>{auditLabels[item.action] ?? item.action}</strong>
                  <small>
                    {when(item.createdAt)}
                    {item.actorId &&
                      " · " +
                        (data.data?.users.find(
                          (user) => user.id === item.actorId,
                        )?.name ?? item.actorId)}
                  </small>
                </div>
              </div>
            ))}
          </section>
        </>
      )}
      {emailProof && (
        <Modal title={emailProof.reset ? "密码重置码" : "邮箱核验码"} onClose={() => setEmailProof(null)}>
          <div className="form-stack">
            <p>请将此码发到 {emailProof.email}。{when(emailProof.expiresAt)} 到期。</p>
            <label>{emailProof.reset ? "密码重置码" : "邮箱核验码"}<input readOnly value={emailProof.code} /></label>
            <button className="button" onClick={() => void run(async () => {
              await navigator.clipboard.writeText(emailProof.code);
              notify("核验码已复制");
            })}>复制</button>
            <ErrorLine error={error} />
          </div>
        </Modal>
      )}
      {create && (
        <Modal
          title="创建一次性邀请"
          onClose={() => {
            setCreate(false);
            setGenerated(null);
          }}
        >
          {generated ? (
            <div className="form-stack">
              <label>
                邀请链接
                <div className="input-with-button">
                  <input readOnly value={generated.url} />
                  <IconButton
                    label="复制邀请链接"
                    onClick={() =>
                      void navigator.clipboard
                        .writeText(generated.url)
                        .then(() => notify("链接已复制"))
                        .catch(() => setError("请手动复制链接"))
                    }
                  >
                    <Clipboard size={16} />
                  </IconButton>
                </div>
              </label>
              {generated.code && (
                <label>
                  通过独立邮件发送邮箱核验码
                  <input readOnly value={generated.code} />
                </label>
              )}
              <ErrorLine error={error} />
              <button
                className="button primary"
                onClick={() => {
                  setCreate(false);
                  setGenerated(null);
                }}
              >
                完成
              </button>
            </div>
          ) : (
            <form
              className="form-stack"
              onSubmit={(e) => {
                const values = submitValues(e);
                void run(async () => {
                  setGenerated(
                    await api("/platform/invitations", "POST", {
                      email: values.get("email") || null,
                      role: values.get("role"),
                      hours: Number(values.get("hours")),
                    }),
                  );
                  await refresh();
                });
              }}
            >
              <label>
                目标邮箱（可选）
                <input type="email" name="email" placeholder="教师邮箱" />
              </label>
              <label>
                注册角色
                <select name="role">
                  <option value="teacher">教师</option>
                  <option value="admin">平台管理员</option>
                </select>
              </label>
              <label>
                有效小时数
                <input
                  name="hours"
                  type="number"
                  min={1}
                  max={720}
                  defaultValue={48}
                  required
                />
              </label>
              <ErrorLine error={error} />
              <button className="button primary" disabled={busy}>
                生成链接
              </button>
            </form>
          )}
        </Modal>
      )}
      {target && (
        <Modal
          title={
            target.kind === "invitation"
              ? "撤销邀请"
              : target.status === "disabled"
                ? "停用账号"
                : "恢复账号"
          }
          onClose={() => setTarget(null)}
        >
          <div className="form-stack">
            <p>确认执行此操作？</p>
            <ErrorLine error={error} />
            <button
              className="button danger"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  if (target.kind === "invitation")
                    await api("/platform/invitations/" + target.id, "DELETE");
                  else
                    await api("/platform/users/" + target.id, "PATCH", {
                      status: target.status,
                    });
                  setTarget(null);
                  await refresh();
                  notify("已更新");
                })
              }
            >
              确认
            </button>
          </div>
        </Modal>
      )}
    </main>
  );
}
export function SettingsPage({
  profile,
  workspace,
  classes,
  tags,
  groups,
  notify,
  onWorkspace,
  onClass,
  logout,
  onPlatform,
}: {
  profile: Profile;
  workspace?: Workspace;
  classes: Classroom[];
  tags: Tag[];
  groups: Group[];
  notify: (text: string) => void;
  onWorkspace: (id: string) => void;
  onClass: (id: string) => void;
  logout: () => void;
  onPlatform?: () => void;
}) {
  const [tab, setTab] = useState("personal"),
    [classEdit, setClassEdit] = useState<Classroom | true | null>(null),
    [workspaceEdit, setWorkspaceEdit] = useState<Workspace | true | null>(null);
  const base = workspace ? "/workspaces/" + workspace.id : "";
  const ownerTabs = [
    ["classes", "班级", BookOpen],
    ["tags", "标签", Tags],
    ["members", "成员", Users],
    ["backup", "备份", Download],
  ] as const;
  const tabs = [
    ["personal", "个人", UserRound],
    ["workspace", "工作空间", Settings2],
    ...(workspace?.role === "owner" ? ownerTabs : []),
  ] as const;
  const active = tabs.some((item) => item[0] === tab) ? tab : "personal";
  return (
    <main className="page settings-page">
      <div className="page-head">
        <div>
          <h1>设置</h1>
          <p>{workspace?.name ?? "ClassJournal"}</p>
        </div>
        {onPlatform && (
          <button className="mobile-admin button" onClick={onPlatform}>
            <Shield size={17} />
            平台管理
          </button>
        )}
      </div>
      <div className="settings-tabs">
        {tabs.map(([key, label, Icon]) => (
          <button
            key={key}
            className={key === active ? "active" : ""}
            onClick={() => setTab(key)}
          >
            <Icon size={17} />
            {label}
          </button>
        ))}
      </div>
      {active === "personal" && (
        <PreferenceSettings profile={profile} notify={notify} logout={logout} />
      )}
      {active === "workspace" && (
        <div className="settings-content">
          <div className="section-head">
            <h2>{workspace?.name ?? "工作空间"}</h2>
            <button className="button" onClick={() => setWorkspaceEdit(true)}>
              <FolderPlus size={17} />
              新建工作空间
            </button>
          </div>
          {workspace && (
            <>
              <p className="muted">
                {workspace.timezone} · {roles[workspace.role]} ·{" "}
                {workspace.retentionDays
                  ? "保留 " + workspace.retentionDays + " 天"
                  : "长期保留"}
              </p>
              {workspace.role === "owner" && (
                <button
                  className="button"
                  onClick={() => setWorkspaceEdit(workspace)}
                >
                  编辑工作空间
                </button>
              )}
            </>
          )}
        </div>
      )}
      {active === "classes" && (
        <div className="settings-content">
          <div className="section-head">
            <h2>班级管理</h2>
            <button
              className="button primary"
              onClick={() => setClassEdit(true)}
            >
              <Plus size={17} />
              创建班级
            </button>
          </div>
          {classes.length ? (
            classes.map((row) => {
              const Icon = classIcons[row.icon];
              return (
                <div key={row.id} className="management-row">
                  <Icon size={19} color={row.color} />
                  <div>
                    <strong>{row.name}</strong>
                    <small>
                      {[row.year, row.grade, row.archived ? "已归档" : "在用"]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </div>
                  <button className="button" onClick={() => setClassEdit(row)}>
                    {row.archived ? <Archive size={16} /> : null}管理
                  </button>
                </div>
              );
            })
          ) : (
            <Empty title="还没有班级" />
          )}
        </div>
      )}
      {active === "tags" && (
        <TagSettings base={base} tags={tags} groups={groups} notify={notify} />
      )}
      {active === "members" && (
        <Members base={base} classes={classes} notify={notify} />
      )}
      {active === "backup" && workspace && (
        <Backups
          base={base}
          workspace={workspace}
          notify={notify}
          onWorkspace={onWorkspace}
        />
      )}
      {classEdit && (
        <ClassroomForm
          base={base}
          item={classEdit === true ? undefined : classEdit}
          sources={classes}
          onClose={() => setClassEdit(null)}
          onSave={(id) => {
            if (classEdit === true) onClass(id);
            notify("班级已保存");
          }}
        />
      )}
      {workspaceEdit && (
        <WorkspaceForm
          item={workspaceEdit === true ? undefined : workspaceEdit}
          onClose={() => setWorkspaceEdit(null)}
          onSave={(id) => {
            onWorkspace(id);
            notify("工作空间已保存");
          }}
        />
      )}
    </main>
  );
}

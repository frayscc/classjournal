import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  Fingerprint,
  LockKeyhole,
  BookOpen,
  Sprout,
} from "lucide-react";
import { api, auth, refresh } from "../api";
import {
  Brand,
  ErrorLine,
  Loading,
  submitValues,
  useFormAction,
} from "../components/ui";

function randomPassword() {
  return Array.from(crypto.getRandomValues(new Uint8Array(18)),
    (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function Access({ token }: { token?: string }) {
  const { error, busy, run, setError } = useFormAction();
  const [waiting, setWaiting] = useState(false);
  const [reset, setReset] = useState(false);
  const [password, setPassword] = useState(randomPassword);
  const [custom, setCustom] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [success, setSuccess] = useState(false);
  async function passwordLogin(email: string, value: string) {
    const result = await auth.signIn.email({ email, password: value });
    if (result.error) {
      setError(result.error.status === 429 ? "操作太频繁，请稍后再试" : "邮箱或密码有误，或密码登录暂不可用");
      return false;
    }
    await refresh();
    return true;
  }
  const invite = useQuery({
    queryKey: ["invite", token],
    queryFn: () =>
      api<{ bound: boolean; recovery: boolean; password: boolean }>("/invitations/check", "POST", {
        token,
      }),
    enabled: !!token,
  });
  async function login() {
    const result = await auth.signIn.passkey();
    if (result.error) {
      setError(
        result.error.message === "Passkey authentication was cancelled"
          ? "已取消验证"
          : "未能验证通行密钥，请使用已绑定的设备重试",
      );
      return;
    }
    await refresh();
  }
  return (
    <main className="access">
      <div className="access-art" aria-hidden="true">
        <div className="art-grid" />
        <div className="art-brand">
          <Brand />
        </div>
        <div className="book-scene">
          <div className="paper-under" />
          <div className="paper-page">
            <span className="paper-date">班 级 手 记</span>
            <div className="paper-seal">
              <Sprout size={24} />
            </div>
            <div className="paper-lines" />
            <span className="paper-index">CLASS JOURNAL</span>
          </div>
          <div className="book-cover">
            <BookOpen size={46} strokeWidth={1.2} />
            <span>班级日志</span>
            <small>CLASSJOURNAL</small>
            <i />
          </div>
        </div>
      </div>
      <section className="access-panel">
        <div className="access-inner">
          <div className="access-mobile-brand">
            <Brand />
          </div>
          <span className="access-symbol">
            {token ? <BookOpen size={23} /> : <Fingerprint size={25} />}
          </span>
          <h1>
            {token
              ? invite.data?.recovery
                ? "恢复账号"
                : "接受邀请"
              : reset ? "重设教师密码" : "登录班级日志"}
          </h1>
          {!token && <p>记录班级日常，整理学生成长档案。</p>}
          {token && invite.isLoading && <Loading />}
          {token && invite.isError && <ErrorLine error={invite.error} />}
          {token && invite.data && !success && (
            <form
              className="form-stack access-form"
              onSubmit={(event) => {
                const viaPassword = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "password";
                const values = submitValues(event);
                void run(async () => {
                  const data = await api<{ proof: string }>(
                    "/invitations/start",
                    "POST",
                    {
                      token,
                      name: values.get("name") || "恢复账号",
                      email: values.get("email"),
                      code: values.get("code") || "",
                    },
                  );
                  if (viaPassword && invite.data?.password) {
                    await api("/invitations/password", "POST", { proof: data.proof, password });
                    history.replaceState(null, "", "/");
                    setSuccess(true);
                    await passwordLogin(String(values.get("email")), password);
                    return;
                  }
                  setWaiting(true);
                  try {
                    const result = await auth.passkey.addPasskey({
                      name: "主要通行密钥",
                      context: data.proof,
                      createSession: true,
                    });
                    if (result.error) {
                      setError("未完成通行密钥绑定，请重试。");
                      return;
                    }
                    history.replaceState(null, "", "/");
                    await refresh();
                  } finally {
                    setWaiting(false);
                  }
                });
              }}
            >
              {!invite.data.recovery && (
                <label>
                  姓名
                  <input
                    name="name"
                    required
                    maxLength={80}
                    autoComplete="name"
                  />
                </label>
              )}
              <label>
                邮箱
                <input
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                />
              </label>
              {invite.data.bound && (
                <label>
                  邮箱核验码
                  <input
                    name="code"
                    required
                    maxLength={64}
                    autoComplete="one-time-code"
                  />
                </label>
              )}
              {invite.data.password && (
                <>
                  <label>
                    {custom ? "自定义密码" : "系统生成的强密码"}
                    <input
                      name="password" type={custom && !showPassword ? "password" : "text"}
                      value={password} onChange={(e) => setPassword(e.target.value)}
                      readOnly={!custom} autoComplete="new-password"
                      required minLength={15} maxLength={128}
                    />
                  </label>
                  <div className="toolbar-actions">
                    <button className="button subtle" type="button" onClick={() => {
                      setPassword(custom ? randomPassword() : "");
                      setCustom(!custom);
                    }}>{custom ? "生成新密码" : "使用自定义密码"}</button>
                    {custom && <button className="button subtle" type="button" onClick={() => setShowPassword(!showPassword)}>
                      {showPassword ? "隐藏密码" : "显示密码"}
                    </button>}
                    {!custom && <button className="button subtle" type="button" onClick={() => void run(async () => {
                      await navigator.clipboard.writeText(password);
                      setError(null);
                      setShowPassword(true);
                    })}>{showPassword ? "已复制密码" : "复制密码"}</button>}
                  </div>
                  <button className="button primary full" value="password" disabled={busy}>
                    注册并使用密码登录
                  </button>
                </>
              )}
              <button className={invite.data.password ? "button full" : "button primary full"} formNoValidate={!!invite.data.password} disabled={busy}>
                {waiting ? "等待设备验证…" : busy ? "验证中…" : "绑定通行密钥"}
                <ArrowRight size={17} />
              </button>
            </form>
          )}
          {success && (token ? <p>账号已创建。<a href="/">返回登录</a></p> : <p role="status">密码已更新，请重新登录。</p>)}
          {!token && (
            <>
              <form className="form-stack access-form" onSubmit={(event) => {
                const values = submitValues(event);
                const email = String(values.get("email"));
                const password = String(values.get("password"));
                void run(async () => {
                  if (reset) {
                    await api("/invitations/password-reset", "POST", { email, password, code: values.get("code") });
                    setReset(false);
                    setSuccess(true);
                  } else await passwordLogin(email, password);
                });
              }} key={String(reset)}>
                {reset && <p className="muted">请联系平台管理员，将一次性重置码发到你的已核验邮箱。</p>}
                <label>邮箱<input type="email" name="email" autoComplete="username" required /></label>
                {reset && <label>密码重置码<input name="code" required maxLength={32} autoComplete="one-time-code" /></label>}
                <label>{reset ? "新密码" : "密码"}<input type="password" name="password" autoComplete={reset ? "new-password" : "current-password"} required minLength={reset ? 15 : undefined} maxLength={128} /></label>
                <button className="button primary full" disabled={busy}>{reset ? "保存新密码" : "使用密码登录"}</button>
              </form>
              <button className="button full access-action" disabled={busy} onClick={() => void run(login)}>
                <Fingerprint size={19} />
                {busy ? "验证中…" : "使用通行密钥登录"}
              </button>
              <button className="button subtle" onClick={() => {
                setReset(!reset);
                setError(null);
                setSuccess(false);
              }}>{reset ? "返回登录" : "忘记密码"}</button>
            </>
          )}
          <ErrorLine error={error} />
          <div className="access-foot">
            {token ? (
              <a href="/">返回登录</a>
            ) : (
              <>
                <LockKeyhole size={14} />
                新账号需通过邀请链接注册
              </>
            )}
          </div>
        </div>
      </section>
    </main>
  );
}

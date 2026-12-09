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

export function Access({ token }: { token?: string }) {
  const { error, busy, run, setError } = useFormAction();
  const [waiting, setWaiting] = useState(false);
  const invite = useQuery({
    queryKey: ["invite", token],
    queryFn: () =>
      api<{ bound: boolean; recovery: boolean }>("/invitations/check", "POST", {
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
              : "登录班级日志"}
          </h1>
          {!token && <p>记录班级日常，整理学生成长档案。</p>}
          {token && invite.isLoading && <Loading />}
          {token && invite.isError && <ErrorLine error={invite.error} />}
          {token && invite.data && (
            <form
              className="form-stack access-form"
              onSubmit={(event) => {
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
              <button className="button primary full" disabled={busy}>
                {waiting ? "等待设备验证…" : busy ? "验证中…" : "绑定通行密钥"}
                <ArrowRight size={17} />
              </button>
            </form>
          )}
          {!token && (
            <button
              className="button primary full access-action"
              disabled={busy}
              onClick={() => void run(login)}
            >
              <Fingerprint size={19} />
              {busy ? "等待设备验证…" : "使用通行密钥登录"}
              <ArrowRight size={16} />
            </button>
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

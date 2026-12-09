import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { localDate } from "../shared/model";

const origin = "http://localhost:5181";
const headers = { Origin: origin };
async function authenticator(page: Page) {
  const client = await page.context().newCDPSession(page);
  await client.send("WebAuthn.enable");
  const { authenticatorId } = await client.send(
    "WebAuthn.addVirtualAuthenticator",
    {
      options: {
        protocol: "ctap2",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    },
  );
  return { client, authenticatorId };
}
async function enroll(
  page: Page,
  url: string,
  name: string,
  email: string,
  code?: string,
) {
  await page.goto(url);
  await expect(page.getByLabel("姓名", { exact: true })).toBeVisible({
    timeout: 8_000,
  });
  await page.getByLabel("姓名", { exact: true }).fill(name);
  await page.getByLabel("邮箱", { exact: true }).fill(email);
  if (code) await page.getByLabel("邮箱核验码").fill(code);
  await page.getByRole("button", { name: "绑定通行密钥" }).click();
  await expect(page.getByRole("heading", { name: "班级时间轴" })).toBeVisible({
    timeout: 15_000,
  });
}
test("虚拟通行密钥、邀请、租户隔离和班级日志闭环", async ({
  page,
  browser,
  request,
}, testInfo) => {
  const logs: string[] = [];
  page.on("pageerror", (error) => logs.push(error.message));
  const bootstrap = readFileSync(
    join(process.env.CLASSJOURNAL_TEST_STATE!, "invite-url"),
    "utf8",
  );
  const unauth = await request.get("/api/workspaces");
  expect(unauth.status()).toBe(401);
  expect(unauth.headers()["cache-control"]).toContain("no-store");
  const release = await request.get("/api/release/migrations");
  expect((await release.json()).migrations).toContain("0003_student_gender.sql");
  expect(
    (
      await request.post("/api/auth/sign-up/email", {
        headers,
        data: { email: "blocked@example.test" },
      })
    ).status(),
  ).toBe(404);
  expect(
    (
      await request.post("/api/auth/sign-up/email", {
        data: { email: "blocked@example.test" },
      })
    ).status(),
  ).toBe(403);
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "登录班级日志" }),
  ).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("login-desktop.png") });
  const virtual = await authenticator(page);
  await enroll(page, bootstrap, "林老师", "admin@example.test");
  const invitationToken = (url: string) => new URL(url).hash.slice(1);
  const checkInvite = (url: string) =>
    request.post("/api/invitations/check", {
      headers,
      data: { token: invitationToken(url) },
    });
  expect((await checkInvite(bootstrap)).status()).toBe(404);
  const admin = page.request;
  const summary = await admin.get("/api/profile");
  expect(summary.ok()).toBeTruthy();
  const profile = await summary.json();
  expect(profile.role).toBe("admin");
  expect(profile.fresh).toBe(false);
  const create = { email: "teacher@example.test", role: "teacher", hours: 1 };
  expect(
    (
      await admin.post("/api/platform/invitations", { headers, data: create })
    ).status(),
  ).toBe(403);
  await page
    .getByRole("button", { name: "平台管理", exact: true })
    .filter({ visible: true })
    .click();
  await page.getByRole("button", { name: "验证通行密钥" }).click();
  await expect(page.getByRole("button", { name: "创建邀请" })).toBeVisible({
    timeout: 10_000,
  });
  const issued = await admin.post("/api/platform/invitations", {
    headers,
    data: create,
  });
  expect(issued.status(), await issued.text()).toBe(200);
  const { url, code } = await issued.json();
  expect(
    (
      await request.post("/api/invitations/start", {
        headers,
        data: {
          token: invitationToken(url),
          name: "王老师",
          email: create.email,
          code: "bad",
        },
      })
    ).status(),
  ).toBe(403);
  const raceInvite = await admin.post("/api/platform/invitations", {
    headers,
    data: { email: null, role: "teacher", hours: 1 },
  });
  const raceUrl = (await raceInvite.json()).url;
  const racers = await Promise.all([
    browser.newContext({ baseURL: origin }),
    browser.newContext({ baseURL: origin }),
  ]);
  const contenders = await Promise.all(
    racers.map(async (context) => {
      const candidate = await context.newPage();
      await authenticator(candidate);
      await candidate.goto(raceUrl);
      await candidate.getByLabel("姓名", { exact: true }).fill("并发验证");
      await candidate
        .getByLabel("邮箱", { exact: true })
        .fill("concurrent@example.test");
      return candidate;
    }),
  );
  await Promise.all(
    contenders.map(async (candidate) => {
      await candidate.getByRole("button", { name: "绑定通行密钥" }).click();
      await expect(
        candidate
          .getByRole("heading", { name: "班级时间轴" })
          .or(candidate.getByRole("alert")),
      ).toBeVisible();
    }),
  );
  const wins = await Promise.all(
    contenders.map((candidate) => candidate.request.get("/api/profile")),
  );
  expect(wins.filter((result) => result.ok())).toHaveLength(1);
  const unverified = contenders[wins.findIndex((result) => result.ok())].request;
  const revokeIssue = await admin.post("/api/platform/invitations", {
    headers,
    data: { email: null, role: "teacher", hours: 1 },
  });
  const revokeUrl = (await revokeIssue.json()).url;
  const platform = await (await admin.get("/api/platform")).json();
  const unused = platform.invites.find(
    (invite: {
      id: string;
      email: string | null;
      role: string;
      usedAt: number | null;
    }) => invite.email === null && invite.role === "teacher" && !invite.usedAt,
  );
  expect(
    (
      await admin.delete("/api/platform/invitations/" + unused.id, { headers })
    ).ok(),
  ).toBeTruthy();
  expect((await checkInvite(revokeUrl)).status()).toBe(404);

  const passwordEmail = "password-teacher@example.test";
  const passwordInvite = await (
    await admin.post("/api/platform/invitations", { headers, data: { ...create, email: passwordEmail } })
  ).json();
  const passwordContext = await browser.newContext({ baseURL: origin });
  const passwordPage = await passwordContext.newPage();
  await passwordPage.goto(passwordInvite.url);
  await passwordPage.getByLabel("姓名", { exact: true }).fill("密码教师");
  await passwordPage.getByLabel("邮箱", { exact: true }).fill(passwordEmail);
  await passwordPage.getByLabel("邮箱核验码").fill(passwordInvite.code);
  const password = await passwordPage.getByLabel("系统生成的强密码").inputValue();
  expect(password).toMatch(/^[a-f0-9]{36}$/);
  await passwordPage.getByRole("button", { name: "注册并使用密码登录" }).click();
  const passwordApi = passwordPage.request;
  await expect(passwordPage.getByRole("heading", { name: "班级时间轴" })).toBeVisible();
  const passwordTeacher = await (await passwordApi.get("/api/profile")).json();
  expect(passwordTeacher).toMatchObject({ role: "teacher", emailVerified: true, hasPassword: true, fresh: false });
  expect((await passwordApi.get("/api/platform")).status()).toBe(403);
  const recoveryPath = "/api/platform/users/" + passwordTeacher.id + "/password-reset";
  const newPassword = "虚构测试密码-Password-After-Reset-983!";
  const resetGrant = await (await admin.post(recoveryPath, { headers })).json();
  const resetPassword = () => request.post("/api/invitations/password-reset", {
    headers, data: { email: passwordEmail, code: resetGrant.code, password: newPassword },
  });
  expect((await resetPassword()).status()).toBe(200);
  expect((await resetPassword()).status()).toBe(400);
  expect((await passwordApi.get("/api/profile")).status()).toBe(401);
  const signInPassword = (email: string, password: string) =>
    passwordApi.post("/api/auth/sign-in/email", { headers, data: { email, password } });
  expect((await signInPassword("admin@example.test", password)).status()).toBe(401);
  expect((await signInPassword(passwordEmail, password)).status()).toBe(401);
  expect((await signInPassword(passwordEmail, newPassword)).status()).toBe(200);
  await passwordContext.close();

  const teacherContext = await browser.newContext({ baseURL: origin });
  const teacherPage = await teacherContext.newPage();
  await authenticator(teacherPage);
  await enroll(teacherPage, url, "王老师", create.email, code);
  expect((await checkInvite(url)).status()).toBe(404);
  const teacher = teacherPage.request;
  expect(
    (
      await teacher.post("/api/platform/invitations", {
        headers,
        data: { email: null, role: "admin", hours: 1 },
      })
    ).status(),
  ).toBe(403);
  const ws = (await (await admin.get("/api/workspaces")).json())[0];
  const base = "/api/workspaces/" + ws.id;
  expect((await teacher.get(base + "/classes")).status()).toBe(404);
  const teacherWorkspace = (
    await (await teacher.get("/api/workspaces")).json()
  )[0];
  const classPayload = {
    name: "七年级 2 班",
    year: "2026–2027",
    grade: "七年级",
    color: "#446b52",
    icon: "book",
    archived: false,
  };
  const external = await teacher.post(
    "/api/workspaces/" + teacherWorkspace.id + "/classes",
    { headers, data: { ...classPayload, name: "其他班级" } },
  );
  expect(external.status(), await external.text()).toBe(201);
  const foreignClass = (await external.json()).id;
  const externalBase =
    "/api/workspaces/" + teacherWorkspace.id + "/classes/" + foreignClass;
  expect(
    (
      await teacher.post(externalBase + "/students", {
        headers,
        data: { rows: [{ name: "赵小川", number: "03" }] },
      })
    ).ok(),
  ).toBeTruthy();
  const foreign = (
    await (await teacher.get(externalBase + "/students")).json()
  )[0];
  const foreignTags = (
    await (
      await teacher.get("/api/workspaces/" + teacherWorkspace.id + "/tags")
    ).json()
  ).tags;

  await page
    .getByRole("button", { name: "时间轴", exact: true })
    .filter({ visible: true })
    .click();
  await page
    .getByRole("button", { name: "创建班级", exact: true })
    .first()
    .click();
  await page.getByLabel("班级名称").fill(classPayload.name);
  await page.getByLabel("学年").fill(classPayload.year);
  await page.getByLabel("年级").fill(classPayload.grade);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "创建班级" })
    .click();
  await expect(
    page.getByRole("heading", { name: "这一页等你写下第一笔" }),
  ).toBeVisible();
  const classes = await (await admin.get(base + "/classes")).json();
  const classId = classes.find(
    (row: { name: string }) => row.name === classPayload.name,
  ).id;
  const classBase = base + "/classes/" + classId;
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("名单");
  sheet.addRows([
    ["七年级 2 班学生名单"],
    ["学生姓名", "学生编号", "小组", "学生性别"],
    ["唐小田", "10", "第一组", ""],
    ["苏小舟", "2", "第一组", ""],
    ["陈小禾", "01", "第一组", "女生"],
  ]);
  await page
    .getByRole("navigation", { name: "主导航" })
    .getByRole("button", { name: "学生", exact: true })
    .click();
  await page
    .getByRole("button", { name: "导入名单", exact: true })
    .first()
    .click();
  const templateDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "下载 CSV 模板" }).click();
  expect((await templateDownload).suggestedFilename()).toBe("学生名单模板.csv");
  const firstPicker = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "选择名单文件" }).click();
  await (
    await firstPicker
  ).setFiles({
    name: "重复名单.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("姓名,学号\r\n小甲,01\r\n小乙,01\r\n"),
  });
  await expect(page.getByText("已选择：重复名单.csv")).toBeVisible();
  await expect(page.getByText("第 2 条记录：学号重复")).toBeVisible();
  await page.getByRole("button", { name: "预览名单" }).click();
  await expect(
    page.getByRole("button", { name: "确认导入 2 人" }),
  ).toBeDisabled();
  const secondPicker = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "更换名单文件" }).click();
  await (
    await secondPicker
  ).setFiles({
    name: "虚构名单.xlsx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
  });
  await page.getByRole("button", { name: "预览名单" }).click();
  await expect(page.getByRole("cell", { name: "陈小禾" })).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "女", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "确认导入 3 人" }).click();
  await expect(page.getByRole("button", { name: /陈小禾/ })).toBeVisible();
  await expect(page.locator(".student-list .student-info strong")).toHaveText([
    "陈小禾",
    "苏小舟",
    "唐小田",
  ]);
  await page.getByRole("button", { name: "批量设置性别" }).click();
  const bulkGender = page.getByRole("dialog");
  await expect(bulkGender.getByLabel("陈小禾（01）的性别")).toHaveValue(
    "female",
  );
  await bulkGender.getByLabel("统一设置为").selectOption("male");
  await bulkGender.getByRole("button", { name: "应用到当前 3 人" }).click();
  await bulkGender.getByLabel("陈小禾（01）的性别").selectOption("female");
  await bulkGender.getByRole("button", { name: "保存 2 项修改" }).click();
  await expect(
    page.getByRole("button", { name: /2 苏小舟|苏小舟 2.*男/ }),
  ).toBeVisible();
  const csvDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "CSV", exact: true }).click();
  expect((await csvDownload).suggestedFilename()).toMatch(/学生名单\.csv$/);
  await page
    .getByRole("navigation", { name: "主导航" })
    .getByRole("button", { name: "时间轴" })
    .click();
  const duplicate = await admin.post(classBase + "/students", {
    headers,
    data: {
      rows: [
        { name: "重复一", number: "01" },
        { name: "回滚乙", number: "09" },
      ],
    },
  });
  expect(duplicate.status()).toBe(409);
  const roster = await (await admin.get(classBase + "/students")).json();
  expect(
    roster.map((row: { number: string; gender: string }) => [
      row.number,
      row.gender,
    ]),
  ).toEqual([
    ["01", "female"],
    ["2", "male"],
    ["10", "male"],
  ]);
  const forbiddenGenderUpdate = await admin.patch(
    classBase + "/students/gender",
    {
      headers,
      data: {
        changes: [
          { id: roster[0].id, gender: "male" },
          { id: foreign.id, gender: "female" },
        ],
      },
    },
  );
  expect(forbiddenGenderUpdate.status()).toBe(409);
  const unchanged = await (
    await admin.get(classBase + "/students/" + roster[0].id)
  ).json();
  expect(unchanged.gender).toBe("female");
  expect(roster[0].pinyin).toBe("chenxiaohe");
  const tags = (await (await admin.get(base + "/tags")).json()).tags;
  const today = localDate(ws.timezone);
  const data = {
    date: today,
    time: "08:10",
    title: "晨读记录",
    body: "主动协助同桌准备晨读。",
    status: "todo",
    studentIds: [roster[0].id, roster[1].id],
    tagIds: [tags[0].id, tags[1].id],
  };
  expect(
    (
      await admin.post(classBase + "/events", {
        headers,
        data: { ...data, studentIds: [foreign.id] },
      })
    ).status(),
  ).toBe(409);
  expect(
    (
      await admin.post(classBase + "/events", {
        headers,
        data: { ...data, tagIds: [foreignTags[0].id] },
      })
    ).status(),
  ).toBe(409);
  expect(
    (await admin.get(base + "/classes/" + foreignClass + "/students")).status(),
  ).toBe(404);
  await page.getByRole("button", { name: "新增事件" }).first().click();
  const editor = page.getByRole("dialog");
  const toggleRoster = editor.getByRole("button", { name: "展开名单" });
  await expect(toggleRoster).toHaveAttribute("aria-expanded", "false");
  await expect(editor.locator(".student-picker")).toHaveCount(0);
  await toggleRoster.click();
  await expect(editor.locator(".student-picker button")).toHaveText([
    "01 陈小禾",
    "2 苏小舟",
    "10 唐小田",
  ]);
  await editor.getByRole("button", { name: "陈小禾" }).click();
  await editor.getByRole("button", { name: "苏小舟" }).click();
  await editor.getByRole("textbox", { name: "查找标签" }).fill(tags[0].name);
  await editor.getByRole("button", { name: tags[0].name, exact: true }).click();
  await editor.getByRole("textbox", { name: "查找标签" }).fill(tags[1].name);
  await editor.getByRole("button", { name: tags[1].name, exact: true }).click();
  await editor.getByRole("button", { name: "更多字段" }).click();
  await editor.getByLabel("标题", { exact: true }).fill(data.title);
  await editor.getByLabel("发生时间").fill(data.time);
  await editor.getByLabel("补充描述").fill(data.body);
  await editor.getByLabel("处理状态").selectOption(data.status);
  await editor.getByRole("button", { name: "保存事件" }).click();
  await expect(page.getByRole("button", { name: /晨读记录/ })).toBeVisible();
  const posted = (
    await (await admin.get(classBase + "/events?tag=" + tags[1].id)).json()
  ).entries;
  expect(posted).toHaveLength(1);
  expect(posted[0].studentIds).toHaveLength(2);
  const eventId = posted[0].id;
  const unverifiedAccount = await (await unverified.get("/api/profile")).json();
  const shareUnverified = () => admin.put(base + "/members", {
    headers,
    data: {
      email: unverifiedAccount.email, role: "viewer",
      permissions: [{ classId, role: "viewer" }],
    },
  });
  expect((await shareUnverified()).status()).toBe(409);
  const verificationPath = "/api/platform/users/" + unverifiedAccount.id + "/email-verification";
  const initialProof = await (await admin.post(verificationPath, { headers })).json();
  const verification = await admin.post(verificationPath, { headers });
  expect(verification.ok(), await verification.text()).toBeTruthy();
  const { code: emailCode } = await verification.json();
  const verify = (code: string) => unverified.post("/api/profile/verify-email", { headers, data: { code } });
  expect((await verify(initialProof.code)).status()).toBe(400);
  expect((await verify(emailCode)).status()).toBe(200);
  expect((await verify(emailCode)).status()).toBe(400);
  expect((await shareUnverified()).status()).toBe(200);
  expect((await unverified.get(classBase + "/events/" + eventId)).status()).toBe(200);
  await Promise.all(racers.map((context) => context.close()));
  const stats = (await (await admin.get(classBase + "/events/stats")).json())
    .summary;
  expect(stats).toMatchObject({ total: 1, students: 2, links: 2, pending: 1 });
  expect((await teacher.get(classBase + "/events/" + eventId)).status()).toBe(
    404,
  );

  const deadlinePath = classBase + "/events/" + eventId + "/deadline";
  const deadline = await admin.patch(deadlinePath, { headers, data: { dueDate: today } });
  expect(deadline.ok(), await deadline.text()).toBeTruthy();
  expect((await (await admin.get(base + "/events?due=today")).json()).entries.map((row: { id: string }) => row.id))
    .toEqual([eventId]);

  await page.getByRole("button", { name: /晨读记录/ }).click();
  const drawer = page.getByRole("dialog");
  await drawer.getByRole("button", { name: "添加跟进" }).click();
  await drawer.getByLabel("跟进内容").fill("已经向两位同学反馈。");
  await drawer.getByLabel("更新状态").selectOption("done");
  await drawer.getByRole("button", { name: "保存跟进" }).click();
  await expect(drawer.getByText("已经向两位同学反馈。")).toBeVisible();
  await page.keyboard.press("Escape");
  const byFollowup = (
    await (
      await admin.get(base + "/events?q=" + encodeURIComponent("两位同学"))
    ).json()
  ).entries;
  expect(byFollowup[0].id).toBe(eventId);
  const stale = await admin.put(classBase + "/events/" + eventId, {
    headers,
    data: { date: data.date, title: "过时的修改", expectedAt: posted[0].updatedAt },
  });
  expect(stale.status(), await stale.text()).toBe(409);
  const afterStale = await (await admin.get(classBase + "/events/" + eventId)).json();
  expect(afterStale.entry).toMatchObject({ title: data.title, status: "done", studentIds: posted[0].studentIds });

  const share = await admin.put(base + "/members", {
    headers,
    data: {
      email: create.email,
      role: "viewer",
      permissions: [{ classId, role: "viewer" }],
    },
  });
  expect(share.status(), await share.text()).toBe(200);
  expect(
    (await teacher.get(classBase + "/events/" + eventId)).ok(),
  ).toBeTruthy();
  expect(
    (
      await teacher.delete(classBase + "/events/" + eventId, { headers })
    ).status(),
  ).toBe(403);
  const trashPath = classBase + "/events/trash";
  expect((await teacher.get(trashPath)).status()).toBe(403);
  expect((await teacher.patch(deadlinePath, { headers, data: { dueDate: today } })).status()).toBe(403);
  const editorPermissions = await admin.put(base + "/members", {
    headers, data: { email: create.email, role: "editor", permissions: [{ classId, role: "editor" }] },
  });
  expect(editorPermissions.ok()).toBeTruthy();
  expect((await teacher.patch(deadlinePath, { headers, data: { dueDate: today } })).status()).toBe(200);
  expect((await teacher.delete(classBase + "/events/" + eventId, { headers })).status()).toBe(200);
  expect((await admin.get(classBase + "/events/" + eventId)).status()).toBe(404);
  const deletedBackup = await (await admin.get(base + "/backup")).json();
  expect(deletedBackup.events).toHaveLength(0);
  expect(deletedBackup.event_followups).toHaveLength(0);
  expect((await (await admin.get(trashPath)).json()).map((row: { id: string }) => row.id)).toEqual([eventId]);
  expect((await admin.post(classBase + "/events/" + eventId + "/restore", { headers })).status()).toBe(200);
  const restoredEvent = await (await admin.get(classBase + "/events/" + eventId)).json();
  expect(restoredEvent.entry).toMatchObject({ dueDate: today, studentIds: posted[0].studentIds });
  expect(restoredEvent.followups).toHaveLength(1);
  const backup = await (await admin.get(base + "/backup")).json();
  const preview = await (
    await admin.post("/api/restore", {
      headers,
      data: { mode: "preview", backup },
    })
  ).json();
  expect(preview.counts.events).toBe(1);
  const restored = await admin.post("/api/restore", {
    headers,
    data: { mode: "restore", backup },
  });
  expect(restored.status(), await restored.text()).toBe(201);
  const restoredId = (await restored.json()).id;
  const restoredBackup = await (
    await admin.get("/api/workspaces/" + restoredId + "/backup")
  ).json();
  expect(restoredBackup.event_students).toHaveLength(2);
  expect(restoredBackup.events[0].dueDate).toBe(today);
  expect(
    restoredBackup.students.find(
      (row: { name: string }) => row.name === "陈小禾",
    ).gender,
  ).toBe("female");
  const legacy = structuredClone(backup);
  for (const row of legacy.students) delete row.gender;
  const legacyPreview = await admin.post("/api/restore", {
    headers,
    data: { mode: "preview", backup: legacy },
  });
  expect(legacyPreview.status()).toBe(200);
  const semester = {
    ...backup,
    events: [
      ...backup.events,
      ...Array.from({ length: 499 }, (_, index) => ({
        ...backup.events[0],
        id: randomUUID(),
        title: "虚构学期日志 " + (index + 1),
        body: "课堂练习记录。".repeat(450),
      })),
    ],
  };
  expect(Buffer.byteLength(JSON.stringify(semester))).toBeGreaterThan(4_000_000);
  const semesterWorkspace = await admin.post("/api/restore", {
    headers, data: { mode: "restore", backup: semester },
  });
  expect(semesterWorkspace.status(), await semesterWorkspace.text()).toBe(201);
  const semesterId = (await semesterWorkspace.json()).id;
  const exportResult = await admin.get("/api/workspaces/" + semesterId + "/backup");
  expect(exportResult.ok(), await exportResult.text().then((body) => body.slice(0, 300))).toBeTruthy();
  const semesterBackup = await exportResult.json();
  const semesterPreview = await admin.post("/api/restore", {
    headers, data: { mode: "preview", backup: semesterBackup },
  });
  expect((await semesterPreview.json()).counts.events).toBe(500);
  const semesterRestored = await admin.post("/api/restore", {
    headers, data: { mode: "restore", backup: semesterBackup },
  });
  expect(semesterRestored.status(), await semesterRestored.text()).toBe(201);
  const semesterCopyId = (await semesterRestored.json()).id;
  const semesterCopy = await (await admin.get("/api/workspaces/" + semesterCopyId + "/backup")).json();
  expect(semesterCopy.events.find((row: { title: string }) => row.title === "虚构学期日志 499").body)
    .toBe(semester.events.at(-1)?.body);
  expect(semesterCopy.event_students).toHaveLength(2);
  expect(restoredBackup.event_followups[0].body).toContain("反馈");
  expect(restoredBackup.events[0].id).not.toBe(eventId);

  await admin.patch(base + "/classes/" + classId, {
    headers,
    data: { ...classPayload, archived: true },
  });
  expect(
    (await admin.post(classBase + "/events", { headers, data })).status(),
  ).toBe(403);
  await admin.patch(base + "/classes/" + classId, {
    headers,
    data: classPayload,
  });
  expect((await admin.get(classBase + "/events/" + eventId)).ok()).toBeTruthy();
  expect(
    (
      await admin.delete(
        "/api/profile/passkeys/" +
          (await (await admin.get("/api/profile/passkeys")).json())[0].id,
        { headers },
      )
    ).status(),
  ).toBe(409);

  const nav = page.getByRole("navigation", { name: "主导航" });
  await nav.getByRole("button", { name: "设置" }).click();
  await page.getByRole("button", { name: "标签", exact: true }).click();
  await page.getByRole("button", { name: "添加标签" }).click();
  await page.getByLabel("名称", { exact: true }).fill("作业复查");
  await page.getByLabel("设为常用标签").check();
  await page.getByRole("button", { name: "保存标签" }).click();
  await expect(
    page.getByRole("button", { name: "编辑常用标签 作业复查" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "编辑标签 作业复查", exact: true })
    .click();
  await page.getByLabel("名称", { exact: true }).fill("复查完成");
  await page.getByRole("button", { name: "保存标签" }).click();
  await expect(
    page.getByRole("button", { name: "编辑常用标签 复查完成" }),
  ).toBeVisible();
  const newTag = (await (await admin.get(base + "/tags")).json()).tags.find(
    (tag: { name: string }) => tag.name === "复查完成",
  );
  const attached = await admin.post(classBase + "/events/bulk", {
    headers,
    data: { ids: [eventId], action: "tag", tag: newTag.id },
  });
  expect(attached.ok(), await attached.text()).toBeTruthy();
  const unauthTagDelete = await teacher.delete(base + "/tags/" + newTag.id, {
    headers,
  });
  expect(unauthTagDelete.status()).toBe(403);
  await page
    .getByRole("button", { name: "编辑标签 复查完成", exact: true })
    .click();
  await page.getByRole("button", { name: "删除标签", exact: true }).click();
  await page.getByRole("button", { name: "确认删除标签" }).click();
  await expect(
    page.getByRole("button", { name: "编辑标签 复查完成", exact: true }),
  ).toHaveCount(0);
  const retained = await admin.get(classBase + "/events/" + eventId);
  expect(retained.status()).toBe(200);
  expect((await retained.json()).entry.tagIds).not.toContain(newTag.id);
  await nav.getByRole("button", { name: "时间轴" }).click();

  await page.keyboard.press("Shift+KeyN");
  const quick = page.getByRole("dialog");
  const textInput = quick.getByRole("textbox", { name: "文本内容" });
  await expect(textInput).toBeFocused();
  await textInput.pressSequentially("@cxh");
  await expect(quick.getByRole("option", { name: /陈小禾/ })).toBeVisible();
  await textInput.press("Tab");
  await textInput.pressSequentially("@sxz");
  await expect(quick.getByRole("option", { name: /苏小舟/ })).toBeVisible();
  await textInput.press("Enter");
  await textInput.pressSequentially("/now ");
  await textInput.pressSequentially("/ti");
  await expect(quick.getByRole("option", { name: /\/time/ })).toBeVisible();
  await textInput.press("Enter");
  await textInput.pressSequentially("08:35 /todo ");
  await textInput.fill((await textInput.inputValue()) + "#体育课");
  await quick.getByRole("option", { name: /体育课请假/ }).click();
  await textInput.fill(
    (await textInput.inputValue()) + "已联系家长，已约定复查时间。",
  );
  await quick.getByRole("button", { name: "表单录入" }).click();
  await expect(quick.getByLabel("发生时间")).toHaveValue("08:35");
  await expect(quick.getByLabel("补充描述")).toHaveValue(
    "已联系家长，已约定复查时间。",
  );
  await quick.getByRole("button", { name: /文本快录/ }).click();
  await expect(textInput).toBeFocused();
  const draftText = await textInput.inputValue();
  await quick.getByRole("button", { name: "取消", exact: true }).click();
  await page.getByRole("button", { name: "保留草稿", exact: true }).click();
  await expect(quick).toHaveCount(0);
  await page.keyboard.press("Shift+KeyN");
  await expect(textInput).toHaveValue(draftText);
  await textInput.press("Control+Enter");
  await expect(quick).toHaveCount(0);
  const quickSaved = (
    await (
      await admin.get(
        classBase + "/events?q=" + encodeURIComponent("已联系家长"),
      )
    ).json()
  ).entries[0];
  expect(quickSaved).toMatchObject({
    date: today,
    time: "08:35",
    status: "todo",
    body: "已联系家长，已约定复查时间。",
  });
  expect(quickSaved.studentIds).toEqual([roster[0].id, roster[1].id]);
  expect(quickSaved.tags.map((tag: { name: string }) => tag.name)).toEqual([
    "体育课请假",
  ]);
  await page.getByRole("button", { name: "批量", exact: true }).click();
  await page.getByRole("checkbox", { name: /选择 体育课请假/ }).check();
  await page.getByRole("button", { name: "删除", exact: true }).click();
  await expect(page.getByRole("heading", { name: "将 1 条事件移到回收站？" })).toBeVisible();
  await page.getByRole("button", { name: "返回检查" }).click();
  await page.getByRole("checkbox", { name: /选择 体育课请假/ }).uncheck();
  await expect(page.getByRole("button", { name: "删除", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "完成", exact: true }).click();

  await page.getByRole("navigation", { name: "主导航" })
    .getByRole("button", { name: "学生", exact: true }).click();
  await page.getByRole("button", { name: "导入名单", exact: true }).first().click();
  const rosterPicker = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "选择名单文件" }).click();
  await (await rosterPicker).setFiles({
    name: "更新小组.csv", mimeType: "text/csv",
    buffer: Buffer.from("姓名,学号,小组\r\n陈小禾,01,蓝组\r\n不同姓名,2,蓝组\r\n虚构新学生,100,绿组\r\n"),
  });
  await page.getByRole("checkbox", { name: "增量导入" }).check();
  await page.getByRole("button", { name: "预览名单" }).click();
  await expect(page.getByText("新增 1 人 · 更新小组 1 人 · 跳过 1 人")).toBeVisible();
  await page.getByRole("button", { name: "确认导入 2 人" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const updatedRoster = await (await admin.get(classBase + "/students")).json();
  expect(updatedRoster.find((row: { number: string }) => row.number === "01"))
    .toMatchObject({ id: roster[0].id, name: "陈小禾", groupName: "蓝组", gender: "female" });
  expect(updatedRoster.find((row: { number: string }) => row.number === "2"))
    .toMatchObject({ id: roster[1].id, name: "苏小舟" });
  expect(updatedRoster.find((row: { number: string }) => row.number === "100"))
    .toMatchObject({ name: "虚构新学生", groupName: "绿组" });
  await page.getByRole("navigation", { name: "主导航" })
    .getByRole("button", { name: "时间轴", exact: true }).click();

  const rollover = await admin.post(base + "/classes", {
    headers, data: { ...classPayload, name: "虚构新学期", sourceClassId: classId },
  });
  expect(rollover.status(), await rollover.text()).toBe(201);
  const nextClass = base + "/classes/" + (await rollover.json()).id;
  const nextRoster = await (await admin.get(nextClass + "/students")).json();
  expect(nextRoster.find((row: { id: string }) => row.id === roster[0].id).groupName).toBe("蓝组");
  expect((await (await admin.get(nextClass + "/events")).json()).entries).toHaveLength(0);
  expect((await teacher.get(nextClass + "/events")).status()).toBe(404);

  await page.keyboard.press("Shift+KeyN");
  await page.getByText("常用模板与上一条记录", { exact: true }).click();
  await page.getByRole("button", { name: "沿用上一条" }).click();
  await expect(page.getByRole("textbox", { name: "文本内容" })).toHaveValue(/@陈小禾/);
  await page.getByRole("dialog").getByRole("button", { name: "迟到", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "文本内容" })).toHaveValue(/到校时间/);
  await page.getByRole("button", { name: "取消", exact: true }).click();
  await page.getByRole("button", { name: "放弃修改" }).click();

  await page.getByRole("navigation", { name: "主导航" }).getByRole("button", { name: "跟进", exact: true }).click();
  await page.getByRole("button", { name: "班级周报" }).click();
  await page.getByRole("checkbox", { name: "选择 晨读记录" }).check();
  await page.getByRole("button", { name: "生成周报草稿" }).click();
  await expect(page.getByLabel("周报草稿")).toHaveValue(/1 条跟进/);
  expect(await page.getByLabel("周报草稿").inputValue()).not.toContain("陈小禾");
  await page.getByRole("navigation", { name: "主导航" }).getByRole("button", { name: "时间轴", exact: true }).click();

  for (const [width, height, label] of [
    [1440, 900, "desktop"],
    [834, 1112, "tablet"],
    [390, 844, "mobile"],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect(
      page.getByRole("heading", { name: "班级时间轴" }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath("timeline-" + label + ".png"),
    });
  }
  await page.getByRole("button", { name: "新增事件" }).first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("editor-mobile.png") });
  await page.keyboard.press("Escape");
  await page
    .getByRole("navigation", { name: "移动导航" })
    .getByRole("button", { name: "学生" })
    .click();
  await page.getByRole("button", { name: /陈小禾/ }).click();
  await expect(page.getByRole("heading", { name: "陈小禾" })).toBeVisible();
  expect(logs).toEqual([]);
  expect(
    (
      await virtual.client.send("WebAuthn.getCredentials", {
        authenticatorId: virtual.authenticatorId,
      })
    ).credentials,
  ).toHaveLength(1);
  await page
    .getByRole("navigation", { name: "移动导航" })
    .getByRole("button", { name: "设置" })
    .click();
  await page.getByLabel("外观").selectOption("dark");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("button", { name: "添加密钥" })).toHaveCSS(
    "background-color",
    "rgb(41, 46, 39)",
  );
  await page.screenshot({
    path: testInfo.outputPath("settings-dark-mobile.png"),
  });
  await virtual.client.send("WebAuthn.removeVirtualAuthenticator", {
    authenticatorId: virtual.authenticatorId,
  });
  const spare = await authenticator(page);
  await page.getByRole("button", { name: "添加密钥" }).click();
  await expect(page.getByRole("button", { name: "重命名" })).toHaveCount(2);
  await page.getByRole("button", { name: "重命名" }).first().click();
  await page.getByLabel("密钥名称").fill("备用密钥");
  await page.getByRole("button", { name: "保存名称" }).click();
  await expect(page.getByText("备用密钥", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "删除通行密钥" }).last().click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "确认", exact: true })
    .click();
  await expect(page.getByRole("button", { name: "重命名" })).toHaveCount(1);

  const teacherProfile = await (await teacher.get("/api/profile")).json();
  const recovery = execFileSync(
    "node",
    [
      "scripts/bootstrap.mjs",
      "--persist-to",
      process.env.CLASSJOURNAL_TEST_STATE!,
      "--origin",
      origin,
      "--recover",
      teacherProfile.id,
      "--email",
      create.email,
    ],
    { encoding: "utf8" },
  )
    .trim()
    .split("\n");
  const recoveredContext = await browser.newContext({ baseURL: origin });
  const recovered = await recoveredContext.newPage();
  await authenticator(recovered);
  await recovered.goto(recovery[0]);
  await recovered.getByLabel("邮箱", { exact: true }).fill(create.email);
  await recovered.getByLabel("邮箱核验码").fill(recovery[1].split("：")[1]);
  await recovered.getByRole("button", { name: "绑定通行密钥" }).click();
  await expect(
    recovered.getByRole("heading", { name: "班级时间轴" }),
  ).toBeVisible();
  expect((await teacher.get("/api/profile")).status()).toBe(401);
  const recoveredProfile = await (
    await recovered.request.get("/api/profile")
  ).json();
  expect(recoveredProfile.id).toBe(teacherProfile.id);
  expect(recoveredProfile.role).toBe("teacher");
  await recoveredContext.close();
  await teacherContext.close();
  await page
    .getByRole("button", { name: "切换工作空间", exact: true })
    .filter({ visible: true })
    .click();
  await page
    .getByRole("button", { name: "退出登录", exact: true })
    .filter({ visible: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "退出登录" })
    .click();
  await expect(
    page.getByRole("heading", { name: "登录班级日志" }),
  ).toBeVisible();
  expect((await admin.get("/api/profile")).status()).toBe(401);
  await page.getByRole("button", { name: "使用通行密钥登录" }).click();
  await expect(page.getByRole("heading", { name: "班级时间轴" })).toBeVisible();
  expect(
    (
      await spare.client.send("WebAuthn.getCredentials", {
        authenticatorId: spare.authenticatorId,
      })
    ).credentials,
  ).toHaveLength(1);
});

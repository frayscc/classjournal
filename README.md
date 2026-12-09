# ClassJournal 班级日志

ClassJournal 是面向班主任的班级日志和学生成长档案工具。React 前端和 Hono API 由同一个 Cloudflare Worker 提供，使用 D1 持久化数据。初次上线只需一个 Worker 和一个 D1 数据库。

## 本地运行

需要 Node.js 24 和 pnpm 11。Cloudflare Vite 插件在本机运行 workerd，不需要 Cloudflare 账号。

```sh
pnpm install
cp .dev.vars.example .dev.vars
# 在 .dev.vars 中将 BETTER_AUTH_SECRET 替换为 openssl rand -hex 32 生成的值
pnpm db:migrate:local
pnpm invite:bootstrap
pnpm dev
```

打开命令输出的一次性邀请链接，使用自己的设备绑定第一个管理员的通行密钥。本机使用 `http://localhost:5173`。保持浏览器访问的主机名为 `localhost`，以便 Origin 和 RP ID 匹配。请使用虚构学生信息验证功能。

首次登录后，可创建班级、在「学生」导入名单、用 **N** 新增事件，**Shift + N** 打开文本快录，或用 **/** 查找记录。**Esc** 关闭弹窗，**Ctrl/⌘ + Enter** 保存事件。手机使用底部导航，可通过浏览器将应用添加到主屏幕。

管理员在「平台管理」完成通行密钥二次验证后可以创建邀请。绑定邮箱的邀请会同时生成独立核验码。管理员通过一封发给目标邮箱的独立邮件交付核验码，并通过另一条可信渠道交付链接。服务端验证邮箱和核验码后才签发注册凭证。未绑定邮箱的邀请允许收件人在注册时指定邮箱。链接使用 URL 片段存放令牌，令牌不进入 HTTP 请求路径。

文本快录示例 `@张三@李四 /now #体育课请假 已联系家长`。先输入学生、标签或指令，再写正文。输入 `@zs` 可按拼音首字母找人，候选用方向键切换，Enter 或 Tab 确认。`/now` 按工作空间时区填入当前日期和时间。`/date 2026-12-10`、`/time 08:30` 可指定时间，`/today`、`/yesterday` 可补录，`/todo`、`/done` 可设置处理状态。正文如果以 `@`、`#` 或 `/` 开头，在它前面加 `--` 和空格即可。

关闭有未保存内容的新事件时，可以保留当前班级的草稿，再次打开录入窗口继续编辑。草稿只保存在当前页面内存中，刷新或退出后清除。同一事件在别处更新后，较早打开的表单保存时会收到冲突提示。

录入窗口的「常用模板」提供请假、迟到和家校沟通。连续记录时，可按需沿用同一班级上一条记录的学生、标签和时间。时间轴显示今天到期和已经逾期的跟进，也可以在「跟进」里跨班筛选、处理或生成周报。周报默认使用系统标签和跟进总数，加入原文后请检查学生信息再分享。

删除事件后，可以在「跟进 → 回收站」找到并恢复。回收站保留 14 天，逾期数据由计划任务清理。创建新班级时，可从同一工作空间的旧班复制在读学生、学号和小组，旧日志依然归旧班。

## 验证与预览

```sh
pnpm test
pnpm exec playwright install chromium
pnpm test:e2e
pnpm build
```

Playwright 使用独立本地 D1、虚拟 WebAuthn 设备和虚构数据，运行期间服务在 `localhost:5181`。通过 `test-results/` 查看验证截图或失败跟踪。开发用 Vite，生产构建产物在 `dist/`。停止开发服务后运行 `pnpm preview`，以本地 D1 和原有本机 Origin 验证生产构建。预览不使用生产 D1。

## Cloudflare 部署

生产环境使用 [classjournal.smsteacher.cn](https://classjournal.smsteacher.cn)。`wrangler.jsonc` 的 `env.production` 保存线上 Worker、自定义域名和 D1 绑定，本地开发仍使用默认配置。

1. 已配置的生产环境可直接运行 `pnpm db:migrate:remote --env production` 和 `pnpm deploy`。Wrangler 使用当前登录的 Cloudflare 账户。
2. 迁移到新的 Cloudflare 账户时，先用 `pnpm exec wrangler d1 create classjournal` 创建数据库，并将实际数据库 ID 填入 `env.production.d1_databases`。设置 `routes`、正式 HTTPS Origin `BETTER_AUTH_URL`（无尾斜杠）与 `PASSKEY_RP_ID`。Passkey 绑定 RP ID，正式用户绑密钥后请保留原域名。
3. 首次部署时通过 Wrangler 的 `deploy --secrets-file` 或 Cloudflare 控制台设置至少 32 字符的随机 `BETTER_AUTH_SECRET`。已有 Worker 可以用 `pnpm exec wrangler secret put BETTER_AUTH_SECRET --env production` 更新。轮换会使现有签名会话失效。
4. 初始化新环境时，运行 `pnpm invite:bootstrap --remote --env production --origin https://classjournal.smsteacher.cn`。命令通过 Wrangler 写入一次性邀请，终端输出的链接请按凭据处理。已开通管理员后，初始化命令停止签发首位管理员邀请。
5. 用虚构班级在正式域名验证注册、通行密钥、新建事件与导出。用 Cloudflare 的运行指标确认生产 CPU、错误率与读写量。浏览器虚拟设备覆盖 WebAuthn 协议流程，实际设备和 Workers 免费计划的 CPU 表现须在部署后验收。

GitHub Actions 在 PR 和主分支上执行构建与测试。现有 Worker 可从 Cloudflare 控制台的 Workers Builds 连接 GitHub 的 `main`，部署命令填写 `pnpm deploy`。Cloudflare 构建会等待同一个提交通过 GitHub 的 `checks`，再和线上 Worker 核对 D1 迁移。新增迁移时，先用 Wrangler 对生产 D1 执行迁移，再推送或重试构建。初次启用时，需先手动部署一次，让现有 Worker 能报告已应用的迁移。

若改用 GitHub Actions 发布，请先停用 Workers Builds，并设置仓库变量 `CLASSJOURNAL_DEPLOY_PROVIDER=github`。GitHub Actions 自动部署使用生产环境的 `CLOUDFLARE_API_TOKEN` Secret，以及仓库变量 `CLOUDFLARE_ACCOUNT_ID`、`CLOUDFLARE_D1_DATABASE_ID`、`CLASSJOURNAL_ORIGIN` 和 `CLASSJOURNAL_RP_ID`。部署工作流先校验配置和迁移，再发布。生产 Worker 中的 `BETTER_AUTH_SECRET` 单独配置。

## 账号恢复和运维

建议管理员绑定两把独立通行密钥。仍可登录时，在「设置 → 个人 → 通行密钥」添加、重命名或移除密钥，在「登录会话」撤销其他设备会话。

所有密钥均丢失时，由有 Wrangler 权限的维护者独立核实身份并执行：

```sh
pnpm invite:bootstrap --remote --env production --origin https://classjournal.smsteacher.cn --recover USER_UUID --email teacher@example.com
```

按绑定邮箱邀请的方式分开交付链接和核验码。恢复为原账号增加一把通行密钥并撤销旧会话。用户恢复后可在设置中删除丢失设备的密钥。按邮箱授予工作空间和班级权限时，账号须先通过邮箱核验。已注册账号可由平台管理员在二次验证后生成补验码，人工发送到页面显示的邮箱。收件人登录后在「设置 → 个人」填写，核验码一小时有效。为未核验邮箱的账号恢复前，维护者应通过学校既有渠道核实身份。

绑定邮箱的新教师邀请支持生成随机密码、自定义密码或绑定通行密钥。既有教师开通密码、忘记密码或更换密码时，管理员可在「平台管理」通过通行密钥验证后签发重置码，人工发给教师的已核验邮箱。教师在登录页选择「忘记密码」完成设置。重置码一小时有效，用一次即失效，设置成功后旧会话会撤销。管理员通过通行密钥登录。

启用生产密码登录时，需要独立的 Worker Secret `PASSWORD_PEPPER`，建议随机生成至少 32 字节并妥善保管。更换这个值会使已有教师密码失效。它与 `BETTER_AUTH_SECRET` 分开配置。

## 名单、备份与隐私

- 名单第一行为字段名，可用「姓名、学号、小组、备注、状态、性别」。姓名和学号必填。性别可填男、女或留空，也可在学生页批量设置。勾选「增量导入」可预览新增、更新小组及跳过的学生。已有学生须同时匹配学号与姓名，只有填写了新小组才会更新。支持 UTF-8、GB18030 和带 BOM 的 UTF-16 CSV 以及 `.xlsx`。导入窗口提供 CSV 模板。单次最多 500 名学生，文件上限 3 MB。将学号列设为文本以保留前导零。浏览器完成 Excel 处理。
- 工作空间备份包含班级、名单和历史关系、标签、可见事件、跟进和截止日期。恢复前检查结构、冲突和关联，并创建新工作空间。成员授权须在恢复后重新授予，恢复记录的系统作者归到操作者。回收站、认证资料、会话、Secret 和平台审计不进入业务备份。导出和恢复采用同一 8 MB JSON 容量上限。选取旧版带缩进的 JSON 时，可读取至 20 MB，按移除缩进后的体积判断能否恢复。
- 归档班级保留历史并对班级记录实行只读。可以在工作空间设置配置自动清理事件的保留天数，定时任务按工作空间时区执行。永久删除会级联删除关联与跟进。已删除学生的资料和关联会移除，原有自由文本可能仍包含其信息，需按实际情况处理。
- 敏感响应禁止缓存，应用不将日志持久化到浏览器。应用不接入行为追踪或外部 AI。审计记录采用操作元数据，保留 90 天。对下载的 Excel 和 JSON 应采用学校认可的保存与传输方式。
- Cloudflare 云端部署可能涉及个人信息出境。使用者在录入真实学生信息前，应确认所在学校的管理规定、适用法律要求与获准的数据存储位置。关于地区部署及法律适用，请以学校批准的方案为准。

## 代码导航

`src/` 为前端。 `worker/routes/` 为 Hono 业务接口。 `worker/auth/` 使用 Better Auth、Drizzle D1 适配器与 Passkey 插件。 `worker/db/` 包含参数化数据访问。 `db/migrations/` 定义约束和索引。 `shared/` 放置中文状态、类型及 Zod 校验。 `DESIGN.md` 维护视觉规范。

邀请核销和首次账号激活由 D1 在首个已验证凭据写入时原子执行。学生、事件、标签的组合外键提供跨租户写入防线。多表业务修改使用 D1 batch。UI 验证、权限和审计覆盖见 `tests/`。

实现参考 [Better Auth Passkey](https://better-auth.com/docs/plugins/passkey)、[Drizzle 适配器](https://better-auth.com/docs/adapters/drizzle)、[D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/) 和 [Cloudflare Workers React 指南](https://developers.cloudflare.com/workers/framework-guides/web-apps/react/)。

# ClassJournal

- 界面默认使用简体中文，遵循 DESIGN.md。测试和演示只用虚构学生数据。
- 所有业务权限必须通过 Worker。查读按工作空间和班级权限过滤，关联写入由数据库约束兜底。
- 用迁移变更 D1，跨表写入使用 D1 batch。认证由 Better Auth 与 Passkey 插件验证。
- 敏感响应使用 private, no-store。学生资料和事件只在前端内存保留，退出时清理。审计仅记录操作元数据。
- 修改后运行 pnpm build、pnpm test 和 pnpm test:e2e。生产数据库、域名和 Secret 由部署者配置。

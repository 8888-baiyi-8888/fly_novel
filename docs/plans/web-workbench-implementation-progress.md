# Fly Novel · Web 工作台实施进度

| 项目 | 记录 |
| --- | --- |
| 基点 | `feature/agent-workbench` · `ec178fe`，2.4 设计完成 |
| 状态 | [2.5.1 实施计划](web-workbench-implementation-plan.md)已批准。M1 工程隔离、构建测试与评审修复完成，M2～M8 未启动 |
| 验证证据 | 批准 `6392f83`，隔离 `402a269`，服务 `790a9e9`，边界检查 `4d33271`，测试汇总 `19c31f6`，评审修复 `9db96b1`。Windows、Node 24.20、pnpm 12.4.1 下无产物双构建、根构建、单版启动与缺失拒绝、类型及依赖检查通过。`pnpm test` 零失败，Node 729 通过、21 跳过，Vitest 2 通过，Playwright 3 通过。另对修订涉及的静态资源、TSX 别名、测试归属与 Chrome 入口及目录切换竞争做了聚焦复验。未验证真实模型及其他平台 |
| 下一步 | 等待用户确认，暂不进入 M2 |

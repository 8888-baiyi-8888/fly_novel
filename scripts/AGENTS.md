# 工程检查

## 仓库结构

- `workspace.mjs` 识别工作区、文件归属和产物。
- `check-dependencies.mjs` 按 TypeScript 与 TSX 语法树校验跨包依赖、Web 别名和能力公开入口。
- `tests.mjs` 编译 Node 测试并按执行器核对 Node、Vitest、Playwright 清单，支持聚焦运行，仅为测试启用 `fly-novel-test` 条件。
- `tests/` 验证工程检查的拒绝路径。

脚本从仓库根目录执行。只清理当前工作区自己的测试输出，不能以目录名匹配为由清理用户数据。

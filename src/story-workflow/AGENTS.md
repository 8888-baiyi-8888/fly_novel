# 故事级工作流目录说明

## 仓库结构

- `index.ts`：应用可用的统一入口，导出旧工作流契约和 Scene Runtime。
- `legacy/`：Scene Runtime 引入前的全部实现及其回归测试。正式入口在切换前使用此处实现。
- `scene/`：独立 Scene Runtime 实现。
- `tests/`：独立 Scene Runtime 的运行和 Session 隔离测试。
- `README.md`：模块职责、文件格式和使用约定。

生产代码通过公开契约接收应用装配的能力。存储内部类和记录格式供业务实现和测试使用。

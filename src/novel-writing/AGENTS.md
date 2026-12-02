# src/novel-writing 目录说明

实现或调整小说工作区、写作流程、章节草稿和评估委派前，先阅读[小说写作架构](ARCHITECTURE.md)。变更工作区绑定、模块职责、依赖方向或草稿与评估的对应关系时，同步更新架构说明。

模块开发顺序和逐项验收条件见[小说写作开发计划](../../docs/workflows/novel-writing/novel-writing-development-plan.md)。

## 开发要求

- 每个包含业务源码的模块目录都建立 `index.ts`，作为目录外部的统一导入入口。入口显式导出公共函数、类和类型。模块之间通过对方的 `index.ts` 导入，同一模块内按需直接导入实现文件。
- 类型别名、接口、枚举及数据结构定义放在所属模块的 `types.ts`。模块内和调用方复用同一份定义，需要公开的纯类型通过 `index.ts` 使用 `export type` 导出。
- 仅用于类型的导入使用 `import type`。相对导入沿用项目源码的 `.js` 后缀。

## 仓库结构

- [`ARCHITECTURE.md`](ARCHITECTURE.md) 记录功能实现逻辑和代码布局。
- `index.ts` 导出小说工作区入口和公共类型。
- `types.ts` 定义工作区绑定、小说状态和读写接口。
- `workspace.ts` 绑定三个位置、读取素材并约束小说文件读写。
- `create-novel.ts` 编排书名和简介生成，并发起工作区初始化。
- `create-chapters.ts` 保存批次候选和确认，按目录进度恢复并逐章创作。
- `text-submission.ts` 管理书名、简介和章节草稿共用的单次提交状态。
- `title/` 管理一次题目任务的书名提交及校验。
- `synopsis/` 管理简介生成、提交校验及已保存简介的读取。
- `chapter/` 提供章节素材读取、草稿提交、评估版本校验、文件保存及中断核查。
- `tests/` 验证工作区、小说创建、章节行为及批次确认和恢复。

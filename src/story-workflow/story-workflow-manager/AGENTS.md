# Story Workflow Manager

## 仓库结构

- `story-tree-execution.ts`：`StoryWorkflowManager` 管理单个规划的推进、取消和关闭，并依据执行权、入口归属和批次调度 Story Execution。
- `story-review-execution.ts`：在故事执行权内创建父故事审阅，保存可信用户决定或到期选择。
- `story-evidence.ts`：结合故事进度、场景、阅读稿和可信世界回执生成只读诊断。
- `story-next-round.ts`：核对上一轮完成证据，保存显式下一轮请求和新规划关联。

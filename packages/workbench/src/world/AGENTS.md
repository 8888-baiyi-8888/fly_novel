# 世界工作区

## 仓库结构

- `world-initialization-entry.ts` 和 `world-initialization-workflow.ts` 装配初始化工作流、业务资源及释放。
- `world-initialization-layout.ts`、`world-initialization-progress.ts`、`world-initialization-resume.ts` 处理布局、观察和续跑检查。
- `world-review.ts` 汇总差异和审阅材料。
- `planet.ts` 校验世界外观与模型推荐结果，只向配置的模型传递名称和构想。
- `world-storage.ts` 和 `world-initialization.ts` 绑定受管世界和操作任务。
- `types.ts`、`world-list.ts`、`world-deliveries.ts`、`world-resources.ts` 定义世界及其交付和资料视图。
- `tests/` 核对空白世界、记录版本、构想补录、交付、进度观察、影响与恢复。

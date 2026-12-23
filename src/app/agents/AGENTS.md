# src/app/agents 目录说明

## 仓库结构

- `chapter-evaluator.ts`：为当前章节任务配置独立的评估子 Agent。
- `index.ts`：模块入口和导出。
- `novel-operator.ts`：绑定小说工作台操作并运行一次用户请求。
- `run-agent-turn.ts`：把应用取消信号传给当前 Agent 轮次。
- `writer.ts`：写作 Agent 的应用装配、工作区读取、提交工具和章节评估委派注册。

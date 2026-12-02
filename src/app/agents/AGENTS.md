# src/app/agents 目录说明

## 仓库结构

- `agent-output.ts`：从当前 Agent 的会话事件读取助手正文，按名称交给应用展示。
- `character-creator.ts`：角色创建 Agent 的独立应用装配与生命周期入口。
- `character.ts`：角色 Agent 装配、按场复用角色会话及自然语言互动。
- `chapter-evaluator.ts`：为当前章节任务配置独立的评估子 Agent。
- `discussion-subagent.ts`：局部讨论专用 Agent 的只读装配与生命周期。
- `discussion-tools.ts`：绑定讨论目标的读取和候选工具。
- `director.ts`：导演 Agent 的基础应用创建入口。
- `history-agent.ts`：历史 Agent 的独立应用装配与生命周期入口。
- `impact-tools.ts`：绑定讨论目标的只读影响检查工具。
- `index.ts`：模块入口和导出。
- `initial-situation-agent.ts`：初始局势 Agent 的独立应用装配与生命周期入口。
- `loop-options.ts`：应用层 Agent Loop 步数限制校验。
- `map-agent.ts`：地图 Agent 的独立应用装配与生命周期入口。
- `novel-operator.ts`：绑定小说工作台操作并运行一次用户请求。
- `organization-agent.ts`：组织 Agent 的独立应用装配与生命周期入口。
- `run-agent-turn.ts`：把应用取消信号传给当前 Agent 轮次。
- `scene-director.ts`：场景导演的模型、JSONL Session、工具、续场计划与运行恢复装配。
- `story-director.ts`：故事级导演的实例创建、模型装配、会话后端和工具注册。
- `world-basics.ts`：世界基础信息 Agent 的独立应用装配与受控成果保存入口。
- `world-development-agent.ts`：世界发展规划 Agent 的独立应用装配与生命周期入口。
- `world-specific-agent.ts`：世界专有内容 Agent 的独立应用装配与生命周期入口。
- `writer.ts`：写作 Agent 的应用装配、工作区读取、提交工具和章节评估委派注册。

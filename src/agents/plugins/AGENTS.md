# src/agents/plugins 目录说明

## 仓库结构

- `index.ts`：模块入口和导出。
- `llm/`：LLM 服务插件，按 Agent 实例注册适配器路由并随插件作用域清理。
- `memory/`：记忆相关插件源码。
- `session-persistence-jsonl/`：Session JSONL 文件持久化后端。

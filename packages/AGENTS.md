# 工作区能力包

新增能力先核对现有模块职责与调用方，只有具备独立职责、实际消费者、公开入口、依赖声明和测试时才建包。遵循[系统边界](../docs/architecture.md#工作区依赖)。跨包使用包名与公开的 `exports`，不引用其他包源码，不反向依赖应用。生产与测试依赖分别在所属清单声明。

## 仓库结构

- [util](util/README.md) 提供基础工具和进程内目录协调。
- [llm](llm/README.md) 提供模型调用、适配器和消息协议，只依赖基础工具与 Cordis。
- [config](config/README.md) 处理本机配置和凭据，独立于模型及业务执行。
- [harness](harness/AGENTS.md) 管理独立通用插件与工具。
- [agents](agents/AGENTS.md) 负责领域 Agent、技能、独立提示词及资料插件。
- [world-init](world-init/AGENTS.md) 负责世界工作区、受控发布、恢复与交付。
- [story-workflow](story-workflow/AGENTS.md) 负责故事与场景执行、查询、恢复和结算。
- [novel-writing](novel-writing/AGENTS.md) 负责小说、章节、评估与批次进度。
- [workbench](workbench/AGENTS.md) 统一装配业务操作与任务。
- [contracts](contracts/AGENTS.md) 只提供跨应用通信类型。

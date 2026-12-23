# 通用插件与工具

各插件按独立工作区管理，禁止依赖父包内部实现。声明直接使用的服务契约，保留上游版本、许可证和本地修改说明。服务按 Agent 或宿主明确指定的作用域注册，销毁时解除绑定并释放持有的资源。

## 仓库结构

- `session/` 保存单个实例的事件、消息历史和会话集合。
- `system-prompt/` 组织系统消息片段及其渲染。
- `skill/` 管理 Skill 来源及查询。
- `session-persistence/` 定义持久化服务和句柄契约。
- `tools/` 提供工具定义、注册与执行。
- `loop/` 负责 Agent Turn 和 Step 调度及中断处理。
- `skill-filesystem/` 提供受目录约束的 Skill 文件来源。
- `skill-tool-core/` 定义加载 Skill 的工具。
- `tool-skill/` 将工具和技能目录装入实例。
- [fs](fs/AGENTS.md) 提供文件契约、本地后端、补丁、沙箱、观察和工具。
- [sandbox](sandbox/AGENTS.md) 定义沙箱模式与修改策略。
- [subprocess](subprocess/AGENTS.md) 定义受管子进程、本地后端与超时。
- [subagent](subagent/AGENTS.md) 提供委派服务、运行驱动、三种进程内 Provider 和通用工具。

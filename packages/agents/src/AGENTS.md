# 领域 Agent 源码

## 仓库结构

- [world](world/AGENTS.md) 管理世界初始化和各类资料 Agent。
- [story](story/AGENTS.md) 管理导演、场景和角色。
- [writing](writing/AGENTS.md) 管理写作与评估。
- `shared/` 提供跨领域运行能力。
- [plugins](plugins/AGENTS.md) 汇集内置领域插件。
- `roles.ts` 约束角色和预设。
- `bootstrap.ts` 按固定顺序注册领域角色和通用子 Agent。
- `index.ts` 显式导出公共能力，加载时不启动模型。

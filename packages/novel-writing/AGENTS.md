# 小说创作

## 仓库结构

- [src](src/AGENTS.md) 管理小说工作区、批次、章节存储和评估版本。
- [ARCHITECTURE.md](ARCHITECTURE.md) 说明绑定、读写和恢复规则。
- `tests/` 验证工作区隔离并提供跨包测试夹具。
- [package.json](package.json) 定义公共业务接口和依赖。

保留交付和演绎两处只读来源。任务通过回调调用写作与评估能力，包内不依赖具体 Agent 或工作台。

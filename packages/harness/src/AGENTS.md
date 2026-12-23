# 通用 Agent 源码

## 仓库结构

- `index.ts` 导出框架、通用预设、服务及工具。
- `core/` 保存实例、通用契约、注册表和创建入口，角色标识由调用方提供。
- `runtime/` 管理工厂、实例生命周期和子 Agent 创建绑定。
- `plugins/` 汇总通用插件，提供内存、模型和 JSONL 后端。
- `generic-subagent/` 保存通用子 Agent 的预设和提示词。
- `tools/` 提供显式授权的通用文件读取工具。

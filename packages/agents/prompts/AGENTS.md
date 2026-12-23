# 领域提示词包

独立插件按包名导出定义，依赖 SystemPrompt 服务。通过角色预设选择，注册和注销随实例作用域执行。非独立提示词跟随具体角色。

## 仓库结构

- `character-system-prompt/` 提供角色扮演职责。
- `character-creator-system-prompt/` 提供人物创建职责。
- `director-system-prompt/` 提供导演职责。
- `world-basics-system-prompt/` 提供世界基础信息职责。
- `world-initialization-system-prompt/` 提供世界初始化主 Agent 职责。

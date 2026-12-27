# 应用入口

## 仓库结构

- [README.md](README.md) 说明应用、样例、工作区与模型装配。
- [web](web/AGENTS.md) 管理新版浏览器应用。
- [web-legacy](web-legacy/AGENTS.md) 保留隔离的旧版应用。
- [server](server/AGENTS.md) 提供本机 HTTP 接口与资源白名单。
- [cli](cli/AGENTS.md) 提供小说操作、凭据命令与显式调试入口。

应用独立装配，不相互导入源码。跨应用通信使用 Contracts，业务操作通过 Workbench。浏览器只加载公开资源，不引入 Node 能力。

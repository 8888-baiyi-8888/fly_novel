# Fly Novel 新版 Web 入口

M1 仅提供首页和 `/workbench` 工程预览，尚未接入创作数据。现有创作功能见[旧版说明](../web-legacy/README.md)。

在根目录运行 `pnpm run build:web` 独立构建新版，`pnpm run build:web-legacy` 构建旧版。新版使用 React、TypeScript、Vite 和 CSS Modules。浏览器类型检查只读取 Contracts 的公开类型，组件不导入旧版源码。Web 本地 TypeScript 6 满足 ESLint 解析器的版本范围，根工程沿用 TypeScript 7 的依赖检查。

根目录先运行 `pnpm run build` 构建服务端。构建所选前端后运行 `pnpm run web --web new` 或 `pnpm run web --web legacy`（默认旧版）。仅加载所选版本，新版按 Vite 清单预载入口、分块、样式和图像。缺少产物时启动失败。设置与数据路径参数见[旧版说明](../web-legacy/README.md)。

本机 Web 服务通过命名管道或 Unix 套接字独占受管子目录及显式可写小说目录，切换时先预留目标。切换版本前先关闭原进程。此保护不协调其他主机、CLI 或外部文件写入，测试必须指定隔离的三个数据目录。

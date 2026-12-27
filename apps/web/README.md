# Fly Novel 新版 Web 入口

M1 仅提供首页和 `/workbench` 工程预览，尚未接入创作数据。现有创作功能见[旧版说明](../web-legacy/README.md)。

在根目录运行 `pnpm run build:web` 独立构建新版，`pnpm run build:web-legacy` 构建旧版。新版使用 React、TypeScript、Vite 和 CSS Modules。浏览器类型检查只读取 Contracts 的公开类型，组件不导入旧版源码。Web 本地 TypeScript 6 满足 ESLint 解析器的版本范围，根工程沿用 TypeScript 7 的依赖检查。

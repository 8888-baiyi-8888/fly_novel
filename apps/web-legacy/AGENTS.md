# apps/web-legacy 目录说明

旧版已冻结，仅用于历史参考。不得与新版互相引用。

## 仓库结构

- [`README.md`](README.md) 说明浏览器端职责和应用接入边界。
- `index.html` 承载平台布局和首页入口。
- `workspace.html` 承载世界工作区及其页面入口。
- `tsconfig.json` 单独编译浏览器 TypeScript。
- `tsconfig.check.json` 在没有已有产物时按源码解析共享类型。
- `copy-assets.mjs` 将 HTML 和静态资源复制到浏览器构建输出。
- `src/` 按启动入口、HTTP API 和页面分组维护浏览器代码。

浏览器端源码采用独立编译配置。小说写作、工作区文件操作和模型凭据由 Node.js 应用层管理。

只通过 `import type` 使用 `@fly-novel/contracts` 的共享响应。保留 HTTP 响应校验和页面专属类型。

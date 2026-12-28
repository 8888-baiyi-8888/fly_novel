# apps/web 目录说明

## 仓库结构

- [README.md](README.md) 说明新版构建和验证。
- [src](src/AGENTS.md) 维护新版浏览器源码。
- `index.html` 是新版入口。
- `vite.config.mjs` 控制独立构建与资源清单。
- `tsconfig.json` 与 `tsconfig.check.json` 维护浏览器类型与别名。
- `tests/` 通过正式服务验证入口、跨空间导航、切根隔离、总览恢复、演绎与小说入口、任务定位和设置读写，已验收页面的视觉基准及复验见 [README](README.md#首屏视觉复验)，`playwright.config.mjs` 选择独立浏览器上下文与输出位置。
- `eslint.config.mjs` 检查浏览器源码。

## 新版执行规则

目录归属、拆分独立包的条件与旧版维护范围见[新版 Web 代码归属与隔离](../../docs/architecture.md#新版-web-代码归属与隔离)。

- 页面负责组装。星图和编辑器各自提供独立公开接口，通过显式输入接收数据，通过事件回调通知调用方，不依赖具体页面或全局路由。外部调用方只从公开入口导入，禁止深导入。测试就近放在各模块的 `tests/` 下。
- 禁止跨版引用、别名绕行或照搬旧页面与原型实现。确需复用的纯函数经评审后方可提取。按新版需求验证深链与业务行为，不以旧页面或旧测试为验收标准。
- 遵循[工作台技术设计](../../docs/plans/web-workbench-technical-design.md)的测试归属。关键页面经用户验收后再建立视觉基准。

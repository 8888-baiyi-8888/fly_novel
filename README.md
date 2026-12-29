# Fly Novel

Fly Novel 是一个以虚拟世界为基础的小说创作工作台。你可以初始化世界并确认交付，基于指定交付演绎故事，再用已结算的故事素材创建小说、创作章节和评估稿件。

项目使用 TypeScript、Node.js 和插件化 Agent Harness。

## 1. 安装依赖

使用 **Node.js 24.15 或更高的 24.x 版本** 和 **pnpm 12.4.1**。打开终端，进入包含 `package.json` 的仓库根目录后执行以下命令。

```powershell
node --version
pnpm --version
pnpm install
```

## 2. 构建并启动 Web

在仓库根目录依次执行以下命令。

```powershell
pnpm run build
pnpm run build:web-legacy
pnpm run web
```

浏览器打开 `http://127.0.0.1:4310/`。启动终端按 `Ctrl+C` 可以停止服务。如果 4310 已被占用，可以用 `pnpm run web --port 4311` 更换端口，再打开终端打印的地址。代码未变时，再次启动只需运行 `pnpm run web`。

![Fly Novel 启动后的宇宙星图首页，已载入青河谷和春风崖](docs/imgs/homepage.webp)

默认启动旧版。体验新版三维星图、世界列表和手动建书建章请改用 `pnpm run build:web` 构建前端，再按[新版说明](apps/web/README.md)选择入口。

要打开通过本机配置登记的世界或小说，请用以下命令启动。配置文件的写法见 [Web 工作台说明](apps/web-legacy/README.md#绑定已有世界)。

```powershell
pnpm run web --config .fly-novel/web.local.json
```

在 Web 的「设置 → 数据存储」可以查看和更改当前数据根目录。干净安装默认使用系统「文档」目录下的 `fly-novel`。如果仓库已有旧版受管数据，应用会继续读取原来的 `data/`，直到你确认迁移。详见[数据根目录说明](apps/web-legacy/README.md#数据根目录)。

## 3. 配置模型（按需）

打开「设置 → 模型凭据」，选择供应商并保存 API Key。目前可分别配置 DeepSeek 和 Qwen。只浏览已有项目时可跳过这一步。Web 的创作流程目前使用 DeepSeek。配置文件格式和终端操作见[模型配置说明](packages/config/README.md)。

## 其他启动入口

- **小说终端工作台**：运行 `pnpm run novel-workbench -- --help` 查看用法。打开一本小说时须提供小说目录、世界交付 JSON 和故事运行目录。操作示例见[小说终端工作台](apps/README.md#小说终端工作台)。
- **世界初始化完整样例**：运行 `pnpm run world-initialization-full-example`。此入口使用已配置的真实模型，在独立目录保存成果，并模拟用户确认。运行和恢复方式见[世界初始化完整流程样例](apps/README.md#世界初始化完整流程样例)。

## 本地工作区包

在仓库根目录运行 `pnpm run typecheck` 检查源码和包边界，运行 `pnpm run build:packages` 构建工作区包。各包职责见[架构说明](docs/architecture.md#工作区依赖)。

运行 `pnpm test` 构建测试与 Web 服务所需产物，并执行 Node、Vitest 和 Playwright 自动测试。浏览器前提见[新版说明](apps/web/README.md)。聚焦检查先运行 `pnpm run build:tests`，再运行 `node scripts/tests.mjs run init-encryption-key`。可传多个路径片段，匹配任一片段的测试文件只收集一次。Windows 的 Node 测试默认逐文件串行运行。隔离副本应放在系统临时目录之外，避免受保护的测试资料落入沙箱的临时可写范围。运行 `pnpm run test:story-workflow-release` 单独验证正式产物。真实模型命令需单独启用。

## 后续开发计划

Fly Novel 将保持独立运行，支持**人工操作、AI 自主操作和人机协同操作**。用户可以直接操作可视化工作台，也可以用自然语言指挥 DeepSeek Harness（DSH）、Codex 等外部 Agent，实时查看页面变化和任务进度，随时暂停或接管。

1. 在第一阶段架构分工基础上，按[工作台产品设计](docs/plans/web-workbench-product-design.md)打通从空白世界开始的手动创作，并用模拟指令验证人机交接。
2. 以已有的[章节创作](apps/web-legacy/README.md#章节创作)为例，依次验证工作台交互、统一业务操作、Fly Novel MCP Server 和 DSH 小说创作模式插件。用户接管并修改内容后，Agent 应能根据最新状态继续创作。
3. 人机协同验证通过后，重新开发故事演绎模块，逐项优化各业务模块，再扩展到更多外部 Agent 并完善产品体验。

详见[八阶段开发计划与目标架构](docs/development-plan.md)。

## 文档入口

- [Web 工作台与项目操作](apps/web/README.md)
- [小说工作区](apps/README.md#小说工作区)
- [故事执行与恢复](apps/README.md#故事执行与恢复)
- [世界初始化工作流方案](docs/workflows/word-initialization/world-initialization.md)
- [应用入口与 Agent 调试](apps/README.md)
- [Agent Harness 和使用方式](packages/agents/README.md)
- [项目目录架构](docs/architecture.md)
- [后续开发计划](docs/development-plan.md)
- [版本与发布约定](docs/release-versioning.md)
- [版本变更记录](CHANGELOG.md)

## 许可证

Fly Novel 的原创软件代码采用 [PolyForm Noncommercial License 1.0.0](LICENSE)。你可以按许可条款进行非商业使用、修改和再分发。商业使用须另行取得权利人授权。

仓库中标有独立许可证的第三方代码继续适用其各自的许可和版权声明。

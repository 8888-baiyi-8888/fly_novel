# Fly Novel

Fly Novel 是一个以虚拟世界为基础的小说创作工作台。你可以初始化世界并确认交付，基于指定交付演绎故事，再用已结算的故事素材创建小说、创作章节和评估稿件。

项目使用 TypeScript、Node.js 和插件化 Agent Harness。

## 1. 安装依赖

使用 **Node.js 24** 和 **pnpm 12.4.1**。打开终端，进入包含 `package.json` 的仓库根目录后执行以下命令。

```powershell
node --version
pnpm --version
pnpm install
```

## 2. 配置模型（按需）

浏览已有的世界、故事和小说可以直接启动 Web。生成世界资料、演绎故事、创作或重新评估章节时，需要配置 DeepSeek。

首次配置时，在 PowerShell 从样例创建本机配置，并初始化本机加密密钥。已有配置和密钥会保留。

```powershell
if (-not (Test-Path .fly-novel/settings.json)) {
    Copy-Item .fly-novel/settings.example.json .fly-novel/settings.json
}
if (-not (Test-Path .fly-novel/.credentials.json)) {
    Copy-Item .fly-novel/.credentials.example.json .fly-novel/.credentials.json
}
if (-not (Test-Path .fly-novel/.encryption-key)) {
    pnpm run init-encryption-key
}
pnpm run credentials encrypt
```

按终端提示输入 DeepSeek API Key，把输出的密文填入 `.fly-novel/.credentials.json` 的 `refs.DEEPSEEK_API_KEY`。模型名称和接口地址在 `.fly-novel/settings.json` 的 `deepseek` 条目中设置。密钥与本机配置的保存方式见[配置说明](src/config/README.md)。

## 3. 构建并启动 Web

在仓库根目录依次执行以下命令。

```powershell
pnpm run build
pnpm run build:web
pnpm run web
```

浏览器打开 `http://127.0.0.1:4310/`。启动终端按 `Ctrl+C` 可以停止服务。如果 4310 已被占用，可以用 `pnpm run web --port 4311` 更换端口，再打开终端打印的地址。代码未变时，再次启动只需运行 `pnpm run web`。

![Fly Novel 启动后的宇宙星图首页，已载入青河谷和春风崖](docs/imgs/homepage.webp)

要打开通过本机配置登记的世界或小说，请用以下命令启动。配置文件的写法见 [Web 工作台说明](clients/web/README.md#绑定已有世界)。

```powershell
pnpm run web --config .fly-novel/web.local.json
```

在 Web 的「设置 → 数据存储」可以查看和更改当前数据根目录。干净安装默认使用系统「文档」目录下的 `fly-novel`。如果仓库已有旧版受管数据，应用会继续读取原来的 `data/`，直到你确认迁移。详见[数据根目录说明](clients/web/README.md#数据根目录)。

## 其他启动入口

- **小说终端工作台**：运行 `pnpm run novel-workbench -- --help` 查看用法。打开一本小说时须提供小说目录、世界交付 JSON 和故事运行目录。操作示例见[小说终端工作台](src/app/README.md#小说终端工作台)。
- **世界初始化完整样例**：运行 `pnpm run world-initialization-full-example`。此入口使用已配置的真实模型，在独立目录保存成果，并模拟用户确认。运行和恢复方式见[世界初始化完整流程样例](src/app/README.md#世界初始化完整流程样例)。

## 文档入口

- [Web 工作台与项目操作](clients/web/README.md)
- [小说工作区](src/app/README.md#小说工作区)
- [故事执行与恢复](src/app/README.md#故事执行与恢复)
- [世界初始化工作流方案](docs/workflows/word-initialization/world-initialization.md)
- [应用入口与 Agent 调试](src/app/README.md)
- [Agent Harness 和使用方式](src/agents/README.md)
- [项目目录架构](docs/architecture.md)
- [长期开发计划](docs/development-plan.md)

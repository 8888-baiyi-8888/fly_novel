# 项目目录架构

初始化任务、第一版判断和只读恢复编排由可信应用入口统一装配；业务 Session 标识通过世界和主 Agent 身份派生为持久化标识。入口核对讨论前的第一版成果版本，用户审阅及发布动作不提供给模型工具。具体行为和资源归属见[应用说明](../apps/README.md)。

本文用于开发时查阅项目根目录下各一级目录和文件的用途。目录内部的结构与细节由各目录自己的文档说明。

世界初始化的讨论模式由可信应用显式选择；主 Agent 和受委派专用 Agent 的文件能力为只读，Session 与业务成果分离。装配、当前限制及生命周期见[应用说明](../apps/README.md)。

影响检查服务使用可信世界绑定读取模块资料并保存带范围版本的报告；复核不等于跨文件快照或确认提交。具体覆盖和生命周期见[世界初始化模块说明](../packages/world-init/README.md)。

工作台通过故事包的只读接口查询规划与场景。集成测试使用 `fly-novel-test` 条件装载记录模块，正式进程无法通过测试子路径访问这些模块。

故事应用通过[应用装配](../packages/workbench/src/story/story-workflow.ts)连接导演、场景运行和可恢复的故事推进。[故事业务入口](../packages/story-workflow/src/index.ts)提供规划和运行契约。执行权、导演运行、业务执行与工具分别归属各自模块，场景导演的 Session 与业务记录分开保存。见[故事与场景流程](workflows/story-workflow/story-workflow-scene-runtime-plan.md#6-故事与场景运行流程参考)。

可信应用持有审阅与受控发布服务；世界协调器串行化已接入入口的操作，发布记录、当前正文和候选分别保存并按实际状态恢复。多目标按用户选择逐项发布，部分失败时保留已发生结果并停止后续写入；目录状态单独核查。模型工具不获得确认或发布入口，单可信写入进程和协调范围仍由应用装配保证。具体格式与限制见[世界初始化模块说明](../packages/world-init/README.md)。

Story Workflow 的 Scene Runtime 提供已保存场景的独立启动和状态查询。应用层通过 Harness 装配场景导演，Scene Runtime 将业务领取和退出证据与导演 Session 分开保存。接口见[独立场景运行](../packages/story-workflow/README.md#独立场景运行)。

| 目录或文件 | 用途 |
| --- | --- |
| [packages](../packages/AGENTS.md) | 共享能力和独立工作区包。 |
| [scripts](../scripts/AGENTS.md) | 工作区依赖校验与测试发现。 |
| `apps/` | [HTTP 服务](../apps/server/AGENTS.md)、[命令行](../apps/cli/AGENTS.md)与浏览器端。使用方式见 [Web 工作台说明](../apps/web/README.md)。 |
| `packages/agents/` | [领域装配](../packages/agents/src/bootstrap.ts)选择角色和插件。[角色目录](../packages/agents/src/AGENTS.md)按领域组织，跨角色协作只使用目标角色的入口。注册清单直接读取预设与插件定义。共享层不能依赖角色或装配。类型检查同时检查这些方向及包内文件环。文件后端、观察策略与修改策略由可信调用方显式装配。[七个独立资料插件](../packages/agents/plugins/AGENTS.md)提供各自的格式、存储、查询与工具。业务模块按包名直接使用资料能力，插件不反向依赖工作流或领域装配。世界初始化入口和 Session 装配见[应用说明](../apps/README.md)和 [Agent 包说明](../packages/agents/README.md)。 |
| `packages/world-init/` | 通过 `@fly-novel/world-init` 使用世界工作区配置、进程内身份占用及资料目录服务。应用入口为主子 Agent 绑定目录权限，见[模块说明](../packages/world-init/README.md)和[应用说明](../apps/README.md)。 |
| `packages/contracts/` | [通信契约](../packages/contracts/AGENTS.md) 仅生成声明。服务端校验输出形状，浏览器保留运行时校验。工作台仅以类型方式引用世界和资源视图。 |
| `packages/workbench/` | [可信工作台](../packages/workbench/README.md) 装配业务操作，应用负责请求校验和显示。工作台管理三个服务及切换时的释放，任务返回业务标识。服务端管理活动请求、链接编码和排序。 |
| `packages/novel-writing/` | [小说工作区](../packages/novel-writing/ARCHITECTURE.md)、章节和创作批次。作品目录独立读写，AI 工作区另行核对交付和正式结算，按稿件版本核验评估。 |
| `packages/story-workflow/` | 故事级规划、多层模拟演绎、分批推进和整轮结果核查。导演由可信应用装配，见[模块说明](../packages/story-workflow/README.md)。 |
| [examples](../examples/AGENTS.md) | 通过能力包运行写作、初始化和故事样例。 |
| `docs/` | 面向开发者的项目架构、模块设计、业务工作流和工程决策文档。详见[文档协作规则](AGENTS.md)。 |
| `.agents/` | Agent 开发协作中的重要工程决策记录，说明问题、决定、影响与验证。 |
| `.fly-novel/` | 应用配置样例、本机配置和加密凭据；仅配置样例提交 Git。 |
| `.vscode/` | 本机 VS Code 调试与任务配置，受 Git 忽略规则保护。 |
| `.git/` | Git 管理的版本历史、索引和仓库元数据。 |
| `node_modules/` | 包管理器安装的第三方依赖，由依赖安装过程生成。 |
| `tmp/` | 本地开发和验证过程中使用的临时文件，受 Git 忽略规则保护。 |
| [README.md](../README.md) | 项目介绍、环境要求、常用命令和开发文档入口。 |
| [AGENTS.md](../AGENTS.md) | 项目开发协作规则，规定代码、文档、测试与工程变更的约束。 |
| [.gitignore](../.gitignore) | Git 忽略规则，排除本机配置、凭据、依赖、构建产物和临时文件等内容。 |
| [package.json](../package.json) | 根项目的包信息、依赖声明，以及构建、类型检查、测试和工具启动脚本。 |
| [pnpm-workspace.yaml](../pnpm-workspace.yaml) | pnpm 工作区配置，登记由仓库统一管理的子包。 |
| [pnpm-lock.yaml](../pnpm-lock.yaml) | pnpm 生成的依赖锁文件，记录依赖解析结果，保证安装版本一致。 |
| [tsconfig.json](../tsconfig.json) | TypeScript 基础配置，供编辑器和源码、测试的类型检查使用，默认不生成编译产物。 |

## 工作区依赖

[工具包](../packages/util/README.md)只提供基础能力。文件后端和业务存储通过同一包入口共享进程内目录协调。模型适配和路由由 [LLM](../packages/llm/README.md) 提供，依赖 Util。独立的[配置包](../packages/config/README.md)按进程启动目录定位本机配置。调用方组合模型和配置，LLM 不读取本机凭据。

[Harness](../packages/harness/README.md) 负责 Cordis 执行、会话隔离、取消及实例清理，只依赖通用能力。Agents 选择角色和插件，保留独立的 Deep Agents 路径。故事运行通过 Harness 的 Agent 契约使用导演，实例由可信调用方提供。

应用可依赖能力包，包不得依赖应用。工作区直接依赖在消费方声明，类型与运行时导入使用目标包显式公开的入口。禁止跨包相对路径、内部路径和循环。根类型检查从源码解析，子包产物按依赖顺序构建。依赖检查按最近清单区分宿主和嵌套插件，覆盖所有工作区的 TypeScript 生产及测试源码。公开边界和生产依赖方向由[依赖检查](../scripts/check-dependencies.mjs)验证。

| 调用方 | 依赖边界 |
| --- | --- |
| Web | 只从 Contracts 引用通信类型，通过 HTTP 操作工作台。浏览器资源和页面路由由 Web 管理。 |
| Server、CLI、示例 | 分别负责协议、命令和独立运行装配。使用 Workbench 及所需的公开能力，不互相导入。 |
| Workbench | 装配 Agents、业务包和基础能力，只借用 Contracts 的共享视图类型。不得依赖应用、浏览器或 HTTP 路由。 |
| Agents | 调用 Harness、独立插件、提示词和业务包。角色专属实现随角色维护，领域内复用放在该领域，跨领域复用放在包内共享目录。 |
| World Init、Story Workflow、Novel Writing | 业务包持有执行、持久化与恢复规则。写作读取世界和故事产物，故事使用框架契约。三个包可直接使用独立资料插件，禁止依赖 Agents 主包、Workbench 和应用。 |
| Harness 与独立插件 | 通用能力不加载小说实现。插件之间通过声明的独立入口协作，不回读宿主。资料与提示词各自维护，禁止反向导入角色装配。 |
| Util、Config、LLM、Contracts | Util、Config 和 Contracts 无其他工作区依赖。LLM 只使用 Util。Contracts 只提供类型声明。 |

[通用插件](../packages/harness/plugins/AGENTS.md)通过各自的包入口提供会话、提示词、工具、执行循环及 Skill 服务。宿主注册表负责选择和装配，插件不加载领域预设。Session 事件与业务恢复记录各自维护。

文件与进程能力按需装配。[文件包](../packages/harness/plugins/fs/AGENTS.md)与[沙箱策略](../packages/harness/plugins/sandbox/AGENTS.md)分别管理访问和授权，搜索通过[受管子进程](../packages/harness/plugins/subprocess/AGENTS.md)运行，宿主负责取消及关闭。

[SubAgent 插件](../packages/harness/plugins/subagent/AGENTS.md)提供进程内驱动和委派工具。Spawn 创建独立实例，Fork 传递已结束轮次快照，Persistent 按可信绑定恢复。宿主控制身份、授权和会话，插件负责各自运行的取消和释放。

[独立领域提示词](../packages/agents/prompts/AGENTS.md)按原有插件 ID 由角色预设装配。通用 SystemPrompt 只管理片段注册和渲染。

## 新版 Web 代码归属与隔离

新版的[应用入口](../apps/web/src/app/App.tsx)按深链解析目标，[工作台外壳](../apps/web/src/shell/Workbench.tsx)组织空间与标签。页面接入现有导航，按数据根、窗口、世界和空间隔离本地上下文。恢复记录和任务链接只能用于定位。打开目标时通过服务端重新核对对象归属，切换目录后不得把旧请求结果或未保存内容应用到新目录。地址和恢复边界见 [Web 说明](../apps/web/README.md)。

Web 是浏览器应用入口，页面及其组装归 `apps/web`。星图 `universe` 位于 `apps/web/src/capabilities/` 下，后续编辑器 `editor` 沿用此归属。只有 Web 一个消费方时，应用内模块可避免额外的构建和包维护成本。出现实际跨应用复用或独立发布需求时，再评审是否提取到 `packages/`。提取后的包禁止反向依赖应用。

新旧版仅在开发、迁移与验收期间临时共存。旧版保留在 `apps/web-legacy/` 并冻结，仅作历史参考。新版在 `apps/web/` 独立重建。两版独立构建，正式服务启动时择一加载，同一数据根仅允许一个写入方。新版验收稳定后移除旧版源码及过渡配置。

新版按已确认需求验收，自身深链须可用。旧 API、路由与交互不构成兼容或验收要求。既有能力和测试按[项目协作规则](../AGENTS.md)评估，真实创作数据始终受保护。模块接口见[新版执行规则](../apps/web/AGENTS.md#新版执行规则)，迁移、存储和授权目标见[工作台技术设计](plans/web-workbench-technical-design.md)。

## 构建和验证

Node 应用、样例与库分别构建到自己的 `dist/`，新版和旧版浏览器各自独立构建，见[Web 说明](../apps/web/README.md)。按[测试文件组织](../AGENTS.md#测试文件组织)确定范围，[测试脚本](../scripts/tests.mjs)按最近工作区把 Node TypeScript 测试编译到对应的 `.test-dist/`，并将 Node 产物及脚本、Vitest 和 Playwright 各自发现的文件与源码清单核对后分组执行。依赖真实模型的手工入口与正式产物验证单独运行。运行命令见[项目说明](../README.md)。

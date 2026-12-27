# Fly Novel 第一阶段整体架构与代码布局迁移计划

**总体方案、A～D 和测试分级规则已确认，执行情况见[进度记录](platform-architecture-refactoring-progress.md)和[用例对照表](platform-architecture-refactoring-tests.tsv)。** 本计划细化[后续开发计划](../development-plan.md)的第一阶段。分析基点为 `feature/agent-workbench` 分支的 `d0ee6b5`。下文的 M1 至 M9 都属于第一阶段，按顺序执行。现行结构见[项目目录架构](../architecture.md)。

按三个应用组织入口，保留三个业务模块和全部 42 个现有子包。先拆开通用执行框架与领域注册，再让业务模块提供公开入口，最后把现有应用服务归入工作台，切换 HTTP、终端和浏览器入口。以“同一本小说准备批次、确认、创作、编辑、送评、重开”为贯穿验收场景。

## 1. 已确认的架构决策

| 决策 | 已确认方案 | 理由及影响 |
| --- | --- | --- |
| A. 目标树增加 `packages/util/` | 保留独立的 `@fly-novel/util` | LLM、文件后端、人物存储与世界协调共用它。并入 Harness 会让底层包反向依赖框架。保持进程内路径协调只有一个注册表。 |
| B. 如何在目标树中保留现有插件 | 在 Harness 和 Agents 下分别保留独立工作区子包。七个资料包放在 `packages/agents/plugins/`，不依赖外层 Agents 包 | 保留原包名、依赖、入口和构建边界。世界初始化等直接依赖所用资料包，避免先加载所有 Agent。 |
| C. 故事导演工具归属 | 与故事任务执行、回执恢复直接耦合的五个工具留在 Story Workflow。导演实例、场景工具和专用委派归 Agents | 故事运行时直接构造这五个工具。全移到 Agents 会引入反向依赖，或迫使本阶段新增工具工厂接口。保持现有绑定和恢复顺序。 |
| D. 统一操作和任务的范围 | Workbench 汇集现有可信入口、后台操作及状态查询，Server 保留 HTTP 和跳转链接。先不统一重写三类任务协议 | 世界任务、故事批次、章节确认各有恢复证据。保留现有操作签名与轮询方式，统一指令和协同控制留给总计划第三阶段。 |

本阶段只迁移和整理已有实现，不开发 MCP、WebSocket、工作台控制、外部会话绑定、人工接管或新的任务数据库，不重做前端界面及故事调度。保留业务已有的 Session 身份、绑定和恢复机制。

测试位置遵循项目级[测试文件组织](../../AGENTS.md#测试文件组织)规范。第 5.2 节说明测试迁移和验收，M1 先补齐各层级的编译、发现与构建隔离，再随模块迁移测试。

## 2. 现状与基线

### 2.1 可复查的起点

首次检查 `git status --short --branch` 时工作区干净。Node.js 为 `v24.20.0`，pnpm 为 `12.4.1`。首次自动补齐依赖受网络限制，按原锁文件执行 `pnpm install --frozen-lockfile` 成功，未改动受跟踪配置。以下是本次规划取得的本机基线。

| 已执行的检查 | 结果 | 适用范围 |
| --- | --- | --- |
| `pnpm run typecheck` | 通过 | 根 TypeScript 配置覆盖 Node 源码及测试，浏览器单独编译 |
| `pnpm run build` | 通过 | 递归构建工作区子包，再编译根应用 |
| `pnpm run build:web` | 通过 | 浏览器 TypeScript、两个 HTML 入口和样式复制 |
| `pnpm run test` | 737 项，716 通过，21 跳过，0 失败，0 取消 | 默认测试入口。跳过项不计为通过 |
| 构建后执行 `node --test src/story-workflow/tests/story-workflow-release.cjs` | 1 项通过 | 固定模型替身验证正式产物从审阅、两场演绎、中断恢复到下一轮 |

本次未开启真实模型专项，未进行浏览器交互验收。现有子包可能保留上次构建产物，以上结果不证明全新检出可构建。实施前在同分支核对 HEAD、差异、未跟踪文件和依赖，用隔离的干净源码副本复核依赖安装、无产物类型检查和上述基线，记录跳过项名称、原因及环境。若基点变化，更新清单并先区分既有失败和迁移回归。保留用户未完成修改，不自动清理工作区。

### 2.2 当前代码及实际依赖

按 [workspace 清单](../../pnpm-workspace.yaml)、各包清单、生产源码和测试导入交叉核对。按 `git ls-files '*/package.json'` 计 42 个子包，加根项目共 43 个项目。清单中的 `src/harness` 没有对应子包。浏览器有自己的编译配置，尚无包清单。根项目的 [脚本](../../package.json) 同时承担构建、服务、命令行、调试、样例及测试。

| 所属代码 | 已有能力 | 迁移要解决的问题 |
| --- | --- | --- |
| [Agents](../../packages/agents/README.md)、[插件目录](../../packages/agents/src/plugins/AGENTS.md) | Cordis 实例、注册表、Factory、Manager、Loop、Session、工具、子 Agent、小说角色和 Deep Agents 写作入口 | [bootstrap](../../packages/agents/src/bootstrap.ts) 直接列出 14 个预设，[注册清单](../../packages/agents/src/plugins/index.ts) 混合通用与角色插件，[AgentRole](../../packages/harness/src/core/contracts/agent.ts) 写入领域角色。直接移动整个 core 会把领域依赖带进 Harness |
| [应用装配](../../apps/README.md)、[Agent 创建入口](../../packages/agents/src/AGENTS.md)、[具体工具](../../packages/agents/TOOLS.md) | 实例创建、授权、工具注册、模型装配、业务流程、命令行和样例 | `src/tools` 与独立包 `@fly-novel/tools` 职责不同。领域装配散在三处，多处从相邻业务目录取内部类型或实现 |
| [世界初始化](../../packages/world-init/README.md) | 工作区、资料目录、共享存储、讨论、影响检查、审阅、发布、发现与交付 | 缺少统一包入口。应用直接使用 `workspace/`、`storage/`、`impact/`、`recovery/`。确认和发布仅能由可信调用方执行 |
| [故事运行](../../packages/story-workflow/README.md) | 故事与场景管理器、执行权、分批推进、审阅、恢复、结算和回报 | [故事导演运行](../../packages/story-workflow/src/story-runtime/story-director-runtime.ts)与[任务会话](../../packages/story-workflow/src/story-runtime/story-task-session.ts)从 Agents 导入 `Agent` 类型。反向的[导演装配](../../packages/agents/src/story/story-director/runtime.ts)依赖故事会话，[场景装配](../../packages/agents/src/story/scene-director/runtime.ts)依赖工具恢复。合包前须消除反向类型依赖 |
| [小说创作](../../packages/novel-writing/ARCHITECTURE.md)、[小说工作台](../../packages/workbench/src/novel/novel-workbench.ts) | 工作区、书名、简介、章节、评估、批次与版本检查。已有 `NovelOperations` | [工作区](../../packages/novel-writing/src/workspace.ts)读取世界交付和正式结算。流程、写作工具、操作 Agent 与 Web/CLI 需要继续共用这套能力 |
| [Web 服务](../../apps/server/src/AGENTS.md)、[浏览器](../../apps/web/README.md) | 本机 HTTP、世界绑定、数据根切换、任务中心、章节创作和编辑 | [服务器入口](../../apps/server/src/index.ts)同时管理请求和工作区生命周期。[任务索引](../../apps/server/src/tasks.ts)同时判断业务状态和拼接 URL。两端重复定义部分通信类型 |
| [配置](../../packages/config/README.md)、[LLM](../../packages/llm/README.md)、[公共工具](../../packages/util/README.md) | 本机凭据与配置、适配器路由、通用函数和进程内目录协调 | `APP_HOME` 由当前工作目录确定。模型工厂在应用层。切换启动目录会改变配置、数据和授权根。文件后端与业务存储须加载同一份协调模块 |

业务数据流与源码依赖分别核对。世界交付快照供故事应用选择并保存副本，小说工作区只读绑定指定交付及故事运行目录。故事正式回报与所引用的场景结算才是写作素材依据。故事业务自身无须为这个顺序引入世界初始化调度依赖。

### 2.3 工作分类

- **迁移已有能力**。保留所有独立包、插件与预设标识、提示词正文、工具名和参数、三个业务流程、浏览器页面、CLI 参数、样例、调试及测试。
- **调整已有能力**。拆注册清单，收束跨目录导入，区分工作台操作和 HTTP 适配，合并重复通信类型，更新路径、依赖声明与脚本。仅迁移需要的接口。
- **新增架构支持**。为已有代码建立缺少的工作区包、显式导出和依赖检查，补迁移特有的验收。没有新业务状态、持久化版本、运行协议或旧目录转发层。

## 3. 推荐布局与依赖

### 3.1 完成后的目录

以下为目标路径。括号内表示同级项，独立插件全表见第 4 节。新应用和新能力包使用各自的 `package.json`、`src/` 和必要的 TypeScript 配置。保留已有独立库相对包根的源码布局，避免为统一外观再移动一次。测试按第 5.2 节归属，随实际用例建立。各目录结构说明和模块 README 与代码同行。

```text
fly_novel/
├── apps/
│   ├── web/
│   │   ├── index.html、workspace.html、copy-assets.mjs、tsconfig.json
│   │   └── src/ (app、api、pages/platform、pages/world、pages/novel)
│   ├── server/src/ (index.ts、config.ts、world-api.ts、tasks.ts)
│   └── cli/src/ (novel-workbench-cli.ts、credentials-cli.ts、init-encryption-key.ts、debug/)
├── packages/
│   ├── util/                         # 保留独立基础包
│   ├── llm/ (adapters/)
│   ├── config/src/                   # 配置、凭据及本机路径
│   ├── contracts/src/                # 已共享的 HTTP 类型
│   ├── harness/
│   │   ├── src/ (core、runtime、plugins、generic-subagent、tools)
│   │   └── plugins/                  # 27 个独立包，含 fs、sandbox、subprocess、subagent 各组
│   ├── agents/
│   │   ├── src/
│   │   │   ├── bootstrap.ts、index.ts
│   │   │   ├── world/ (world-initialization、world-basics、character-creator、history、
│   │   │   │          map、organization、initial-situation、world-development、world-specific、shared)
│   │   │   ├── story/ (story-director、scene-director、character、shared)
│   │   │   ├── writing/ (writer、chapter-evaluator、novel-operator、shared)
│   │   │   └── shared/ (runtime、model、tools)
│   │   ├── plugins/                  # 7 个独立资料包
│   │   ├── prompts/                  # 5 个独立提示词包
│   │   ├── skills/fantasy-world-planning/SKILL.md
│   │   ├── tests/                    # Agents 包级集成测试及包级共享夹具
│   │   └── AGENTS.md、README.md、package.json、tsconfig.json、tsconfig.build.json
│   ├── world-init/src/ (workspace、storage、discussion、impact、recovery)
│   ├── story-workflow/src/
│   │   ├── story-workflow-manager、story-runtime、story-execution
│   │   ├── scene-runtime-manager、scene-runtime、scene-execution
│   │   └── records、run
│   ├── novel-writing/src/ (workspace.ts、title、synopsis、chapter、创建与批次流程)
│   └── workbench/src/ (world、story、novel、storage、tasks.ts)
├── examples/src/                     # 现有的三个可运行样例
├── scripts/                          # 工作区依赖检查和测试发现
├── tests/                            # 按需建立，仅在有跨应用端到端测试时使用
├── docs/ (plans、modules、workflows、cookbook、decisions、history、imgs)
├── artifacts/
├── .agents/
├── .fly-novel/
├── AGENTS.md、README.md、CHANGELOG.md、LICENSE、.gitignore
├── package.json、pnpm-workspace.yaml、pnpm-lock.yaml
└── tsconfig.json                     # 根源码检查，构建和测试配置按实际编译单元归属
```

`examples/` 作为一个私有样例工作区管理，复用正式入口。脚本只承担工程任务。根目录最终没有 `src/`、`clients/` 或指向旧位置的链接。用户数据、配置样例和历史产物留在原位。

### 3.2 依赖方向

实线从调用方指向所依赖的包，包含类型依赖。虚线表示 HTTP。图中插件按组聚合，只画主要依赖，组内依赖按各包清单保留。独立子包与所在目录的外层包分别建图。

```mermaid
flowchart TD
    Web["apps/web"] -. HTTP .-> Server["apps/server"]
    Web --> DTO["contracts"]
    Server --> DTO
    Server --> WB["workbench"]
    Server --> Config["config"]
    CLI["apps/cli"] --> WB
    CLI --> Config
    CLI --> Agents["agents"]
    Examples["examples"] --> WB
    Examples --> Agents
    Server -->|"供应商清单"| Agents
    WB --> Agents
    WB --> H
    WB --> World["world-init"]
    WB --> Story["story-workflow"]
    WB --> Novel["novel-writing"]
    Agents --> World
    Agents --> Story
    Agents --> Novel
    Agents --> Config
    Agents --> H["harness"]
    Agents --> Prompts["5 个专属提示词包"]
    Agents --> Materials["7 个资料包"]
    Novel --> World
    Novel --> Story
    Novel --> Materials
    World --> Materials
    Story --> Materials
    Story -->|"Agent 类型"| H
    H --> Plugins["通用插件与工具包"]
    Prompts --> Plugins
    Materials --> Plugins
    World --> Plugins
    Story --> Plugins
    Novel --> Plugins
    Plugins --> LLM["llm"]
    Story --> LLM
    WB --> LLM
    Agents --> LLM
    LLM --> Util["util"]
    Plugins --> Util
    Materials --> Util
    World --> Util
```

- **Harness** 提供 Agent 句柄、注册表、生命周期、通用预设和插件。它与通用插件均不得导入领域包、配置文件、工作台或应用。插件按原有依赖装配，不默认授予文件、子进程或模型权限。LLM 保持独立，配置不依赖 Agent。
- **Agents** 组合预设、提示词、通用插件和限定任务的工具，接受可信目录、授权及业务接口。使用三类业务包公开能力，禁止导入 Workbench。[CLI](../../apps/cli/src/novel-workbench-cli.ts) 将工作台返回的 `NovelOperations` 传给 [runNovelOperator](../../packages/agents/src/writing/novel-operator/runtime.ts)，接口声明仍归 [novel-writing](../../packages/novel-writing/src/types.ts)。
- **三个业务包** 分别拥有世界成果与交付、演绎与回报、小说与章节。继续使用调用方提供的导演、模型及写作回调。业务包不依赖具体 Agent 预设或应用。保留对所需资料包、工具定义、Session 和文件能力的直接依赖。
- **Workbench** 对可信调用方提供世界、故事、小说和受管工作区的现有操作。管理已打开的服务、当前任务、取消与关闭，恢复依据归原业务模块。读取和变更均用已绑定的业务身份，禁止把路由或浏览器状态作为业务依据。应用控制启动参数和进程生命周期。跨包错误保持同一构造函数，调用方通过公开入口取得，保留冲突及失败映射。
- **Contracts** 只含浏览器与服务器确实共同使用的通信类型。浏览器通过 HTTP 访问服务，只对 Contracts 使用类型导入。保留现有运行时请求和响应校验。服务端在输出边界按契约检查字段，工作台不依赖页面、DOM、Node HTTP 对象或路由。
- 后续外部 Agent 可经独立适配调用获得授权的工作台操作。页面状态、控制权与业务完成状态分开。第一阶段不创建适配包、占位接口或新的授权通道。

### 3.3 章节创作如何经过这些边界

1. 浏览器沿用 [批次请求](../../apps/web-legacy/src/api/novel-batches.ts)，Server 在 [HTTP 入口](../../apps/server/src/world-api.ts) 校验来源、业务 ID 和输入。CLI 继续由可信调用方指定工作区。工作台核对绑定、写权限和当前操作。
2. [批次服务](../../packages/workbench/src/novel/novels/batches.ts) 与终端调用同一套小说操作。准备、确认、推进和超时补选仍由[章节流程](../../packages/novel-writing/src/create-chapters.ts)判断。工作台组合写作与评估回调，Agents 通过 Harness 运行，稿件发布仍由原章节存储完成。
3. 用户停止时沿现有取消信号结束当前执行，页面关闭只结束查询。重开时按批次 ID、确认记录和已发布目录恢复，任务中心重算展示。手动保存按原摘要检查冲突，重新送评只接受对应版本的结果。

### 3.4 四类调用的界线

| 类别 | 归属与调用方式 | 迁移验收 |
| --- | --- | --- |
| 通用工具 | `@fly-novel/tools` 定义与执行工具，`tool-fs`、`tool-fs-search`、`tool-skill`、`tool-subagent` 等按现有方式注册 | 区分独立的 `read_file` 和文件插件的 `read`。同实例重复注册被拒绝，撤销、取消、授权范围和工具结果不变 |
| 领域 Agent 工具 | Agents 的目录、专用委派、场景、章节提交与评估工具，资料包自己的读写工具，以及故事任务内部绑定的决定工具 | 模型不能指定宿主根、替代身份或取得审阅发布权限。评估子 Agent 仍按章节任务单独注册 |
| 业务操作 | Workbench 复用现有工作区服务和 `NovelOperations`，业务校验在各业务包执行 | Web 与 CLI 对相同输入使用同一业务实现。只读绑定、提交条件、版本冲突和持久化结果一致 |
| 外部 Agent 工具 | 后续阶段通过授权适配选取业务操作 | 本阶段不新增外部工具，不直接对外暴露内部工具注册表或文件访问能力 |

## 4. 文件与独立包迁移对照

表中省略 `@fly-novel/` 前缀。每行按源路径匹配，具体文件优先于目录规则。目录内未单列的实现、类型、资源、许可证和维护说明随所属能力迁移。测试及夹具按第 5.2 节单独判定。每次移动同时更新导入和调用方，不让新旧入口并行执行。

### 4.1 核对全部 42 个现有子包

按包清单的 `name` 对账。若清单或工作树变化，先重跑第 2 节的枚举并更新下表。原包保留私有属性、名称、独立声明及构建输出，不随父包再次编译。

| 原目录 | 目标目录 | 数量和原包名 |
| --- | --- | --- |
| `src/util`、`src/llm`、`src/agents` 的包清单与各自公共入口 | `packages/util`、`packages/llm`、`packages/agents` | 3 个，`util`、`llm`、`agents`。Agents 内容按下表拆分 |
| `src/agents/plugins/{loop,session,session-persistence,system-prompt,tools,skill,skill-filesystem,tool-skill}` | `packages/harness/plugins/` 下保留原目录名 | 8 个，`agent-loop`、`session`、`session-persistence`、`system-prompt`、`tools`、`skill`、`skill-filesystem`、`tool-skill` |
| `src/tools/skill` | `packages/harness/plugins/skill-tool-core` | 1 个，`skill-tool-core`，仍由 `tool-skill` 调用 |
| `src/agents/plugins/fs/*` | `packages/harness/plugins/fs/*` | 7 个，`fs`、`fs-local`、`fs-patch`、`fs-observation-policy`、`fs-sandbox`、`tool-fs`、`tool-fs-search` |
| `src/agents/plugins/sandbox/*`、`subprocess/*` | `packages/harness/plugins/` 下保留两组 | 5 个，`sandbox`、`sandbox-policy`、`subprocess`、`subprocess-local`、`timeout` |
| `src/agents/plugins/subagent/*` | `packages/harness/plugins/subagent/*` | 6 个，`subagent`、`subagent-in-process-driver`、`subagent-spawn-in-process`、`subagent-fork-in-process`、`subagent-persistent-in-process`、`tool-subagent` |
| `src/agents/plugins/` 下七个资料包 | `packages/agents/plugins/<原目录名>` | 7 个，`character`、`map`、`organization`、`history`、`initial-situation`、`world-development`、`world-specific` |
| `src/agents/<角色>/plugins/system-prompt` | `packages/agents/prompts/<包名去前缀>` | 5 个，`character-system-prompt`、`character-creator-system-prompt`、`director-system-prompt`、`world-basics-system-prompt`、`world-initialization-system-prompt`。最后一项原角色目录为 `world-initialization-main-agent` |

资料包继续共同维护各自的格式、存储、查询和模型工具。它们可以依赖通用插件，禁止依赖 `@fly-novel/agents`、业务编排或父目录源码。地图委派继续使用 `@fly-novel/map` 已有实现。保留文件系统、沙箱、子进程包中的 LICENSE 和 [Tools 上游来源与许可证](../../packages/harness/plugins/tools/README.md)，一并核对固定版本及本地修改说明。

### 4.2 通用框架与领域注册

| 原位置 | 目标位置及处理 |
| --- | --- |
| `src/agents/core/{agent,preset,contracts,index}` 与 `runtime/{agent-factory,agent-manager,subagent-in-process-creator}.ts` | `packages/harness/src/{core,runtime}`。通用框架透传角色标识，具体角色联合和预设取值约束归 Agents。保留现有身份、参数复制和插件绑定检查 |
| `src/agents/core/bootstrap.ts`、`plugins/index.ts`、`index.ts` | 在 Harness 提取通用框架创建与插件定义。Agents 的 `src/bootstrap.ts` 组合原有内置清单，保留 `bootstrapAgents()`、原注册顺序、依赖校验和失败清理。通用符号调用方直接改用 Harness 或原插件包，去掉跨包中转导出。预设中的领域角色约束仍由 Agents 校验 |
| `src/agents/generic-subagent/`、`plugins/{llm,memory,session-persistence-jsonl}`、`src/tools/filesystem/read-file.ts` | `packages/harness/src/{generic-subagent,plugins,tools}`。这些原来没有独立清单，不另建包。保持 JSONL 后端显式装配 |
| `src/config/` | `packages/config/src/`。本机设置、凭据存储和解密函数仍在配置包，LLM 不读取配置 |
| `src/story-workflow/story-execution/tools/` | `packages/story-workflow/src/story-execution/tools/`。保留规划、决定、运行场景、回报和评估五项绑定，故事运行时构造工具，Agents 只接收并注册 |

#### 4.2.1 单个 Agent 的组织方式

一个 Agent 是 `@fly-novel/agents` 包内的能力模块。预设、实例创建与释放、提示词、工具和专属插件优先跟随其所有者。以[场景导演装配](../../packages/agents/src/story/scene-director/runtime.ts)为例，按现有代码可以形成以下结构。

```text
packages/agents/src/story/scene-director/
├── index.ts                    # 选取调用方需要的绑定和类型
├── preset.ts                   # 原 scene-director 预设
├── runtime.ts                  # 场景导演创建、交互、续场、恢复装配和释放
├── system-prompt.ts            # 内联职责提示词及注册定义
├── tests/                      # 有场景导演专属用例时建立
└── tools/
    ├── call-scene-character.ts
    ├── plan-scene-continuation.ts
    └── request-scene-assistance.ts
```

类型复杂或有多个消费者时再分出 `types.ts`。单个提示词可直接保留文件。只有实际存在多项专属实现、资源或需要说明的独立使用约定时，才增加 `prompts/`、`plugins/`、`skills/` 或 README。已独立的包遵循 4.1，不复制一份到角色目录。目录名改变不修改预设 ID、工具名、插件 ID、持久身份或提示词正文。

#### 4.2.2 按领域核对角色与装配

下表目标相对 `packages/agents/src/`。左列源码来自[原角色包](../../packages/agents/src/AGENTS.md)，装配文件相对 [src/app/agents](../../packages/agents/src/AGENTS.md)。保留预设文件，创建函数通常落在角色的 `runtime.ts`。表中工具路径相对 [src/tools](../../packages/agents/TOOLS.md)。

| 原角色目录或动态角色 | 原装配文件 | 目标模块 | 随迁内容和边界 |
| --- | --- | --- | --- |
| `world-initialization-main-agent/` | `world-initialization.ts` | `world/world-initialization/` | 三个创建入口、子 Agent 绑定、`world-initialization-workspace.ts`、`world-initialization-workspace-prompt.ts`、`world-initialization-skill.ts`。保留工作区校验供受管世界使用 |
| 主 Agent 的讨论模式 | `discussion-subagent.ts`、`discussion-tools.ts`、`impact-tools.ts` | `world/world-initialization/` 内的讨论装配及 `tools/` | [只读子 Agent](../../packages/agents/src/world/world-initialization/discussion-subagent.ts)按传入预设派生，只在该模式注册受限工具。主、子共用影响工具，确认与发布不开放给模型 |
| `world-basics/` | `world-basics.ts` | `world/world-basics/` | 基础信息保存工具、目录绑定与独立创建 |
| `character-creator/` | `character-creator.ts` | `world/character-creator/` | 人物设定、关系与受控资料工具装配。人物扮演单独归故事领域 |
| `map-agent/` | `map-agent.ts` | `world/map/` | 地图预设、内联提示词与创建入口。地图委派沿用独立地图包 |
| `organization-agent/` | `organization-agent.ts` | `world/organization/` | 组织提示词、成员关系与引用核验装配 |
| `history-agent/` | `history-agent.ts` | `world/history/` | 历史提示词、事件工具与受限引用装配 |
| `initial-situation-agent/` | `initial-situation-agent.ts` | `world/initial-situation/` | 局势提示词、初始化及目录绑定 |
| `world-development-agent/` | `world-development-agent.ts` | `world/world-development/` | 发展规划提示词及已有读写工具装配 |
| `world-specific-agent/` | `world-specific-agent.ts` | `world/world-specific/` | 世界专有内容提示词及引用工具装配 |
| `director/` | `director.ts`、`story-director.ts` | `story/story-director/` | 基础创建和故事任务装配分文件保留，复用 `director-agent`。保留 `openStoryDirectors`、`storySessionStorage` 和按需带工具的预设 |
| `scene-director/` | `scene-director.ts` | `story/scene-director/` | 见 4.2.1，三个工具来自 `scene/`。原调用恢复、业务回执和结算仍由故事包核对 |
| `character/` | `character.ts` | `story/character/` | `plugins.ts`、`example-memory-plugin.ts`、独立创建和按场绑定，以及 `subagent-character/delegate-character.ts`。不新增默认注册 |
| `writer/` | `writer.ts` | `writing/writer/` | 保留 `writer-agent.ts`、`system-prompt.ts` 和 `system-prompt-plugin.ts`。专属工具取 `novel-writing/read-workspace.ts` 与四个 `submit-*.ts`，保持单次提交与评估约束 |
| `chapter-evaluator/index.ts` | `chapter-evaluator.ts` | `writing/chapter-evaluator/` | 预设与提示词插件、`configureChapterEvaluator`、`reviewSavedDraft` 和 `subagent-chapter-evaluator/evaluate-chapter.ts`。写作方为当前任务注册委派工具，手动送评沿用独立会话 |
| 动态 `novel-operator` | `novel-operator.ts` | `writing/novel-operator/` | [操作 Agent](../../packages/agents/src/writing/novel-operator/runtime.ts)沿用通用子 Agent 派生逻辑、身份提示词和 `novel-writing/{create-novel,create-chapters,read-novel}.ts`。只接收已绑定的 `NovelOperations`，不导入 Workbench |

[写作应用](../../packages/workbench/src/novel/novel-writing.ts)也包含角色代码。M6 将 `runWriterTask`、书名、简介、风格候选和章节的任务指令、输入组装与专属工具绑定迁到 `writing/writer/`。调用方通过已有写作回调传入授权读取器、素材、提交函数和取消信号。工作区选择、`bindChapterReader` 的读取限制与批次编排在 M7 归 Workbench，稿件校验、保存和恢复留在 Novel Writing。按迁移前固定输入比对模型消息和工具列表。

#### 4.2.3 按调用者划分共享能力

| 目标位置 | 源码与实际复用关系 |
| --- | --- |
| `world/shared/` | `src/app/agents/world-initialization-draft-fs.ts` 与 `src/tools/catalog/catalog-tools.ts` 服务主 Agent 和多个世界专业 Agent。登记、存储与世界权限仍由 World Init 管理 |
| `story/shared/` | `src/app/agents/agent-output.ts` 由故事导演、场景导演和角色使用，保留订阅及注销 |
| `writing/shared/` | `src/app/agents/run-agent-turn.ts` 由写作任务、章节评估和小说操作复用。只转发取消信号并移除监听，实例仍由创建方释放 |
| `shared/runtime/` | `src/app/agents/loop-options.ts` 同时服务世界与场景导演。保留 `src/agents/core/{base-agent,base-memory}.ts` 和 `src/agents/runtime/{agent-runtime,run-deep-agent}.ts`。Deep Agents 写作使用 `WriterAgent → BaseAgent`，Cordis 写作使用 `createWriterAgent`，共用同一写作提示词。未被当前入口引用的辅助代码随迁，不新增调用或导出 |
| `shared/model/` | `src/app/{call-llm,llm-adapters,chat-openai-model}.ts`。本机模型加载复用于角色、写作、工作台及样例。`@fly-novel/agents/model` 直接指向定义 `loadConfiguredAdapter` 的模块，供应商列表经明确命名导出提供。保留原模型辅助文件，不自动启用 |
| `shared/tools/` | [世界主 Agent](../../packages/agents/src/world/world-initialization/runtime.ts)和场景导演都注册七个专用委派工具。迁入 `src/tools/subagent-character/delegate-character-creator.ts` 和 `subagent-{world-basics,organization,history,initial-situation,world-development,world-specific}/delegate-*.ts`。保留各自 schema 和父身份校验，地图委派仍从 `@fly-novel/map` 取用 |
| 包根 `skills/` | `src/agents/world-initialization-main-agent/skills/` 原样迁移。两个装配点、工作区越界测试、Skill 测试和调试说明同时切换。保持显式读取根，普通文件工具不因此扩大授权 |

原 `src/app/agents/index.ts`、`src/tools/index.ts`、`src/tools/novel-writing/index.ts` 和 `src/tools/subagent-chapter-evaluator/index.ts` 按消费者分流。领域内部从对应角色入口取用，包外只从显式导出取用，世界存储引用解析器改由 World Init 提供。删除无调用方的聚合入口，避免同包代码经包根绕回自身。

### 4.3 业务包和可信工作台

| 原位置 | 目标位置及公开边界 |
| --- | --- |
| `src/world-init/` | `packages/world-init/src/`，保留五组业务目录。按消费者显式导出工作区校验和占用、目录、存储装配、讨论、影响、审阅发布、恢复和交付能力。直接复用 `readDeliveredWorld`、`readDeliveredWorldSnapshot` 及现有绑定指纹函数 |
| `src/story-workflow/` | `packages/story-workflow/src/`，保留八组目录。两个运行文件的 `Agent` 类型改取 Harness。用现有 `index.ts` 和按需命名导出满足导演会话与恢复、查询、场景视图、运行文件读写。禁止从包外导入内部文件 |
| `src/novel-writing/` | `packages/novel-writing/src/`。保留工作区、题目、简介、单次提交、章节存储、评估和批次。通过包入口提供已被使用的提交接口和 `parseChapterEvaluation` 等能力，维持 `types.ts` 与显式导出约定 |
| `src/app/world-initialization-{entry,workflow,layout,progress,resume}.ts`、`world-review.ts` | `packages/workbench/src/world/`，保留 `openWorldInitializationWorkflow` 的可信资源装配与阶段约束。进度观察供 Web 和样例复用，终端打印留给样例 |
| `src/app/story-workflow.ts` | `packages/workbench/src/story/`，保留绑定导演后的 `createStoryPlan`、`openStoryExecution`、独立场景和任务入口。调用方区分工作台装配与底层同名函数 |
| `src/app/{novel-writing,novel-workbench}.ts` | 按 4.2.2 分出写作任务后，其余编排归 `packages/workbench/src/novel/`，保留 `openNovelWorkbench` 及写作、手动送评和版本核对装配。CLI、Web 与操作 Agent 共用已绑定操作 |
| `src/app/web/world-{storage,initialization,list,deliveries,resources}.ts` | `packages/workbench/src/world/`，复用受管世界、外部绑定、来源问题、资料投影与运行状态。将请求专用的解析留给 Server |
| `src/app/web/story-runs/`、`novels/` | 分别归 `packages/workbench/src/{story,novel}/`。保留 `WebStoryRuns`、`WebNovels`、`WebChapterBatches` 的执行和恢复逻辑，按调用需要调整导出。保留受管记录 schema、任务句柄、只读授权和来源绑定，HTTP 专用 schema 随路由移动 |
| `src/app/web/storage-settings.ts`、`index.ts` 中的工作区创建与释放 | `packages/workbench/src/storage/`。复用 `WebStorage`、三个服务的创建和关闭、目录检查及忙碌状态。Server 保留活动请求计数、切换期间拒绝请求和信号处理 |
| `src/app/web/tasks.ts` | `packages/workbench/src/tasks.ts` 复用状态筛选与逐来源容错，返回任务和定位所需业务标识。原 URL 构造、编码和按世界名及链接排序留在 `apps/server/src/tasks.ts`。保持 `GET /api/tasks` 顺序和问题提示 |
| `src/app/web/types.ts`、`novels/types.ts`、`story-runs/types.ts` 与 `clients/web/src/api/types.ts` | 对照实际 JSON 拆分。两端同构的世界摘要、列表、资料、交付摘要、任务等归 `packages/contracts/src/`。如 `WebTask` 与 `PlatformTask` 核对后只留一份传输定义。工作区路径、`sourcePath`、`ManagedWorld`、任务对象、存储 schema 归工作台，页面专用类型留在 Web |

**从 Web 服务分出平台操作时，以调用者需要的输入为界。**

| 边界 | 应承担的工作 | 验收条件 |
| --- | --- | --- |
| Workbench 与业务包 | 由可信绑定解析业务 ID、读写权限和来源关系。Workbench 管理任务、超时、取消、借用资源与状态聚合，实际校验和写入仍由所属业务包执行 | 不启动 HTTP 即可用固定模型调用同一工作台操作。拒绝只读写入、错误世界归属和过期版本。任务定位用业务标识与类别，无 `href` |
| Server 与 Workbench | Server 处理 Host、Origin、请求体、路由参数、状态码、响应裁剪与任务链接。业务输入 schema 可由工作台导出给 Server 校验。例如[故事运行类型](../../packages/workbench/src/story/story-runs/types.ts)中 `storyRunSchema` 继承 `createStoryRunSchema`，二者一起归工作台，避免工作台反向导入 HTTP 模块 | 比对成功和失败响应、任务链接与排序，不透出内部交付路径或密钥。保存冲突仍返回 409，切换期间业务请求仍返回 503 |
| Server 与资源生命周期 | Server 持有进程信号、活动请求和切换期间的请求拦截。Workbench 持有已打开的世界、演绎、小说服务和存储，按原有忙碌检查、切换和关闭顺序执行。谁创建谁关闭，借用者不关闭共享句柄 | 切换被拒绝或失败时核对实际生效根，切换成功后旧服务释放。停止时等待切换结果、后台取消和清理，不重复启动任务 |
| 浏览器与 Server | 路由导航、表单、倒计时、轮询、最近访问与页面状态归 Web。任务链接由 Server 按现有协议提供。浏览器根据返回的业务状态渲染 | 刷新可重读，停止轮询不取消业务。对比原始 API 响应与页面跳转，浏览器验证不被静态类型替代 |

沿用 [CLI 入口](../../apps/cli/src/novel-workbench-cli.ts) 与 Web 对同一组小说操作的调用，不新增通用命令总线、任务状态机或外部入口。

对已有深层导入逐个确定用途。例如[演绎工作区](../../packages/workbench/src/story/story-runs/index.ts)读取 `PlanStore`、`openStory`、`readStory` 和 `readSceneViews`，优先导出所需查询，若调用方只需一项读取就把该读取放回故事包。工作台多个模块使用的 `readRunFile` 和 `publishRunFile` 仍复用故事包实现及严格 JSON 校验，不复制到 Util。对[场景恢复](../../packages/story-workflow/src/scene-runtime-manager/scene-tool-recovery.ts)与故事会话清理错误也仅开放实际需要的符号，不使用通配符导出所有内部文件。

### 4.4 应用、样例和根文件

| 原位置 | 目标位置与保留项 |
| --- | --- |
| `clients/web/` | `apps/web/`，保持 HTML、CSS、路由、最近访问、API 校验、页面结构和静态文件名。更新 [copy-assets.mjs](../../apps/web-legacy/copy-assets.mjs) 与服务端白名单的对应关系 |
| `src/app/web/{index,config,world-api}.ts` | `apps/server/src/`，保留本机监听、启动参数、配置文件相对路径、Host 与同源校验、请求体限制、错误映射、静态资源和工作区切换。设置页继续调用 Config 和现有模型供应商注册表 |
| `src/app/{novel-workbench-cli,credentials-cli,init-encryption-key}.ts` | `apps/cli/src/`，保留原命令参数、退出状态、交互输入和中断处理。凭据与密钥命令独立启动，不隐式打开小说或初始化模型 |
| `src/app/{agent_harness,world-initialization-debug,world-initialization-files-debug}.ts` | `apps/cli/src/debug/`，保留三个调试入口和工具观察能力，按现有脚本显式启动 |
| `src/app/{writer-agent-example,world-initialization-full-example,story-workflow-real-example}.ts` | `examples/src/`，保留真实模型、样例输入、续跑参数及输出目录，沿用相同初始化和权限校验 |
| 基点 `src/*/tests/` 下的自动测试、手工脚本、CJS 产物测试及夹具 | 按 5.2 逐项确定目标层级，手工模型脚本保留独立入口，正式产物测试保持 CJS |
| 根清单、锁文件、三份根 TS 配置、各子包配置和忽略规则 | 按第 5 节逐步更新，旧根编译目标无消费者后移除。保留依赖版本、构建许可和本机文件忽略规则 |
| 根、`src/`、`clients/` 及各级 README 和 AGENTS | 按职责分配到应用、包和所在目录。同步[系统架构](../architecture.md)、[Web 架构](../modules/clients/web/ARCHITECTURE.md)、小说架构、模块文档、工作流和调试指南的有效引用。本计划内指向在用源码的链接也随迁移更新，原位置列保留基点路径。历史记录保留原文 |
| `docs/`、`artifacts/`、`.agents/`、`.fly-novel/`、根许可与变更日志 | 原位保留。历史产物中对旧构建路径的引用单独标识，不作为可运行入口或要求恢复已退役模块。实施时按重要决策补 Agent Note，记录影响与验证 |

## 5. 工程迁移和测试策略

### 5.1 工作区、导出与构建

1. 在 [pnpm 工作区](../../pnpm-workspace.yaml)分批登记 `apps/*`、`packages/*`、`examples`、`packages/harness/plugins/*`、`packages/harness/plugins/*/*`、`packages/agents/plugins/*`、`packages/agents/prompts/*`。只匹配已有清单，移走一组就删除旧登记，清除失效的 `src/harness`。保留 `allowBuilds` 中的 `better-sqlite3` 和 `koffi`。
2. 按直接使用者分配根依赖与开发依赖，工作区引用使用 `workspace:*`，在同一提交更新 [锁文件](../../pnpm-lock.yaml) 并以冻结安装复验。检查实际导入、类型扩展、动态加载和测试依赖。例如 [Session 清单](../../packages/harness/plugins/session/package.json) 仅声明 LLM，[会话实现](../../packages/harness/plugins/session/session.ts) 使用 Util，[插件](../../packages/harness/plugins/session/plugin.ts) 引用 Cordis 类型，迁移时补齐对应声明。根项目只保留工程和根级检查所需依赖。
3. 保留 CommonJS、NodeNext、ES2022、严格类型和 Cordis 动态加载。用 [根 tsconfig](../../tsconfig.json) 做免构建的源码及测试检查，移除单一 `rootDir: src` 限制，源码映射只指向显式公开入口。子包构建清空源码映射，收窄 `include` 到自身源码，生成本包 `dist/` 和声明。父包不编译插件、测试或其他包。检查 [Agents 构建配置](../../packages/agents/tsconfig.build.json) 等所有相对 `extends`、`paths` 和排除项。
4. 保留 [浏览器配置](../../apps/web-legacy/tsconfig.json) 的 ES2022 模块、Bundler、DOM 和 `types: []`。Contracts 使用平台无关类型，类型检查可解析源码，构建时先生成声明。Web 用 `import type` 消除运行时包引用，浏览器构建中不得出现 Node 内置模块、凭据实现或无法解析的裸包导入。
5. 保持根命令和参数透传。调整 `build:packages` 只构建库及插件，`build` 再按依赖构建 Node 应用及样例，`build:web` 单独生成 `apps/web/dist/`。禁止根递归调用自身或 Web 混入 Node 编译。切换期间基点的 `tsconfig.build.json` 只负责剩余旧代码，最后一个调用方迁出后再移除。清理只针对明确归属的生成目录。
6. `web` 从根目录启动 `apps/server` 的正式产物，静态目录按服务产物位置解析。所有 CLI、样例和调试脚本也从仓库根调用对应产物，保持原工作目录。同步 `credentials`、`init-encryption-key`、`novel-workbench`、`agent-harness-debug`、`world-initialization-debug`、`world-initialization-files-debug`、`writer-agent-example`、`world-initialization-full-example` 及所有 `test:*`。根清单中同名重复的 `world-initialization-files-debug` 只保留一条等效定义。
7. 在 `scripts/` 增加小型依赖检查，接入根检查入口。按最近的包清单判定归属，核对显式导出、直接依赖、跨包相对导入、循环和禁止方向，包含类型导入、再导出以及字面量动态加载。对嵌套插件单独判定。用反向导入、内部路径、缺失声明和循环样例验证拒绝路径。迁移中只对已迁移范围强制执行，收尾覆盖全部源码，测试依赖单独核查。

### 5.2 测试迁移与分级验收

#### 5.2.1 按验证范围确定归属

基点用 `git ls-files 'src/*/tests/*.test.ts'` 枚举到 205 个自动测试文件。原分布为 Agents 94、App 65、World Init 15、Tools 9、Story Workflow 8、LLM 4、Novel Writing 4、Config 3、Util 3。实施时按[根测试规范](../../AGENTS.md#测试文件组织)核对每个用例实际验证的行为，记录原文件、目标位置、用例名称和跳过条件。拆分混合文件时逐项核对断言，新增用例单列。下表路径均为迁移目标。

| 验证范围与现有用例 | 目标位置与处理 |
| --- | --- |
| 单个 Agent 或其他模块 | [写作 Agent 测试](../../packages/agents/src/writing/writer/tests/writer-agent.test.ts)随写作实现放入 `packages/agents/src/writing/writer/tests/`。只验证章节存储的用例放入 `packages/novel-writing/src/chapter/tests/` |
| 同一领域的多个模块 | [世界模块联调](../../packages/agents/src/world/tests/world-modules-integration.test.ts)中验证主 Agent 和多个专业 Agent 协作的用例放入 `packages/agents/src/world/tests/`。场景导演与角色的协作用例放入 `packages/agents/src/story/tests/`，涉及故事执行权和结算的断言按业务范围归属 |
| 包级集成 | [跨领域 Agent 装配](../../packages/agents/tests/agents.test.ts)归 `packages/agents/tests/`。世界、演绎、小说服务共同参与的工作区切换归 `packages/workbench/tests/` |
| 独立插件和宿主装配 | [Session 测试](../../packages/agents/tests/session.test.ts)中的事件与消息行为归 `packages/harness/plugins/session/tests/`，由 Harness 创建实例并验证服务隔离的用例归宿主集成层。Loop、文件、子进程、子 Agent 和资料插件同样区分插件自身行为与宿主组合 |
| 应用与跨应用端到端 | CLI 参数、HTTP 请求、浏览器交互分别跟随所测模块。只有实际贯穿多个应用的端到端用例才按需建立项目根 `tests/`。单独的工作台服务测试及人工走查不触发建目录 |

保留四个小说测试文件、故事测试和应用测试中的全部行为。覆盖内部记录和外层装配的混合用例按验证范围拆分，避免底层包为了测试依赖 Workbench。测试夹具和辅助代码按迁移后的使用方确定最近共享位置。核对 `agent-loop-fixtures.ts`、`workspace-fixture.ts`、`story-fixtures.ts`、`web-*-model.ts` 和文件样本，专用内容随用例移动，复用内容保留单份。跨包共享仅供测试编译使用，不向生产入口导出夹具或内部存储。

#### 5.2.2 M1 先验证构建与发现

迁移前的根 `tsconfig.build.json` 排除 `src/*/tests/**`，原默认测试命令匹配 `.test-dist/*/tests/**/*.test.js`。二者都限定了 `tests/` 之前的层级。M1 在移动首批测试前完成以下检查，新包和应用接入时复用同一验收。

1. **编译与隔离**。根类型检查和所属测试配置覆盖模块、公共父级、包根、应用及按需建立的项目根测试。Node 与浏览器按各自运行环境编译。根、子包、插件和 Web 正式构建均排除 `**/tests/**`，同时检查生产导入和资源复制。干净构建后检查 JS、声明、源码映射及静态资源中没有测试、夹具或辅助代码。
2. **测试发现**。根 `build:tests` 显式构建前置产物。按最近工作区清单划分编译范围，父包不得再次编译嵌套插件。根 `test` 汇总各层级的自动测试及过渡期旧测试，按源码与编译输出清单核对每项只收集一次。避免扫描依赖、缓存和旧产物，不把夹具、辅助文件、手工脚本或独立产物验收当作默认用例。
3. **拒绝路径**。在临时验证目录覆盖浅层、深层、嵌套插件、包根和项目根用例，核对全量发现和聚焦运行。分别模拟漏收、重复收集和生产产物混入测试文件，确认检查能失败并定位文件。缺少可选测试目录时正常通过，不在仓库预建目录。

#### 5.2.3 迁移期间和收尾

- 基点的 `tsconfig.test.json` 在过渡期间编译剩余旧测试。各 Node 项目将测试编译到各自的 `.test-dist/`。若项目根已有端到端测试，保留其独立编译归属。仅在没有消费者后移除旧配置。跨包生产能力通过公开入口加载，避免同一进程加载两份服务。
- 更新 [批次恢复](../../packages/world-init/tests/batch-process-recovery.test.ts)、[交付集成](../../packages/workbench/src/world/tests/initialization-delivery-e2e.test.ts)、[完整样例](../../examples/tests/world-initialization-full-example.test.ts)中的 `.test-dist` 引用和[故事正式产物测试](../../packages/workbench/src/story/tests/story-workflow-release.cjs)中的 `dist/app` 引用。同步所有专项脚本和聚焦命令，检查 `require.resolve`、`createRequire`、相对夹具路径与 CommonJS 模型替身确实命中目标模块。
- `test:story-workflow-release` 保持先构建再加载 Workbench 正式产物。`test:deepseek`、`test:scene-runtime-real`、`test:story-workflow-real` 属于手工验收。`test:scene-runtime` 包含真实模型步骤，离线聚焦验证只运行其中的自动测试部分。保留 `FLY_NOVEL_REAL_LLM_TEST` 等现有开关。

### 5.3 长期架构约束的维护位置

实施时随对应目录生效，避免提前把目标写成现状。[架构文档](../architecture.md)维护第 3 节的职责、数据流和允许的依赖，目录规则引用该文档并说明本地约束。

| 提交时点 | 维护位置 | 需要写入并验证的规则 |
| --- | --- | --- |
| M1 起，M9 复核 | 根 AGENTS、`packages/AGENTS.md` 和系统架构 | 新能力先查现有所有者，按业务对象和实际消费者决定模块。新增包要有独立职责、真实调用方、公开入口、依赖声明及对应测试。包通过包名或明确的 `exports` 子入口交互。禁止跨包相对路径、包反向依赖应用和循环，类型与运行时分别核查 |
| M2、M3 | Harness、插件和提示词包所在目录的 AGENTS | 插件按独立包判定依赖，不导入父包内部源码。通用插件不得依赖领域。明确注册者、作用域及清理责任，保留上游来源和许可证 |
| M4、M5 | 三个业务包的 AGENTS 和模块文档 | 业务校验、写入、恢复和证据核对归业务模块。只通过限定接口使用模型、导演和写作能力。禁止依赖 Agents 主包、Workbench 或应用 |
| M6 | `packages/agents/AGENTS.md`、各领域目录说明及包 README | 新 Agent 先选领域，补预设、授权工具、实例释放和对应测试，按实际需要选择全局或按任务注册。专属实现随角色，共用实现按最小复用范围归属。新增独立插件前核对已有包与调用方，不按文件名抽公共层 |
| M7、M8 | Workbench、Contracts、`apps/AGENTS.md` 和应用说明 | 工作台不导入 Server、Web 或 CLI。通信类型不得引用 Node 运行时和业务存储。应用间无需导入对方源码，浏览器只通过 HTTP 操作工作台 |

**Agents 包内也要检查循环。** `src/index.ts` 只供包外使用。角色运行入口可调用 `bootstrap.ts`，后者只导入注册所需的预设和插件定义文件，不从同时导出运行逻辑的角色入口回读。角色协作经各自 `index.ts` 显式导出，例如场景导演调用角色绑定、写作 Agent 调用章节评估。共享代码不得反向加载具体角色或启动装配。第 5.1 节的检查在 M6 补充包内文件依赖，覆盖运行入口经注册表绕回自身、共享层反向导入角色和跨角色访问内部实现的拒绝用例。

## 6. 实施顺序、验收与提交

仅在 `feature/agent-workbench` 执行。第 2 节的实施前复核是 M1 的前置条件。采用单线顺序，每一步依赖前一步通过并提交。M4 的世界与故事包彼此独立，M5 同时依赖两者。M7 依赖三类业务和领域装配均已就位，M8 才切换进程入口。

**提交与验收。** 第 6 节将九步主线细化为 26 个提交节点，以下三张表每行对应一次独立提交，按编号执行。先核对 HEAD 和工作区差异。移动包时在同一提交更新工作区、直接依赖、锁文件、导出、编译配置、调用方及测试，复验冻结安装。保留尚有消费者的旧编译入口，已迁出的代码只维护一份。混合测试可随上层调用方迁出，业务包不为此引入上层依赖。若拆分会导致中间提交无法独立构建，合并直接相关的节点，记录原因并执行两者验收。

每个提交运行 `pnpm run typecheck`、`pnpm run build`、`pnpm run build:web`、`pnpm run build:tests`，再用 `node --test` 指向实际编译输出执行表内用例。表中测试使用文件名主干、分组或行为描述。涉及入口时追加正式产物冒烟。同步 README、AGENTS、架构说明和必要的决策记录，检查文档链接、新文件空白、`git diff --check` 和 `git diff --cached --check`。通过后仅提交本节点文件，记录提交号、结果及跳过原因。回退顺序与提交顺序相反。

### 6.1 M1～M5 基础能力、插件与业务包

| 提交 | 修改范围和必须同步的调用方 | 聚焦验收 |
| --- | --- | --- |
| M1 工程边界与基础库 | 先完成 5.2.2 的分级测试支持、工作区发现和依赖检查。迁出 Util、LLM、Config，更新全部引用，保留根应用可运行。验证新旧层级无漏收、重复或产物污染 | `deep-freeze`、`register-all`、`world-access`、LLM 和配置测试、`credentials-cli`、`init-encryption-key`。无构建产物可类型检查，冻结安装可重复，根目录和配置解析一致 |
| M2.1 通用插件与 Skill 工具 | 迁 9 包。先 Session、SystemPrompt、Skill，再持久化、Tools、Loop、文件系统 Skill 来源及两个 Skill 工具包。同步原 Agents 注册清单和测试引用 | `session*`、`agent-loop*`、`system-prompt`、`tools-*`、`skill*`。检查各包独立声明与服务隔离 |
| M2.2 文件、沙箱与子进程 | 迁 12 包。先补丁、文件契约、沙箱与策略、子进程契约、超时，再本地后端、观察策略、文件沙箱和两个文件工具。搜索最后接入，保留本机依赖与许可证 | `fs-*`、`tool-fs-*`、`sandbox-*`、`subprocess-*`。核对授权、监听、超时与清理 |
| M2.3 SubAgent | 迁 6 包。先核心和进程内驱动，再 Spawn、Fork、Persistent 与通用委派工具。同步通用预设装配 | `subagent-*`、`tool-subagent`。核对父子隔离、历史快照、取消及释放 |
| M2.4 领域资料 | 迁 7 包。地图依赖 SubAgent，置于 M2.3 后。同步世界存储、故事、小说和原 Agent 装配，保留各包独立入口 | 人物、地图、组织、历史、局势、发展规划、专有内容各包测试和 `world-modules-integration` |
| M2.5 独立提示词 | 迁 5 包。同步角色预设、插件清单和所属测试。原 Agents 主包仍在原位，核对 39 个独立子包和三个主包均只有一个清单 | 各专属提示词测试，逐包解析正式 JS 及声明。检查预设中的插件 ID 和提示词组装顺序 |
| M3 提取通用 Harness | 按 4.2 拆注册和实例生命周期。原 Agents 入口继续负责领域组合。故事两处类型引用改到 Harness。相对导入原 bootstrap 的角色测试改走领域入口，通用夹具改取 Harness 类型。禁止 Harness 直接或间接依赖领域 | `harness`、`generic-subagent`、`subagent-*-public-integration`、`agent-loop-interrupted`、`agent-loop-tool-recovery`、`session-persistence-recovery`。比对预设和插件顺序，验证只装通用预设、缺失绑定拒绝、Scope 隔离、取消、初始化失败与重复释放 |
| M4.1 World Init | 迁出世界业务包，公开实际使用的装配、存储、讨论、审阅、恢复及交付入口。同步旧应用、目录工具、工作区和小说读取方 | 目录与讨论、影响和发布测试，`batch-process-recovery`、`initialization-delivery-e2e`、`world-workspace-lifecycle`，核对双世界隔离及部分发布 |
| M4.2 Story Workflow | 保留故事与场景八组目录及内部工具，同步导演、场景工具、工作台调用方、小说素材读取和夹具。M7 前正式故事测试仍加载原 `dist/app/story-workflow.js` | 故事与场景全部 8 个自动测试文件及正式产物测试，核对审阅中断、执行权、回执恢复、结算及下一轮 |
| M5 小说业务包 | 利用 M4 的交付和结算入口迁出 Novel Writing，保留现有操作接口、稿件版本和写入顺序。写作及工作台调用改取公开入口 | `workspace`、`title`、`chapter`、`chapter-batch`、`novel-workbench`。验证两处来源只读、缺正式回报拒绝、重复提交、评估与正文匹配、待提交记录及重开续写 |

### 6.2 M6 按领域迁移 Agents

原 [Agents 主包](../../packages/agents/package.json)同时引用各领域预设。先一次性切换包身份和静态注册，再按领域迁入运行代码，避免双份同名包或新包引用旧应用。M6 期间原工作台、Web、CLI 和样例都应能通过包名运行。

| 提交 | 迁移及调用方切换 | 聚焦验收 |
| --- | --- | --- |
| M6.1 主包与定义 | 同一次迁移 `@fly-novel/agents` 清单、入口、注册、各领域预设、角色插件、非独立提示词、Deep Agents 路径和 Skill 资源。按 4.2 直接落到最终角色目录。两个旧 Skill 装配点与测试同步改路径。依赖原应用的测试由根测试入口继续编译，直至其依赖迁完 | `harness`、`generic-subagent`、`writer-agent`、`writer-system-prompt`、`world-initialization-main-agent`、`skill-integration`。对照 14 个内置预设及顺序，评估、操作和讨论派生预设不提前注册 |
| M6.2 跨领域能力 | 迁模型辅助、步数校验和七个共享委派工具。原调用方通过包导出访问，模型替身与实际调用指向同一模块。同步内联子进程及真实模型手工脚本的导入 | `agents`、`agent-loop-tools`、`delegate-character-creator`、`world-basics-delegation`、`scene-tools`。验证 `t.mock.method` 命中、工具名称与参数不变 |
| M6.3 世界专业 Agent | 先迁草稿文件后端与目录工具，再迁八个专业 Agent 的创建、目录绑定和释放。原世界主 Agent 改调包入口，共享资料存储与引用解析继续由 World Init 提供 | `catalog-two-worlds`、`character-creator-integration`、各专业 Agent 固定模型测试。核对身份占用、目录越界、共享句柄和启动失败清理 |
| M6.4 世界主 Agent | 迁三个创建入口、工作区与提示词、Skill 来源、只读讨论派生和影响工具。同步初始化工作流、受管世界存储、调试与样例 | `world-workspace-assembly`、`world-discussion-isolation`、`world-initialization-files-e2e`、`world-initialization-persistent-delegation`。确认讨论无写权限，恢复不代替确认 |
| M6.5 故事演绎 | 迁输出监听、基础导演及故事导演、角色和场景导演。同步场景工具、委派和原故事应用。复用 M4.2 的故事会话、恢复与任务工具 | `character-delegation`、`scene-tools`、`scene-runtime-manager`、`story-runtime`、正式产物测试。比对角色授权、会话复用、续场、回执与清理 |
| M6.6 写作与评估 | 迁写作共享轮次、评估入口和委派，再迁写作装配与四类任务。同步原写作应用回调、手动送评与测试替身。小说操作入口在 M6.7 迁出前也须从同一实现取得轮次函数 | `writer-agent`、`workspace`、`title`、`chapter`、`chapter-batch`、`web-chapter-edit`。核对两条运行路径、任务授权、评估版本与重新送评 |
| M6.7 小说操作与导出核对 | 迁操作 Agent 和三项操作工具，CLI 继续传入当前小说操作。最后一个旧调用方迁出后，撤掉只为旧应用导出的内部辅助及工具聚合入口，检查全包依赖 | 运行 `novel-workbench` 和 `web-chapter-batches`。分别运行写作 Agent、世界领域协作和 Agents 包级集成测试，核对三层测试发现结果。验证包内依赖检查能拒绝违规引用，确认 Agents 未引用 Workbench 或应用 |

### 6.3 M7～M9 工作台、应用切换与最终回归

M7 每次都同步原 HTTP、CLI 或样例的调用点，不在 Workbench 引用尚未迁出的应用文件。按实际读取顺序先处理世界，再处理依赖世界存储的演绎和依赖演绎的小说服务，最后汇总跨工作区任务并切换资源所有者。

| 提交 | 迁移及调用方切换 | 聚焦验收 |
| --- | --- | --- |
| M7.1 世界工作区 | 迁初始化工作流、布局、进度、恢复和审阅，以及受管世界、交付、资料查询与初始化任务。同步交付子进程脚本和原 Web 服务 | `world-review-e2e`、`world-initialization-full-example`、`web-world-initialization`、`web-world-resources` |
| M7.2 故事服务 | 迁可信导演绑定及受管演绎。同步正式故事测试加载位置、样例、小说来源和存储设置使用的会话绑定常量 | `web-story-runs`、`test:story-workflow-release`，验证选定快照、取消、重开与正式结算 |
| M7.3 小说服务 | 迁剩余写作编排、`openNovelWorkbench`、小说绑定、创作批次及送评任务。同步 CLI 与 Web | `novel-workbench`、`web-novels`、`web-chapter-batches`、`web-chapter-edit`，验证只读限制和多窗口冲突 |
| M7.4 任务与工作区生命周期 | 将任务查询和服务打开、忙碌判断、切换、释放归工作台。原 HTTP 层保留链接、排序、请求拦截和进程信号 | `web-storage-settings`，并用隔离工作区检查任务部分失败、URL、顺序、运行中拒绝切根和关闭等待 |
| M8.1 通信契约 | 从两端抽取已核实共享的 HTTP 类型。当前两端同时切换类型导入，保留运行时校验 | 双端编译，核对成功及错误响应、类型声明和无 Node 的浏览器输出 |
| M8.2 Web 与 Server | 同步迁移服务与浏览器，切换资源复制、白名单、构建和启动脚本。保留原 URL、配置相对路径与静态资源名 | 临时根启动正式产物，检查首页、工作区深链、JS/CSS、任务跳转、非法 Host 和跨源写入拒绝 |
| M8.3 CLI 和调试 | 迁小说 CLI、凭据命令、密钥初始化与三个调试入口。同步根命令、测试和调试指南 | CLI 帮助、只读查询、`credentials-cli`、`init-encryption-key`、`world-initialization-files-debug`，检查启动目录与退出状态 |
| M8.4 样例与专项验证 | 迁三个样例和相应手工入口，更新根命令与产物引用。只在清单核对后退役旧编译目标 | 固定替身验证初始化样例与续跑，检查写作和故事样例产物。真实调用按第 7 节单列 |
| M9 移除旧路径并完整回归 | 核对旧目录剩余文件归属，按 5.2 核对所有层级及共享夹具，迁完剩余测试和文档，移除失效工作区、旧编译配置和过渡发现逻辑。完成全仓依赖检查与目录说明，保留当前调试指南 | 从干净环境执行第 7 节。所有原包和用例可追踪，源码、运行脚本、在用文档无旧路径依赖，根目录无遗留源码树 |

## 7. 最终回归与回退

### 7.1 完整回归

1. **干净构建**。从无产物的分支源码执行冻结安装、根类型检查、库与 Node 构建、Web 构建、`pnpm run test` 和 `pnpm run test:story-workflow-release`。核对每个公共入口的 JS 与类型声明，复验各层级发现、聚焦运行及正式构建隔离，原 42 个包逐个可解析。逐项核对 205 个文件和 737 项用例的迁移记录，验证默认测试无漏收、重复或误收，专项测试仍可单独运行，逐项说明跳过变化，禁止以减少发现范围取得通过。
2. **世界到故事**。使用隔离夹具演练创建世界、生成第一版、只读讨论、影响检查、模拟可信用户确认、发布与交付。选定交付创建演绎，完成审阅、暂停、取消、重开、角色互动和正式回报。检查缺回执阻塞，重复接续不重复提交。
3. **章节主线**。用同一交付及已结算运行绑定小说，验证新建与已有只读小说。用 Web 和 CLI 顺序打开同一测试副本，准备候选、分别确认、停止、重启、继续原批次。核对已保存章不重写、目录顺序、正文、评估和旧稿备份。模拟两次编辑冲突，检查 HTTP 409、旧报告定位和同章重新送评。
4. **应用与数据**。验证平台首页、任务中心、深链及刷新、设置、静态资源白名单、非法来源拒绝、服务停止与 CLI 中断。分别检查默认文档目录、旧 `data/`、指定配置相对路径和显式根覆盖。只在临时副本测试数据切换与迁移，不触发真实资料搬移。比对迁移前后的只读文件清单和内容摘要，写入流程按原格式重读，未知版本保留原文件并拒绝读取。
5. **真实模型与调试**。固定替身回归与真实调用分开统计。在具备授权、可用凭据和可发送的隔离素材时，按[调试指南](../cookbook/AGENTS.md)、[故事真实验收](../workflows/story-workflow/story-workflow-real-test.md)及原脚本验证模型、场景、样例和恢复。条件不足时逐项记录未执行原因，不把真实模型验收写为已通过。

### 7.2 数据位置核对

| 对象 | 迁移前后必须一致的事实 |
| --- | --- |
| 应用配置 | [APP_HOME](../../packages/config/src/paths.ts) 仍取启动工作目录的 `.fly-novel/`。保留 `settings.json`、`.credentials.json`、`.encryption-key`，不打印内容 |
| Web 数据根 | [存储设置](../../packages/workbench/src/storage/storage-settings.ts) 保留 `.fly-novel/web-storage.local.json`、显式配置对应的 `.storage.json`、`fly-novel.json` 和 `worlds/`、`story-runs/`、`novels/`。外部绑定仍相对配置文件解析 |
| 世界与故事 | 任务、候选、发布和交付保持现有身份与版本。保留 `plans/`、`stories/`、故事及场景 Session 绑定、原工具调用和结算回执。Session 不替代业务证据 |
| 小说 | 保持 `novel.json`、`synopsis.md`、`contents.json`、`chapters/`、待提交记录和批次文件原位。保留旧目录版本的已有读取和写入规则，代码迁移不主动升级记录 |

### 7.3 风险与停止条件

| 风险和发现信号 | 处理与回退边界 |
| --- | --- |
| 插件或主包形成环，源码检查通过但正式包加载失败 | 检查包名、显式导出、类型依赖、Cordis 扩展和重复编译。回退引入该依赖的步骤，不用源码别名补运行时路径 |
| 监视器、子进程、Agent 或世界占用未释放，出现双重注册 | 停止新任务，等待取消与关闭，核对注册和资源所有者。保留失败现场及现有占用语义，禁止强行解除业务锁 |
| 启动后配置、Skill、静态资源或受管数据指向错误位置 | 停止入口，核对工作目录、配置基准、授权根和产物相对路径。撤回对应入口提交，禁止自动复制凭据或新建替代数据 |
| 状态、权限、回执、文件内容或版本发生非预期变化 | 立即停止写入，在隔离副本对照上一通过提交重放同一路径。保留原始记录及部分成功结果，不通过清空 Session、改版本或自动重试解决 |
| 测试发现减少、替身失效、文档命令失效 | 核对测试输出清单、夹具、CJS 模块身份、子进程工作目录和命令目标。恢复遗漏用例及原有效断言，未复验前不进入下一步 |

**回退操作**。每步记录迁移前 HEAD 和通过后的提交号。未提交时仅撤回本步可明确识别的改动，保护用户修改。已提交时在原分支按依赖逆序用 `git revert` 撤回受影响提交，连同清单、锁文件、测试与文档一起还原。重新冻结安装并复跑上一个通过点的检查。代码回退不回滚业务数据，不重写 Git 历史，不覆盖工作目录中的用户文件。全部回归完成后分别报告本地提交、验证与未验收项，推送或发布另按授权处理。

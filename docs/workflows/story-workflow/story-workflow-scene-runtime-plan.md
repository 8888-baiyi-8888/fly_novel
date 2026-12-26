# Story Workflow 场景演绎机制开发计划

## 一、开发目标

将现有由程序逐回合调用导演、角色的场景演绎机制，调整为以场景导演 Agent 为核心的自主运行模式。

场景导演通过 Agent Loop 持续运行，自主决定场景如何推进，并通过工具调用角色 Agent、世界构建 Agent 等专业能力。

同时保留原有故事级工作流中的故事导演 Agent，使系统形成故事级与场景级两层导演协作机制。

最终实现一个由多 Agent 自主协作、程序提供运行环境、支持持续演绎和可靠恢复的虚拟世界演绎系统。

## 二、整体架构

### 1. Story Workflow（故事级工作流）

负责故事级规划、执行调度和生命周期管理。

包含：

- 故事导演 Agent：负责父子故事规划、拆分、发展方向、执行评估和上下级协作。
- Workflow 程序机制：负责故事树管理、执行调度、状态持久化、场景任务管理和恢复。

### 2. Scene Runtime（场景运行环境）

负责场景级运行和执行保障。

包含：

- 场景导演 Agent：通过 Agent Loop 自主组织和推进场景。
- 场景工具：向场景导演提供场景信息、角色交互、世界构建、场景操作和场景控制等能力。
- 运行管理：负责导演运行、工具执行、场景状态、业务记录、结算、恢复和跨场交接。

### 3. 角色 Agent 模块

负责提供角色自主扮演能力。

包含：

- 角色 Agent 实例管理。
- 角色 Session 管理。
- 角色系统提示词与资料加载。
- 角色记忆和授权资料读取。
- 角色自主回应与行动。

### 4. 世界构建 Agent 模块

负责提供世界实体及相关资料的构建能力。

初步包含：

- 角色创建 Agent。
- 地图构建 Agent。
- 组织构建 Agent。
- 世界基础资料构建 Agent。
- 其他专有世界内容构建 Agent。

各专业 Agent 独立完成自己的业务，包括必要的资料查询、一致性处理和数据保存。

### 5. Agent 能力调度层

Story Workflow 使用现有 Agent 基础设施装配、发现和调用专业能力。场景专用的业务绑定归属 Scene Runtime。

包含：

- Agent 能力注册。
- Agent 能力发现。
- Agent 调用分发。
- Agent 实例管理。
- 调用结果标准化。

优先复用现有 Agent Factory、Manager 和插件注册机制，不重复建设已有能力。

### 6. 故事与场景运行流程参考

此图供后续开发考虑，表示各环节的职责和调用关系。具体模块划分和接入方式按各阶段的实际需求确定。

```mermaid
flowchart TD
    A["Story Workflow Manager"] --> B["Story Runtime"]
    B --> C["Story Director Agent"]

    C --> D["Story Tools"]
    D --> E["Story Execution"]

    E --> F{"故事导演的决策"}

    F -->|"规划、拆分、评估"| E
    F -->|"启动场景"| G["Scene Runtime Manager"]

    G --> H["Scene Runtime"]
    H --> I["Scene Director Agent"]

    I --> J["Scene Tools"]
    J --> K["Scene Execution"]

    K --> L{"工具调用类型"}

    L -->|"角色交互"| M["Agent 能力调度层"]
    L -->|"世界构建"| M
    L -->|"场景操作"| K
    L -->|"场景查询"| K

    M --> N["角色 Agent 模块"]
    M --> O["世界构建 Agent 模块"]

    N --> P["角色 Agent"]
    O --> Q["角色创建 Agent / 地图构建 Agent / 组织构建 Agent"]

    P --> R["返回执行结果"]
    Q --> R
    R --> K
    K --> I

    H -->|"本场结束后"| S["Scene Runtime 结算"]
    S --> T["返回场景结果"]
    T --> E
    E --> C
    C -->|"故事完成"| U["Story Workflow 结束"]
```

现行源码按图中的职责归位。文件清单见[故事工作流目录](../../../packages/story-workflow/src/AGENTS.md)。

| 流程对象 | 现行落点 |
| --- | --- |
| Story Workflow Manager、Story Runtime、Story Execution | [故事运行入口](../../../packages/story-workflow/src/story-workflow-manager/story-tree-execution.ts)负责执行权和批次，[导演运行](../../../packages/story-workflow/src/story-runtime/story-director-runtime.ts)负责调用和释放，[故事执行](../../../packages/story-workflow/src/story-execution/AGENTS.md)处理规划、推进、场景分派和回报。 |
| Scene Runtime Manager、Scene Runtime、Scene Execution | [多场运行管理](../../../packages/story-workflow/src/scene-runtime-manager/AGENTS.md)、[单场运行](../../../packages/story-workflow/src/scene-runtime/AGENTS.md)及[场景业务操作](../../../packages/story-workflow/src/scene-execution/AGENTS.md)分别维护生命周期和业务状态。 |
| Scene Tools | [场景工具](../../../packages/agents/src/story/scene-director/tools/AGENTS.md)接收应用绑定的角色调用、续场计划和上级协助能力。 |
| Story Director Agent、Scene Director Agent | [故事导演装配](../../../packages/agents/src/story/story-director/runtime.ts)和[场景导演装配](../../../packages/agents/src/story/scene-director/runtime.ts)连接各自的模型、工具及运行配置。 |
| Agent 能力调度、角色 Agent、世界构建 Agent | [Agent Harness](../../../packages/agents/README.md)提供运行及调度。角色和世界构建的实例由[应用 Agent 入口](../../../packages/agents/src/AGENTS.md)装配。 |
| Story Tools | 接入点见[第八阶段](#第八阶段story-tools)。故事导演的现行决定仍由 Story Runtime 接收。 |

---

## 三、开发阶段

阶段按「故事与场景运行流程参考」中的实现对象组织。每个阶段交付一个可以独立验证的对象或接入边界。阶段编号按本节执行，已交付的架构核查、能力复用验证和场景基础框架计入现有基础。

### 现有基础

| 对象 | 已有能力及复用入口 |
| --- | --- |
| Story Workflow Manager、Story Execution | 应用入口可建立规划、核对进度并推进或恢复故事。故事执行处理父子决定、场景分派、批次、提前汇报及评估。见[故事执行](../../../packages/story-workflow/README.md#故事执行)。 |
| Story Director Agent、Scene Director Agent | 两种导演均已可装配。场景导演已有专用 Preset 和提示词，应用负责实例与模型、Session 的装配。场景和故事的业务逻辑各自留在所属运行层。见[故事导演装配](../../../packages/agents/src/story/story-director/runtime.ts)、[场景导演 Preset](../../../packages/agents/src/story/scene-director/preset.ts)和[场景导演装配](../../../packages/agents/src/story/scene-director/runtime.ts)。 |
| Scene Runtime | 可从直接演绎回调启动已保存的场景，记录开场、领取、退出和 Session 关联，支持取消和重复启动保护。见[现有运行入口](../../../packages/story-workflow/src/scene-runtime/scene-runtime.ts)和[独立场景运行测试](../../../packages/workbench/src/story/tests/scene-runtime.test.ts)。 |
| Agent 能力调度层 | 复用现有 Harness 的 Factory、Manager、Preset 和插件装配。模型通过所属 Tools 目录发现能力，Tools 已提供参数校验、分发、结果回送和异常处理。一次性或持续委派使用现有 SubAgent。复用链路已有测试覆盖，场景专用绑定随角色和世界构建接入。见[Tools](../../../packages/harness/plugins/tools/README.md)、[Agent Loop](../../../packages/harness/plugins/loop/README.md)、[工具委派测试](../../../packages/agents/tests/tool-subagent.test.ts)和[持续角色创建测试](../../../packages/agents/src/world/character-creator/tests/persistent-character-creator.test.ts)。 |

### 第一阶段：Scene Runtime

**状态：** 第一阶段验收通过。查询状态见[模块说明](../../../packages/story-workflow/README.md#独立场景运行)。

- 让状态查询和实际启动使用一致的启动条件。已结算或已有旧演绎证据的场景应显示对应的不可启动状态。
- 保留开场、领取和退出记录、取消及导演 Session 装配。用同时竞争领取的用例验证同一场景只启动一个导演；既有的先后重复启动用例继续覆盖已领取状态。

**验收：** 已结算场景的查询和启动结论一致。并发领取只有一个调用进入模型。导演结束一轮对话后，场景仍由业务结算改变状态。

状态契约、实施步骤与聚焦检查见 [Scene Runtime 第一阶段详细开发计划](story-workflow-scene-runtime-stage-1-plan.md)。

### 第二阶段：Scene Execution

**状态：** 第二阶段验收通过。调用契约见[独立场景执行](../../../packages/story-workflow/README.md#独立场景执行)。

**交付：** 场景业务操作、业务记录及结算入口，对应图中的 Scene Execution 和 Scene Runtime 结算。

- 从已保存的开场设置读取场景。按场景身份和获准范围提供查询，校验并提交场景变更。读写契约见[独立场景执行](../../../packages/story-workflow/README.md#独立场景执行)。
- 保存导演决定、场景变更、调用意图、执行结果及证据引用。会产生业务效果的调用先记录身份与意图，再执行并保存结果。角色和世界构建阶段负责补齐各自的领域记录。
- 接收结束请求，根据已确认的事实和未决事项形成可重读的场景结算结果。记录与 Session 可互相追溯；场景结果通过业务记录重建。重要状态应用沿用现有证据与授权入口。核对结果格式、读取方和旧记录处理策略。

**验收：** 固定样例可读取开场、保存一次变更并重读结算。导演意图、实际变更和未决事项可以区分。重复请求、证据不足和非法状态有明确结果。

业务接口、存储归属、结算规则和实施步骤见 [Scene Execution 第二阶段详细开发计划](story-workflow-scene-runtime-stage-2-plan.md)。

### 第三阶段：Scene Tools

**状态：** 第三阶段验收通过。配置见[场景导演调用角色](../../../packages/story-workflow/README.md#场景导演调用角色)。

**交付：** 在场景导演的 Agent Loop 中接入一个角色调用工具。

- 应用在场景导演实例中注册绑定当前场景的角色调用工具。导演提交角色和互动任务，[场景角色互动](../../../packages/story-workflow/src/scene-execution/scene-character-interaction.ts)核对可调用角色及档案版本，经 Scene Execution 记录和分派请求。角色 Agent 用自然语言回应，Scene Execution 保存原文，工具将它原样返回导演。
- 本场开场与任务随导演运行上下文提供。收场由运行流程调用 Scene Execution 结算，结束判定随生命周期设计确定。世界构建委派在第五阶段接入。

**验收：** 模拟导演通过角色调用工具发起互动，收到角色回应并据此决定下一步。无效参数、越权和执行失败按既有 Tools 契约返回。调用与结果可在业务记录中核对。

工具参数、接线责任和实施步骤见 [Scene Tools 第三阶段详细开发计划](story-workflow-scene-runtime-stage-3-plan.md)。

### 第四阶段：角色 Agent 模块

**状态：** 第四阶段验收通过。

**交付：** 在角色调用链路上完善角色授权、认知、会话隔离和角色行动结果的处理。

- 沿用第三阶段的角色调用链路与角色自身的 Preset、系统提示词和独立 Session，验证同一角色的连续互动和不同角色之间的会话隔离。
- 角色档案进入该角色的系统提示词。导演调用角色时随任务传入本轮新信息，后续通过该角色自己的对话历史延续认知。资料授权变化时重新核对可用上下文。
- 按 Scene Execution 契约分别保存角色回应与行动尝试、经规则核验的实际结果，以及逐角色的所见所闻。保留世界写入的可信授权边界。

**验收：** 模拟导演可选择角色并收到自主回应。两名角色的会话与感知互相隔离。资料来源可追溯，未获准资料无法读取，同一参与任务不会重复派发。

复用入口、会话生命周期、资料授权和实施步骤见 [角色 Agent 第四阶段详细开发计划](story-workflow-scene-runtime-stage-4-plan.md)。

### 第五阶段：世界构建 Agent 模块

**状态：** 已完成工具装载，角色创建链路通过联调。

**交付：** 场景导演装载现有世界构建 SubAgent 工具。配置见[场景导演委派世界构建](../../../packages/story-workflow/README.md#场景导演委派世界构建)。

- 应用通过现有 `persistent` Provider 和专业 Agent 创建入口，按配置装载角色创建、世界基础、地图、组织、历史、初始局势、世界发展和世界专有内容工具。
- 专业 Agent 沿用自己的权限、Session 和资料保存方式。导演提供任务及必要背景，收到工具返回文本后决定如何继续。

**验收：** 模拟导演通过现有角色创建工具发出请求，角色创建 Agent 在独立会话中保存待确认档案，导演收到原文。导演只看到已配置的工具。

### 第六阶段：Scene Runtime Manager

**状态：** 独立 Manager 和应用装配通过聚焦联调。正式故事入口切换归第十阶段。

**交付：** 以场景任务身份管理启动、取消、恢复、结算和自动续场。

- 在现有独占领取和取消基础上，明确再次取得执行权的条件。取消后重新运行时，通过 Agent Loop 恢复当前未结算场景的导演 Session。
- 恢复时复用已完成的调用结果。只有证据证明调用从未开始时才允许首次执行。已经开始而结果不明的调用保留现场并进入核查。已有业务效果可核实时，从业务记录或回执恢复结果。
- 衔接已结算结果、排期、角色位置及获准经历。场景导演根据本场结果更新剩余场景安排，运行流程自动续场。导演自行判断是否需要其他 Agent 或上级协助。

**验收：** 取消或进程退出后，重新运行从未结算场景接续，复用已经完成的工具结果。第一场结算后自动启动第二场。

职责、状态、恢复规则和实施步骤见 [Scene Runtime Manager 第六阶段详细开发计划](story-workflow-scene-runtime-stage-6-plan.md)。

### 第七阶段：Story Execution

**交付：** 故事级决定进入既有故事树，场景请求经 Scene Runtime Manager 执行，结果回到相应故事节点。

- 沿用故事树中规划、拆分、评估、推进和父子裁决的执行语义。校验当前故事、授权、进度及证据后保存决定。
- 将故事任务、初始条件、地图需求及许可交给场景侧。将结算事实、场景证据和未决事项关联到原故事任务，为续场、发展与上级汇报提供输入。
- 场景导演可通过[上级协助](../../../packages/story-workflow/src/story-execution/story-assistance.ts)请求裁决，在本次运行内按上级 Agent 的决定继续、调整或终止。
- 故事层负责[最小子故事的批次暂停](story-workflow-scene-runtime-stage-6-plan.md#子故事批次)，复用现有批次计数和继续机制。

**验收：** 在受控联调中，一个直接演绎故事可启动场景、取得可读结算，并根据实际结果进入评估或续场。父子汇报、批次和审阅行为通过相关回归。

故事任务分派、场景结果回收、上级协助、恢复和分步验收见 [Story Execution 第七阶段详细开发计划](story-workflow-scene-runtime-stage-7-plan.md)。

### 第八阶段：Story Tools

**交付：** 故事导演通过业务工具调用 Story Execution。

- 围绕规划、拆分、评估、启动场景及回报等实际用例，通过现有 Tools 暴露故事操作。按当前故事层级和阶段提供相应能力，校验结构化决定及其证据。
- 工具返回已确认的故事执行或场景结果。由 Story Execution 执行任务、关联场景和记录业务决定。执行失败返回可定位的原因。

**验收：** 模拟故事导演可以通过工具提交故事级决定、请求一场演绎并读到结算结果。跨故事授权的请求、无效输入和未满足前置条件的操作被拒绝。

### 第九阶段：Story Runtime

**交付：** 使用现有 Story Director Agent 运行图中的故事级 Agent Loop。

- 复用[故事导演装配](../../../packages/agents/src/story/story-director/runtime.ts)和现有提示词中的规划、拆分、发展及评估职责。按故事任务组装上下文和获准的 Story Tools，并为故事导演明确会话归属和恢复入口。
- 在同一故事执行范围内根据工具返回的事实继续决策。通过显式的故事完成决定和业务证据收束当前故事。上级协助和故事评估由对应 Agent 在运行中处理。

**验收：** 故事导演可在一轮 Agent Loop 内按故事任务调用工具，收到场景结果后形成后续决定。两级导演和专业 Agent 的会话各自独立，故事和场景结果均可通过业务证据重读。

导演任务、同轮工具调用、完成证据、会话恢复及分步验收见 [Story Runtime 第九阶段详细开发计划](story-workflow-scene-runtime-stage-9-plan.md)。

### 第十阶段：Story Workflow Manager

**交付：** 将 Story Runtime 与 Scene Runtime 正式接入现有故事运行入口。

- 复用正式运行的装配、运行身份、批次、用户审阅、排期、诊断、继续和关闭。通过统一入口接入两级导演，并把场景诊断、恢复及已核验结果交给所属运行层处理。
- 在正式接线前确定旧运行的继续或读取策略。每个场景只能由一个执行机制领取。切换时保留已有业务记录，统一核对世界事件、状态回执和阅读稿。
- 完成从父故事启动、角色互动、场景结算、上级评估到下一轮的端到端验证。

**验收：** 正式入口能运行和恢复完整的多场景故事。父子故事推进、用户审阅、排期、取消及旧记录读取通过回归。新旧路径竞争同一场景时只有约定的执行机制能启动。

旧记录处理、正式入口切换、审阅、业务证据和下一轮的实施顺序见 [Story Workflow Manager 第十阶段详细开发计划](story-workflow-scene-runtime-stage-10-plan.md)。

---

## 四、开发顺序总览

先完成 Scene Runtime、Scene Execution 和 Scene Tools 的最小链路。随后接入角色 Agent 模块和世界构建 Agent 模块，完成 Scene Runtime Manager 的生命周期与跨场交接。故事侧按 Story Execution、Story Tools、Story Runtime 接入，最后由 Story Workflow Manager 切换正式运行。

场景记录随相关对象开发，每项会产生业务效果的工具在接入时即明确记录和恢复语义。每个阶段先完成独立验收，再进入依赖它的阶段。

---

## 五、开发过程中的约束

1. 不破坏现有 Story Workflow 中故事导演 Agent 的业务职责。
2. 不让 Story Workflow 参与场景内部的逐回合互动。
3. 不让 Scene Runtime 承担剧情决策。
4. 不让场景导演直接依赖专业 Agent 的内部实现。
5. 不让专业 Agent 共享同一个 Session。
6. 不把 Agent Session 当作唯一业务记录。
7. 不让导演绕过业务机制直接修改底层世界数据。
8. 不提前实现尚未确定的专业 Agent。
9. 优先复用现有 Agent 基础设施。
10. 每个阶段完成后必须进行独立验证，再进入下一阶段。

---

## 六、最终建设目标

最终形成一个分层自主运行的多 Agent 小说创作系统：

**故事级：** 故事导演 Agent 负责宏观故事规划、父子故事协作和发展调整。

**场景级：** 场景导演 Agent 负责具体场景的自主组织，通过工具调用专业 Agent 推进剧情。

**角色级：** 角色 Agent 根据自身性格、记忆、认知和实际处境自主行动。

**世界构建级：** 各专业世界构建 Agent 负责创建和完善世界实体及资料。

**程序运行级：** Story Workflow、Scene Runtime 和 Agent 能力调度层负责维持整个系统的运行、记录、持久化和恢复。

最终目标不是让程序按照固定步骤生成剧情，而是建立一个能够由多个专业 Agent 自主协作、持续运行并产生真实世界状态变化的虚拟世界演绎系统。

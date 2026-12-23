# Story Workflow 与 Scene Runtime 迁移边界

历史文件可通过 `git show 54b352d:<路径>` 查阅。现行入口见[故事工作流说明](../../../packages/story-workflow/README.md)。

本文记录[场景演绎开发计划](story-workflow-scene-runtime-plan.md)的前置架构核查结果。表中的目标边界用于后续实现与验收。运行基线为 `10e7bac`。

## 正式运行路径

应用通过 openStoryRunWorkflow（旧应用入口） 装配模型和故事导演工厂。统一运行服务（`54b352d:src/story-workflow/legacy/run/story-run-workflow.ts`） 绑定初始化交付、保存运行意图并为规划预留身份。`diagnose` 只读核查业务证据，`advance` 核对诊断版本后进入 `runStoryTree`。运行入口的 `runId` 与规划的 `planId` 是两个身份，故事树和场景记录使用后者作为业务运行标识。

故事树（`54b352d:src/story-workflow/legacy/story/workflow.ts`） 创建根故事，根据导演决定分配任务、递归拆分或进入直接演绎。程序管理父子关系、用户审阅、批次暂停、同级推进及完成位置。直接演绎经过 StorySimulationInput（`54b352d:src/story-workflow/legacy/story/simulation.ts`） 接入场景执行，携带故事任务、准备信息和可选地图需求，并提供场景结果保存、提前汇报和直接上级裁决回调。演绎返回后，故事树核对场景及世界证据，形成子故事回报、上级回执和父故事评估。评估可以继续、调整、补充或终止故事。

[故事导演装配](../../../packages/agents/src/story/story-director/runtime.ts) 通过 `bootstrapAgents` 和 `AgentManager.create` 创建隔离的 `director-agent` 实例。角色参数用于生成不同实例 ID，具体故事职责来自每次调用的提示词。该 Preset 使用 Agent Loop 和内存 Session。旧单事件协作在一次作用域内持有父子导演，树形路径的模型判断按调用创建并释放实例。正式恢复通过运行记录中的结构化输出及输入摘要重用已保存决定。场景中的子导演调用（`54b352d:src/story-workflow/legacy/agents/child-director.ts`） 每次重新创建作用域，执行一次 `run`，传播取消并在退出时释放。两者都使用现有 Harness，但场景还没有贯穿演绎的导演实例和 Session。

场景编排（`54b352d:src/story-workflow/legacy/scene/story-run-scene.ts`） 重读或保存场景设置。首场可按任务先核查地图缺口、收取提案和核对采纳依据。启用世界排期时，由排期服务领取场景执行权。应用按已授权候选和档案版本绑定角色，临时子导演选择首位角色，程序保存参与意图后启动角色。互动循环（`54b352d:src/story-workflow/legacy/scene/run-interaction.ts`） 将已保存回应形成事件，判断行动、感知和下一位回应者，领取下一回合并调用角色。互动结束后，场景编排按已保存的轨迹核查收尾。启用续场时，临时子导演可给出下一场的目标、处境和准备信息，程序保存该决定并逐场运行。

场景保存结果后，可信业务服务采用场景事件，按条件应用商队状态，核对回执并保存完成标记。排期结算还核对证据、交接角色位置、获准经历及共享状态版本。场景事件依赖带互动摘要的版本 2 场景结果，重读时按原始互动与行动记录重新派生并核对。运行诊断直接读取参与领取、结果与最后一次派发，子故事阅读稿从场景设置、对白和行动结算生成。新记录接入时须同步调整这些读路径及世界证据核对，确保故事报告采用同一份业务事实。见事件采用（`54b352d:src/story-workflow/legacy/world/story-event.ts`）、世界排期（`54b352d:src/story-workflow/legacy/world/story-world-schedule.ts`）、场景记录存储（`54b352d:src/story-workflow/legacy/storage/store.ts`）及子故事阅读稿（`54b352d:src/story-workflow/legacy/reading/substory-document.ts`）。

## 职责对应

| 现有职责 | 目标归属和迁移范围 |
| --- | --- |
| 初始化交付绑定、运行意图、诊断、审阅、批次与故事树推进 | Story Workflow 保留这些职责。场景执行通过直接演绎边界接入。运行诊断读取 Scene Runtime 提供的只读证据，显式继续时委托其恢复。 |
| 初步事件、父子任务、递归拆分、提前汇报、发展和评估 | 故事导演继续做故事级判断。Story Workflow 负责传递任务、保存决定和执行直接上级的裁决。场景导演可提出上级介入请求，由故事级边界转交。 |
| 初始设置、地图依据、首位角色、后续派发、感知、场内转折 | Scene Runtime 管理单场任务、授权、记录和运行资源。独立场景导演用自己的 Preset、提示词与 Session 在 Agent Loop 中选择对象、发出任务、根据回应推进或请求控制动作。可信工具执行参数、权限与业务状态校验。 |
| 行动尝试、规则检查、确定结果、可观察效果与逐角色感知 | 复用互动服务（`54b352d:src/story-workflow/legacy/scene/story-scene-interaction.ts`）中的查证、规则判断和观察授权语义。场景导演可组织判断，Scene Runtime 只将已验证结算提交为事实。感知可见范围由角色及当前授权决定，行动结果与每位角色获知的信息分别记录。原首回合和固定下一位程序循环随正式接线替换。 |
| 场景结果、未决事项、下一场方向 | 运行流程在导演 Turn 正常返回后调用 Scene Execution 结算。场景导演据此调整同一最小子故事的后续场景，运行流程直接续场。调用顺序和批次边界见[第六阶段计划](story-workflow-scene-runtime-stage-6-plan.md)。 |
| 角色实例、提示词、授权和回应 | 复用角色 Preset、提示词、档案及认知授权校验、单角色执行保护和回应校验。角色互动任务由场景导演提供。把直接注入的资料改接到角色自己的按需读取工具，按实际交付的资料记录来源和版本。每个角色独立维护 Session，恢复时重新核对授权，避免沿用已撤销资料的会话历史。 |
| 世界实体查询、创建、一致性和保存 | 第一项接入现有角色创建 Agent。其应用装配已有独立 JSONL Session、受控资料和人物工具。Scene Runtime 用业务工具传递需求并记录调用和结果。专业 Agent 在自身权限内查证和保存，具体效果以业务回执核实。现有地图缺口核查及采纳继续由可信业务机制负责，新增地图和组织能力按计划推进。 |

角色运行器（`54b352d:src/story-workflow/legacy/agents/story-character-runtime.ts`）在正式路径中随单场创建和释放，同一角色在该作用域拥有独立内存 Session。它将已授权资料（`54b352d:src/story-workflow/legacy/scene/story-character-participation.ts`）整批注入提示，配置单步运行并拒绝通用工具、文件和 Session 持久化服务。现有来源版本因此能证明本次提示中交付的资料，后续的按需读取则需要单独记录实际返回给角色的内容。[角色创建入口](../../../packages/agents/src/world/character-creator/runtime.ts)提供独立的创建和恢复装配，可通过已有持续身份委派验证其 Session 连续性。

## 基础设施复用

| 现有基础设施 | 后续接入方式 |
| --- | --- |
| [AgentFactory](../../../packages/harness/src/runtime/agent-factory.ts)、[AgentManager](../../../packages/harness/src/runtime/agent-manager.ts)、Preset 与插件注册 | Factory 装配隔离实例，Manager 负责实例 ID、创建占用和清理。沿用现有注册机制和委派入口，业务能力的可见性和调用范围由可信装配绑定。场景专用参数、结果与授权由所属业务工具处理。 |
| [Agent Loop](../../../packages/harness/plugins/loop/README.md) 与 [Tools](../../../packages/harness/plugins/tools/README.md) | 一个 Turn 可以完成多次模型 Step。Tools 提供定义、校验、执行、取消与结果回送。场景专用工具由可信代码注册，使用显式授权的工作目录。场景终态以受控操作和业务证据判定，模型最终文本、步数上限和取消分别由运行层处理。 |
| [Session 持久化](../../../packages/harness/plugins/session-persistence/README.md)与[持续子 Agent Provider](../../../packages/harness/plugins/subagent/subagent-persistent-in-process/README.md) | 使用现有新建和恢复入口维护独立上下文。持续 Provider 已支持可信绑定、取消和释放，适合包装已有专业 Agent。它的进程内占用及 Session 检查点不能证明跨进程业务提交。业务结果仍经场景记录和专业服务回执核对。 |

## 记录、恢复与切换

- Scene Runtime 记录场景身份、开场设置、运行状态和场景导演 Session 关联。Scene Execution 在业务工具产生效果前保存可重读的调用意图及身份，完成后保存结果和证据引用。导演决定与场景变更、角色任务与回应、资料读取、行动尝试、结算事实、逐角色感知、收场和未决事项随对应能力建立。Session 用于各 Agent 的模型上下文及检查点。
- 现有参与、派发、场景结果、事件和状态回执已提供恢复证据。后续运行以稳定业务调用身份复核输入、去重并重用已完成结果。有证据支持从未开始时才允许首次执行，已有开始证据而结果不明时保留现场并进入核查。若业务效果已经可核实而工具结果回写丢失，从已提交证据重建工具结果。重复调用和重开 Session 都不能重新派发同一角色回合。
- 先通过注入边界独立验证场景执行，再由 Story Workflow Manager 将两级运行接入正式入口。故事级入口继续管理排期、批次、用户审阅、父子裁决和进度。场景执行方必须交回同一运行、故事和场景身份下的结果及证据，确保事件采用、世界状态授权、读稿及父故事评估能核对。同一场景只使用一种执行机制。
- 切换前明确现有记录的版本识别以及只读、迁移或拒绝继续的策略。遇到旧机制中断的场景须保留原记录和占用证据，禁止当作空场景重新开始。当前阶段只确定迁移边界，工具数量、字段、持久化格式与旧记录处理方案由负责的阶段落实。

## 前置架构核查验证

使用仓库的 `pnpm run build:tests` 编译。故事侧运行 `run-workflow`、`tree`、`early-report`、`world-schedule`、`user-review` 和 `scenes` 测试，42 项通过。复用侧运行 `harness`、`agent-loop-tools`、`agent-loop-tool-recovery`、`session-persistence-recovery`、`subagent-persistent-in-process` 和 `persistent-character-creator` 测试，32 项通过，2 项真实模型测试按现有配置跳过。

后续各阶段按计划独立验证。正式接线前用现有故事级测试保住父子推进、只读诊断、排期和结算行为，用新机制的聚焦用例覆盖连续工具调用、角色资料隔离、世界构建回执及跨进程恢复。

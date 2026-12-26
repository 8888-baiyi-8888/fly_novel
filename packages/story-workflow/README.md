# 故事级工作流业务模块

[公共入口](src/index.ts)导出现行规划、故事执行和场景能力。[应用入口](../workbench/src/story/story-workflow.ts)负责可信装配。现行业务记录继续校验已有版本和证据。目录职责见 [AGENTS.md](src/AGENTS.md)。

故事入口由 [Story Workflow Manager](src/story-workflow-manager/AGENTS.md)管理执行权和批次，[Story Runtime](src/story-runtime/AGENTS.md)负责导演调用，[Story Execution](src/story-execution/AGENTS.md)核对决定、分派场景并形成回报。场景由 [Scene Runtime Manager](src/scene-runtime-manager/AGENTS.md)编排和恢复，[Scene Runtime](src/scene-runtime/AGENTS.md)负责单场领取和运行，[Scene Execution](src/scene-execution/AGENTS.md)处理操作和结算。导演侧的工具位于 [Scene Tools](../../packages/agents/src/story/scene-director/tools/AGENTS.md)。

当前模块管理单轮初步事件规划：调用方提供任务、已知事实和发展方向，导演返回事件初步安排或无可推进事件及原因。程序生成独立运行 ID 与事件 ID；计划不代表事件已发生，也不更新世界状态。导演和模型由[应用入口](../workbench/src/story/story-workflow.ts)装配。

### 读取父子故事

`readStory({ planRoot, collaborationRoot, protectedRoots }, planId, storyId?)` 查询多层推进记录。省略故事 ID 时返回根故事。结果包含保存的任务节点 `node`、直接上级 `parent`、从零开始的 `siblingIndex`、当前演绎或拆分安排 `decision`、可核实的回报 `result`，以及按拆分顺序排列、补充项在末尾的 `children`。根故事的上级和同层位置均为 `null`。

`readSettledStoryMaterials({ planRoot, collaborationRoot, protectedRoots })` 从正式回报发现已结算的直接演绎故事，校验规划、故事归属和回报，并返回描述、回报正文及按场景顺序排列的结算素材。版本 1 回报提供故事正文；版本 2 回报还提供经引用核对的场景正文。子故事阅读稿在回报形成前便可生成，素材入口以正式回报为准。

子项状态为 `planned`（安排存在，尚无推进决定或节点）、`cancelled`（上级已取消）、`incomplete`（开始推进但结算证据不足）或 `completed`（回报及其所需证据存在）。拆分故事核对评估与回报，直接演绎故事核对模拟经过与回报。目标节点缺失时可从上级的子项列表核查其安排。目标或上级记录缺失、身份或归属冲突、格式无效时抛错。该入口只检查所查故事的上级链及直接子项，不消费暂停批次。

### 保存和读取场景设置

从[场景查询模块](src/scene-execution/story-scenes.ts)调用 `createStoryScene(options, planId, storyId, { order, situation, preparation })`。目录配置沿用故事查询，故事必须已保存直接演绎决定。顺序使用故事内的正安全整数，处境与准备信息必填。程序按运行 ID、故事 ID 和顺序生成 `sceneId`，以 `<sceneId>.setup.scene.json` 在协作目录独占创建版本 1 设置。同一故事内重复使用同一顺序会占用同一场景身份，后一次创建抛错并保留原记录。

`readStoryScene(options, planId, storyId, sceneId)` 按身份读取并核对归属。`listStoryScenes(options, planId, storyId)` 按顺序升序返回该故事的场景。读取会拒绝身份、顺序或格式与文件不一致的记录。只有设置时返回 `pending`。旧运行没有设置文件时列表为空，旧模拟经过和回报仍通过故事记录读取。

### 独立场景运行

可信调用方通过 `openSceneRuntime(roots, options)` 创建场景运行入口，传入 `sessionRoot` 和导演运行函数。会话目录须为与故事业务和受保护资料目录隔离的现有绝对目录。在故事树的直接演绎回调中可将已保存场景的 `runId`、`storyId`、`sceneId` 交给 `run(task, signal?)`。Scene Runtime 从存储核对故事归属及初始设置，读取任务作为导演上下文，并传入 Session ID 和取消信号。应用层负责导演实例、模型和 Session 后端的装配及释放。见[应用入口](../workbench/src/story/story-workflow.ts)。

场景运行沿用版本化运行步骤记录。一次领取保存开场上下文和导演 Session ID，退出记录绑定同一 Session 并记录返回、失败或取消。JSONL Session 存放导演的模型上下文。仅有领取记录时，`inspect(task)` 返回 `started`，表示运行中或退出结果待核查。有匹配的退出记录时返回 `returned`、`failed` 或 `cancelled`。其中 `returned` 表示导演 Turn 已返回，场景结果仍由业务结算提供。

无领取记录时，任意已保存的场景结果（含 `unresolved`）对应 `{ status: 'blocked', reason: 'scene-result' }`，其余有效场景返回 `{ status: 'ready' }`。查询只读。启动时重新执行同样的检查，只有成功独占发布领取记录的一方才会创建导演 Session。

该入口供独立场景验证和业务工具接入。连续续场和恢复使用下文的 Scene Runtime Manager。示例见[故事树启动独立场景的测试](../workbench/src/story/tests/scene-runtime.test.ts)。

### 连续场景运行与恢复

应用通过 [`openSceneRuntimeManager(roots, config, options?)`](../workbench/src/story/story-workflow.ts) 装配导演，并调用 `run({ runId, storyId }, signal?)` 演绎一个直接演绎的最小子故事。`inspect({ runId, storyId, sceneId })` 只读检查已保存的场景。演绎 Turn 正常返回后程序自动结算，导演在单独的计划 Turn 根据前场结算、导演叙述和已保存的角色原话更新剩余列表与下一场设置。程序保存续场安排并立即启动下一场。规划完成时运行返回各场结果。故事层负责按最小子故事计数和暂停。

取消或异常退出后，以同样的故事身份调用 `run`。Manager 复用已保存的场景设置、结算及会话，从首个未结算场景继续。执行权由故事协作目录独占发布，异常接手使用同一机器与进程命名空间内的进程退出证据。无法确认原进程退出或导演及会话清理失败时返回阻塞诊断。已开始的世界工具缺少 Session 结果时，配置中的 `recoverWorldTool` 须按原 Session、Turn、Step 和调用 ID 只读核对业务回执，原请求无法核对时保留现场。

可选的 `requestAssistance` 为导演装配上级协助工具。`checkPermit` 提供只读排期核查，`withScenePermit` 可将演绎和结算作为一项排期任务执行，并可核对重入时已结算但回执缺失的任务。排期装配调用 `run(signal, permit)` 时显式交付场景角色许可，角色行动核对许可并仅接收自己获准的经历。已保存的剧情未决事项可通过 `unresolved` 提供给结算。[Manager 联调](../workbench/src/story/tests/scene-runtime-manager.test.ts)

从仓库根目录运行 `pnpm run test:scene-runtime -- <角色库目录> [角色名称] [供应商]` 验证本阶段的自动回归和真实模型演绎。单独验收正常演绎时使用 `pnpm run test:scene-runtime-real -- <角色库目录> [角色名称] [供应商]`。角色库目录为已有的 `world/characters`，库中只有一个角色时可省略角色名称，供应商默认为 DeepSeek。

真实模型验收从指定角色的现有档案出发，由故事导演规划、分派任务，场景导演自行决定安排几场以及何时结束。测试限定验收一个已完成的最小子故事，核对导演实际安排的场景结算、角色回复、独立会话、子故事回报和档案版本。固定的两场交接由自动回归另行验证。模型请求会携带所用角色档案及演绎上下文。测试记录写到临时目录，整条流程限时 10 分钟，单次请求超时沿用本机模型配置。[真实模型验收](../workbench/src/story/tests/scene-runtime-manager-real.manual.ts) · [Manager 自动测试](../workbench/src/story/tests/scene-runtime-manager.test.ts)

验收运行时，终端按 `[Agent 名称] 正文` 显示故事导演、场景导演和角色 Agent 的输出。角色使用档案姓名，有获准的世界构建委派时也显示对应 Agent 返回的正文。计划轮只显示工具核验通过的场景安排，首场尚未结算时计划工具会拒绝空列表。[Agent 输出监听](../agents/src/story/shared/agent-output.ts) · [计划工具](../agents/src/story/scene-director/tools/plan-scene-continuation.ts)

### 故事执行

应用通过 [`bindStoryScenes`](../workbench/src/story/story-workflow.ts) 绑定故事树分派的直接演绎任务，根据其背景、目标和约束提供场景导演、角色及排期配置。分派前核对任务与已保存的故事节点、上级决定和进度。

绑定返回的 `simulate` 可用于故事树的演绎回调。它重读每一场结算，从场景结果生成摘要、变化和未决事项，同时向故事导演提供带出处的角色回复和导演叙述。

场景导演可通过上级协助工具取得所属子故事的直接上级裁决。相同请求复用保存的结果。上级决定终止时，场景收尾为已终止，故事树保留发生过的经过并记录终止原因。

应用用 [`openStoryExecution`](../workbench/src/story/story-workflow.ts) 绑定已保存的规划和场景配置，通过 `inspect()` 核对进度，`advance(signal?)` 推进或恢复。执行权、批次起点和已核验的导演输出存入故事协作目录。中断批次沿用原数量，正常暂停后的下一批采用本次装配的数量。

[故事导演装配](../agents/src/story/story-director/runtime.ts)在创建实例时注册调用方提供的工具。调用方绑定当前任务，提交故事树决定前须持有该树的执行权。[故事执行测试](../workbench/src/story/tests/story-execution.test.ts)通过该入口验证工具调用。

| 工具 | 保存或返回的结果 |
| --- | --- |
| `submit_story_plan` | 保存初步事件列表或无事件的理由，由程序分配规划与事件身份。 |
| `submit_story_decision` | 保存当前子故事的拆分安排或直接演绎决定。 |
| `run_story_scenes` | 根据当前演绎任务返回重读并核对的摘要、变化、未决事项和场景证据。 |
| `submit_story_report` | 保存子故事回报，由程序关联已结算场景，并通过可信调用方取得直属上级回执。 |
| `submit_story_assessment` | 保存父故事评估或一项补充安排，要求已安排的子项均已完成或取消。 |

提交类工具以 `proposal` 接收结构化决定。`run_story_scenes` 接受空对象。工具定义见 [Story Tools 目录说明](src/story-execution/tools/AGENTS.md)。

正常演绎验收从该应用入口启动，重读已完成子故事的回报和直接上级回执，并按回报中的场景顺序核对结算、各场导演会话及角色回复。沿用上文的真实模型命令。仅运行 Story Execution 自动回归时，先运行 `pnpm run build:tests`，再运行 `node --conditions=fly-novel-test --test packages/workbench/.test-dist/src/story/tests/story-execution.test.js packages/workbench/.test-dist/src/story/tests/scene-runtime-manager.test.js`。

### 独立故事任务

可信调用方持有故事树执行权后，可用[应用入口](../workbench/src/story/story-workflow.ts)的 `runStoryDecision(options, { runId, storyId }, signal?)` 推进一个已分派子故事的演绎决定。Runtime 根据已保存的任务装配导演，并在一轮对话中提供 `submit_story_decision`。调用返回 `completed` 时附带重读到的决定。导演正常结束但缺少业务决定时返回 `needs-verification` 和 `decision-missing`。取消、装配和运行失败经异常传播，释放导演作用域后返回。

已获准直接演绎的子故事可通过同一应用入口调用 `runDirectStory(options, { runId, storyId }, configure, signal?)`。导演在同一轮内使用 `run_story_scenes` 取得已保存的模拟输入，再调用 `submit_story_report` 提交回报。直属上级在独立会话提供接收回执。完成结果返回按顺序关联场景结算的故事回报。导演结束但缺少演绎结果或回报时，返回 `needs-verification`，原因分别为 `simulation-missing` 和 `report-missing`。

重复调用优先重读已保存的决定、模拟输入或回报。场景和角色沿用各自的会话装配。执行 `pnpm run build:tests` 后，运行 `node --conditions=fly-novel-test --test packages/workbench/.test-dist/src/story/tests/story-runtime.test.js` 验证同轮工具调用、业务结果、会话恢复和资源释放。

### 正式故事运行

用[应用入口](../workbench/src/story/story-workflow.ts)的 `createStoryPlan(options, input, signal?)` 让导演通过工具保存初步规划。规划有事件时，用 `openStoryExecution(options, planId, configure)` 打开管理器。Story Execution 沿用故事树的任务分派、批次及证据核查，调用 Story Runtime 提交演绎决定、启动场景并回报、执行父级评估。父级补充安排进入同一故事树继续推进。上级终止时保存实际场景、裁决和回报，终止的子故事不计入已完成演绎数。

正式入口在取得故事执行权后核对入口归属。仅有规划时绑定 Story Runtime。已有绑定时沿用原执行方式，仍可核对的原入口运行保留树根、批次和已结算结果。旧审阅暂停、旧场景占用和不支持的记录格式通过 `inspect` 返回待核查原因，`advance` 拒绝接续。

每个 `StoryWorkflowManager` 实例绑定一个规划，同时接受一次 `advance`。调用 `close()` 后，正在推进的任务收到取消信号，管理器等待资源与持久执行权释放。关闭后的实例仍可 `inspect()`，继续推进须重新打开同一规划。

故事任务按已保存的规划、演绎决定、场景结算和回报推进。父故事闭合要求最终评估及与之对应的回报。任务缺少完成证据时返回 `needs-verification`。受控入口的 `advance` 将该次任务诊断放入 `runtimeIssue`，其中包含故事身份、阶段、缺少的业务记录、导演退出原因及适用的工具名、调用 ID、步数和错误码。之后调用 `inspect` 读取已保存的业务进度。

导演达到步数上限时重读业务记录，并在该次任务结果中返回 `director.reason = 'max-steps'`。已核对的提交可继续推进，缺少提交时保持待核查。取消和其他运行失败按异常传播。回报引用或评估与回报冲突时，核查原因包含受影响的故事标识。

### 用户审阅

首次打开一个新故事时，可在 `openStoryExecution` 的选项中设置 `review.policy` 为 `{ mode: 'wait' }` 或 `{ mode: 'timed', timeoutMs }`。省略配置时直接推进。审阅启用后，根故事和嵌套父故事会在保存初步拆分后、处理首个子项前返回 `awaiting-review`。可信调用方可通过 `review.alternatives` 提供同一批子项的合法替代顺序，原顺序是限时审阅的推荐项。

`inspect()` 返回当前等待的审阅，`inspectReview(storyId)` 只读查看指定父故事的记录和决定。可信应用用 `decideReview(storyId, reviewId, choice)` 提交 `{ kind: 'accept', optionId }` 或 `{ kind: 'cancel' }`。达到截止时间后可调用 `settleReview(storyId, reviewId)` 选用保存的推荐项。决定写入后调用 `advance()` 继续。取消生成该父故事的终止结果。重新打开暂停的运行时沿用原审阅策略、记录和期限。

### 业务证据诊断

`StoryWorkflowManager.inspectEvidence()` 从当前故事位置和已确认回报定位场景，返回故事进度、回报引用的场景顺序、已保存结算和阅读稿核对结果。阅读稿由同一组场景重建后与已发布正文比对。诊断标明缺失或不一致的稿件，由原业务入口按需补齐。

通过 `openStoryExecution` 的 `diagnostics.scene` 提供场景 `sessionRoot` 和适用的 `checkPermit`。排期装配使用 `withScenePermit` 时，诊断配置 `requirePermitReceipt: true`，以识别已结算但回执尚未写入的场景。场景诊断使用场景管理器的只读检查，无须执行装配或模型调用。

需要验证采用的世界事件和状态效果时，可信调用方通过 `diagnostics.world.required` 读取每场的预期操作、事件和状态版本，通过 `readReceipt` 读取业务服务核对过的已生效回执。回执还须携带对应运行、故事和场景身份。诊断会区分缺少可信读取能力、回执缺失、身份或版本冲突以及已核验。世界效果的授权、采用和状态应用由提供回执的可信服务负责。

### 显式开启下一轮

在已完成规划的管理器上调用 `startNextRound(requestId, input, signal?)`。可信调用方提供稳定的 UUID 请求 ID、更新后的任务资料及 `storySessionRoot`，并继续提供适用的排期和世界证据装配。入口核对根回报、最终评估、子故事引用的场景及配置所要求的排期和世界回执。上一轮未完成或必需证据待核查时拒绝开始。

返回值包含请求 ID、上一轮规划 ID 和已保存的新规划。相同请求和完成证据重读同一关联，输入、上一轮身份或完成证据变化时拒绝复用请求 ID。规划保存后中断时沿用预留的规划任务和会话，补写缺失的关联。使用返回的新规划 ID 打开管理器后可推进下一轮，上一轮结果可独立重读。

### 故事导演会话恢复

为受控入口或独立故事任务配置 `storySessionRoot` 启用 JSONL 持久化。目录须预先创建，并与规划、协作记录及受保护资料目录隔离。持久规划还需提供可信调用方分配的 UUID `planningTaskId`，重试沿用同一任务 ID 和输入。已有规划通过预留的规划身份重读。省略持久化配置的新任务使用内存会话。上级协助和回执的辅助调用使用独立导演作用域，恢复依据其既有业务记录。

会话绑定核对任务身份、记录根、当前任务依据和获准工具。已绑定的任务沿用原会话目录。绑定、执行权及原调用的恢复结果使用现有版本 1 的运行记录封装，未知版本由读取入口拒绝。会话检查点有确定结果时保留原结果，业务已提交时核对原调用并重建结果。场景任务已有现场时交给 Scene Runtime Manager 受管接续。其他工具仅在检查点证明原调用未开始时按原身份发起。已开始且结果无法确认时，返回 `recovery-blocked` 及原会话、轮次、步数和调用 ID。

### 场景导演调用角色

应用通过 `SceneDirectorConfig.characters(scene)` 提供角色存储、获准候选和角色模型。导演通过 [`call_scene_character`](../agents/src/story/scene-director/tools/call-scene-character.ts) 提交角色 ID、任务及可选的本轮新信息。[角色提示词插件](../agents/prompts/character-system-prompt/plugin.ts)使用应用传入的档案，本轮新信息随任务进入角色对话。角色用自然语言回应，工具将原文交给导演，Scene Execution 记录请求、档案版本、信息摘要和结果。成功结果关联角色 JSONL Session 中的本轮消息。

同一次场景运行内，角色首次被调用时创建独立 Agent 和会话，后续调用延续该角色的对话。运行失败时释放该实例，场景退出时由 Agent Manager 释放其余实例。见[场景工具集成测试](../workbench/src/story/tests/scene-tools.test.ts)。

工具每次执行前通过 `characters(scene)` 重新核对角色授权。移除候选会释放其 Agent 并拒绝后续调用。可信应用撤回曾交付的本场信息时，更新该候选的可选 `knowledgeRevision`，并只在后续任务中交付当前获准的信息。授权标记或档案版本发生变化时，仅重建受影响角色的会话。原会话仍可用于核对已有操作记录，新会话从当前档案和本轮任务开始。

### 场景导演委派世界构建

应用调用 [`openSceneRuntime(roots, config)`](../workbench/src/story/story-workflow.ts) 时，可通过 `config.worldSubagents` 绑定当前世界的专用 Agent。配置键使用现有 Preset ID，可选 `character-creator`、`world-basics`、`map-agent`、`organization-agent`、`history-agent`、`initial-situation-agent`、`world-development-agent` 和 `world-specific-agent`。每项配置提供 `sessionMode` 和 `create({ sessionMode, initial })`。创建回调调用对应的[应用装配入口](../../packages/agents/src/AGENTS.md)，返回子 Agent 及其释放方法。身份、世界目录、模型和 Session 由应用绑定。

场景导演只看到已配置的委派工具。导演在工具参数中提供任务和必要背景，工具通过现有 `persistent` Provider 运行子 Agent，并将返回文本交给导演。后续委派可恢复子 Agent 的独立会话。资料写入、待审状态和确认由对应专业 Agent 的现有业务入口管理。[场景工具联调](../workbench/src/story/tests/scene-tools.test.ts)

### 独立场景执行

可信调用方使用 `openSceneExecution(roots, { runId, storyId, sceneId })` 绑定由 Scene Runtime 领取的场景。`inspect()` 只读返回开场设置、导演 Session ID、已记录的操作结果、待核查的请求和当前场景结算。未领取或身份核对失败时拒绝打开。

可信装配通过 `operations` 为本场绑定获准的操作和处理器。`submitChange()` 接收操作名、稳定请求 ID、导演决定和可选 JSON 入参。服务先检查操作是否获准，再保存意图并分派给对应处理器。处理器校验其业务输入并返回实际结果、场景变化和证据引用，或返回业务拒绝。完成的操作可以只返回结果，例如角色答复。同一请求重读已有结果，内容冲突时拒绝。只有意图时返回对应的待核查请求 ID。

操作记录保存在故事协作目录，沿用运行步骤记录的外层格式，并关联导演 Session。场景执行内容按当前结构严格校验，旧格式会被拒绝读取，原文件保留。场景设置和最终结算沿用各自的格式。

启用 `allowSettlement` 时，`requestEnd({ requestId, unresolved? })` 可显式结算。服务从已确认的变化生成结果，并保留请求中的剧情未决事项。如果一个已提交的变更尚缺结果，调用立即返回 `needs-completion` 和该变更请求 ID。已有结算结果且只缺执行回执时，相同请求核对已有结果并补齐回执。只有结算请求而结果缺失时，返回对应的待核查请求 ID。

### 保存模拟结果并形成故事回报

多层推进将当前 `runId` 和 `storyId` 提供给可信模拟器，供它调用 `createStoryScene` 保存设置，再使用当前调用的 `recordSceneResult(sceneId, { status, simulation })` 保存结果。模拟器应等待每次写入，`simulation` 使用已有的模拟经过格式，包含摘要、变化、未解决事项和依据。只有当前子故事已保存设置的场景可独占写入 `<sceneId>.result.scene.json`。结果文件使用版本 1，保存后由场景查询返回原始记录及状态。状态 `completed` 表示正常结束，`terminated` 表示提前终止且已结算截至终止的经过，`unresolved` 表示结果未决且需要核查。每个场景只写一次，结果保存后可继续处理同一故事的其他场景。

模拟器返回后，程序重读该故事的所有设置和结果。存在待演绎或未决场景时停止形成回报。全部场景结算后，导演获得各场景的模拟原文和模拟器返回的故事级汇总。故事级模拟记录写入后，创建入口拒绝追加场景。场景结果和故事回报分别保存，模型回报失败时仍可单独读取原始场景。

每次写入已收尾且无未决事项的场景时，协作目录下的 `substories/substory-<故事ID>.md` 按场景顺序更新。每个直接演绎的子故事仅有一份稿件，可在故事回报形成前阅读。稿件可从已保存的场景设置及结算补齐。

含场景的直接演绎回报使用版本 2，在 `sceneIds` 中保存按顺序排列的引用。调用方可用 `readStory` 的 `result.sceneIds` 逐项调用 `readStoryScene`。每次写读回报时核对场景归属、顺序和结算证据。携带版本 2 回报的暂停快照也使用版本 2，现有版本 1 的回报和暂停文件继续可读。没有场景记录的模拟流程仍按原格式保存。故事级批次计数仍在子故事回报保存且重读后发生。

### 核查运行进度

`inspectStoryProgress(options, planId)` 只读重查规划、推进树和最新批次，目录参数与 `readStory` 一致。返回 `not-started` 表示只有规划，`paused` 表示有已核验且未消费的正常暂停，`needs-review` 表示运行尚无可用暂停或存在证据缺口，`completed` 表示根故事及此前推进结果均已核对。运行中的查询可能读到部分写入，结果仅反映本次观察。

结果按可用证据返回当前待核查故事 `current`、可定位的下一项 `next`、当前故事的场景 `scenes`、已确认回报 `confirmed` 和最新批次号 `batch`。其中 `completedCount` 是本轮已核实的直接演绎数量，同一个故事的多个场景只计一次，提前终止的故事不计。可以通过已确认回报中的 `sceneIds` 重读场景。在 `needs-review` 状态下按 `reason` 核对已有记录，可能已经保存了个别场景结果，但仍缺故事回报。Session 内容不参与进度判定。

`paused` 提供可继续的批次。查询为只读，`openStoryTreeExecution` 的 `advance()` 会再次核对推进栈、已结算后代的场景与回报及下一项是否已开始，再独占领取推进位置。缺失证据、存储中已有后续推进文件或领取后未形成新暂停时，保留现有记录供核查。

### 记录版本

规划、场景设置和场景结算使用格式 1。故事回报和批次暂停使用格式 1 或 2。角色工具通过 Scene Execution 保存请求和结果。读取遇到已退役的格式，或同一场景存在旧角色参与、互动或事件文件时，停止并保留原文件。

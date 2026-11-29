# 应用配置与依赖组装

世界初始化可信部署可用 `mainMaxSteps` 设置主 Agent 每轮最大步数，各专用 Agent 配置可用 `maxSteps` 设置各自每轮上限；省略时使用 Agent Loop 默认的 10 步，提供的值必须是正整数。达到上限时报告 `MAX_STEPS`，已保存资料保留；恢复同一 Session 后可根据实际成果继续，不自动重试或证明任务完成。

`createOrganizationReferenceResolvers` 为可信组织存储绑定同世界的地图和人物引用校验，验证服务根目录属于工作区配置并复用已有存储句柄；调用方负责保持句柄有效并关闭它们。引用核验面向可信规划者，不能代替故事角色的读取授权。人物索引查询只在调用前后检查取消。

`createHistoryAgent` 根据可信世界配置和特殊 Agent 身份绑定历史负责人目录；`events/` 和 `candidates/` 必须预先存在。应用可借用同世界地图、人物和组织存储句柄核验引用；借用句柄由调用方持有和关闭，未提供解析器时关联引用无法核验。Session、目录服务和单可信写入进程要求与其他专用 Agent 一致；历史工具可读取完整事件，不是故事角色的认知视图。

世界初始化入口可选配置 `historyAgent`，为主 Agent 装配 `delegate_history` 并在启用资料目录时绑定历史负责人；未配置时不暴露该委派。历史 Agent 的文件保存、目录登记和回复均不代表用户确认。会话恢复不能证明历史任务完成。

`createCharacterCreator` 在角色专属根的 `relationships/` 下保存人物关系，首次使用时创建该子目录；已有角色索引和资料保持原格式。角色创建 Agent 装配人物关系工具和初始化更新工具，读取本人角色服务核验关系端点；已确认角色、已有候选和版本冲突按人物服务的规则拒绝直接覆盖。关系和角色资料保存不代表用户确认。调用方须确保同一世界只有一个可信写入进程，Agent 释放时先关闭工具作用域，再关闭人物关系和角色存储。

人物与关系的双世界固定替身走查和真实模型检查见[验证指南](../../docs/cookbook/character-relationships-validation.md)。

历史 Agent 的双世界委派走查及真实模型检查见[历史 Agent 验证指南](../../docs/cookbook/history-agent-validation.md)。

初始局势入口 `createInitialSituationAgent` 按可信世界、负责人目录和 Session 装配局势插件；可借用同世界历史、地图、组织和人物只读句柄。世界初始化部署配置可提供 `initialSituationAgent`，主 Agent 获得 `delegate_initial_situation`，不获得局势写工具。调用方负责准备负责人目录中的 `overviews/`、`situations/`、`candidates/` 和 Session 根，并等待 Agent 释放；已有目录服务可共享身份绑定。目录登记和保存不等于用户确认。

双世界固定替身和真实模型样例的运行方式与限制见[初始局势验证指南](../../docs/cookbook/initial-situation-agent-validation.md)。

世界发展规划入口 `createWorldDevelopmentAgent` 使用可信世界、负责人目录、Session 和联合规划插件，按配置借用初始局势、历史、地图、组织与人物的只读句柄。世界初始化部署配置可提供 `worldDevelopmentAgent`，主 Agent 使用 `delegate_world_development` 委派，不获得规划写工具。调用方准备[规划插件说明](../agents/plugins/world-development/README.md)列出的子目录和独立 Session 根，并负责借用句柄的生命周期。规划保存或目录登记不代表用户确认。

双世界固定替身与真实模型样例的命令和范围见[世界发展规划验证指南](../../docs/cookbook/world-development-agent-validation.md)。

世界专有内容入口 `createWorldSpecificAgent` 使用可信世界、负责人目录和 Session 装配[专有内容插件](../agents/plugins/world-specific/README.md)，按配置借用地图、组织、人物、历史、初始局势和世界发展规划的只读句柄。世界初始化部署配置可提供 `worldSpecificAgent`，主 Agent 使用 `delegate_world_specific` 委派，不获得专有写工具。调用方准备 `topics/`、`items/`、`candidates/` 和独立 Session 根，并管理借用句柄的生命周期；保存与目录登记不等于用户确认。

双世界固定替身和真实模型样例的运行方式及限制见[世界专有内容 Agent 验证指南](../../docs/cookbook/world-specific-agent-validation.md)。

可信应用可通过 `references` 借用已打开的地图和组织存储，并提供完整 `workspaces` 配置；主 Agent 的世界工作区入口提供世界配置。装配时校验世界 ID、负责人身份和目录，角色创建 Agent 只获得地图、组织的规划者只读工具，不能通过这些工具修改其他模块。借用句柄及其文件后端由调用方保持有效并关闭；角色创建 Agent 不自动打开、共享或关闭地图和组织 Agent 的存储。未提供引用时不注册相应结构化查询工具。此规划者视图不是故事角色的权限过滤，普通文件读取权限仍由工作区配置和调用方控制。

`createOrganizationAgent` 从可信世界配置中按特殊 Agent 身份取得组织根，调用前须建立真实的根目录及其 `organizations/`、`relations/`、`memberships/` 子目录；Session 根不能与任何传入世界读取根重叠。调用方提供世界和 Agent ID、Session ID 与模式、模型适配器及单可信写入进程保证，使用后须等待 `dispose()`。组织工具只在初始化期间读写，目录登记与成果保存分别报告；Session 恢复对话不证明业务完成。

组织配置可通过 `references` 提供可信应用持有的地图和角色存储及对应负责人身份，以核验同世界引用；这些句柄必须在组织 Agent 使用期间保持有效，仍由调用方关闭。未提供对应服务时，已关联引用无法核验，组织 Agent 可保存未关联线索。地图 Agent 自己打开的存储句柄不会自动共享给组织 Agent，若应用选择共享，须显式提供同一存储句柄，不能重复打开被占用的地图存储。

世界初始化入口同时配置地图 Agent 与其他引用地图的专用 Agent 时，由世界级共享地图存储向地图 Agent 提供读写能力，并向人物、组织、历史、局势、发展规划和专有内容提供各自已有的只读查询或引用核验能力；子 Agent 结束不会关闭共享地图，主 Agent 释放时等待子运行结束再关闭共享存储。此模式不能同时提供外部地图引用。独立入口仍由调用方负责显式借用的存储生命周期。

世界入口配置组织 Agent 时，共享组织存储供组织 Agent 写入及人物、历史、局势、发展规划和专有内容的只读工具或引用核验使用；不能同时提供外部组织引用。配置角色创建 Agent 时，人物及关系存储由世界入口持有并供引用方查询，组织核验人物时按需获取人物存储；不能同时提供外部人物或人物关系引用。

世界入口配置历史 Agent 时，历史存储由世界入口持有，历史 Agent 借用写入，局势、世界发展规划和专有内容按需借用历史引用；不能同时为这些消费者提供外部历史引用。关闭时先等待子 Agent，再按引用依赖关闭存储。

世界入口配置初始局势 Agent 时，其存储同样由世界入口持有，世界发展规划与专有内容可借用局势引用；不能同时提供外部局势引用。

世界入口配置世界发展规划 Agent 时，其存储由世界入口持有，专有内容可借用规划引用；不能同时提供外部规划引用。

世界入口配置世界专有内容 Agent 时，其存储也由世界入口持有，并在规划存储之前关闭；独立入口自行持有自己的存储。

共享地图与组织的[真实模型样例](tests/shared-world-storage-real.test.ts)需显式启用真实模型测试及有效的本机模型配置。该样例在隔离目录保存测试成果，结果仍须人工审阅。

跨模块第一版总览的双世界固定替身及真实模型样例见[整合验证指南](../../docs/cookbook/world-initialization-integration-validation.md)；真实模型样例只覆盖地图、组织、总览与会话恢复。

世界入口的部署配置可提供 `organizationAgent`，字段为 `agentId`、`sessionId`、`sessionMode`、`sessionRoot`、`provider`、`model`、`adapter` 及可选 `references`。组织身份不能与其他专用 Agent 相同；配置后主 Agent 获得 `delegate_organization`，组织写工具由组织 Agent 持有。启用目录时共用世界目录服务并绑定组织身份；父 Agent 关闭时取消并等待子运行释放。提示词指导职责和成果核查，不能保证真实模型遵循。

组织 Agent 的双世界固定替身走查和真实模型检查见[组织 Agent 验证指南](../../docs/cookbook/organization-agent-validation.md)。

`agents/` 分别提供世界初始化主 Agent、角色 Agent、导演 Agent 和写作 Agent 的创建函数。各创建函数从本机 DeepSeek 配置创建适配器，以当前工作目录为授权目录，并按各自工具列表逐项注册；单项失败时记录错误并继续创建。每次创建独立实例，调用方使用完毕后调用返回的 `agent.dispose()`。世界初始化主 Agent 使用当前目录下 `src/agents/world-initialization-main-agent/skills`，要求以仓库根目录启动；Skill 样例不随构建自动复制。

导演入口接收调用方通过 `agent.run({ prompt })` 提供的故事任务和背景，返回建议文本；失败或取消会向调用方报错，调用方仍须等待 `agent.dispose()`。该入口不自动读取世界资料、调用角色或保存故事。

`createStoryPlan` 由可信调用方提供现有隔离记录目录、全部受保护目录、模型适配器以及任务、事实和发展方向；它调用导演，校验并保存初步事件或无可推进事件的原因。`readStoryPlan` 按运行 ID 重读，记录格式及失败处理见[故事模块说明](../story-workflow/README.md)。输入由调用方提供，不自动读取世界资料；模型调用可能产生费用，规划不会执行事件。

`bindStoryWorld` 借用已打开的初始化应用，绑定校验过的世界、交付 ID 和可读目标。`readDelivery(targets)` 校验同世界审阅身份和所选正文摘要，返回历史正文、来源版本、范围说明和获准目标的暂留候选摘要。缺失正文、越权、交付未覆盖和损坏会明确报错。外层调用方负责关闭初始化应用。见[故事资料入口](../story-workflow/legacy/world/story-world-materials.ts)。

`prepareStoryWorldInput` 在规划前读取调用方选定的交付目标、当前目录路径与 revision，以及带来源和版本的固定局势。函数自行关闭目录绑定和服务，遇到版本漂移拒绝形成输入。保存和继续规则见[世界绑定规划](../story-workflow/README.md#世界绑定规划)。

世界绑定故事的子导演可以返回 `mapNeed`。可信模拟器在创建场景前调用 `inspectStoryMapScene`，将需求与计划和直接演绎决定核对，按明确授权的城市与层面读取地图。核查记录由 `readStoryMapCheck` 按故事和核查 ID 重读。地图存储由调用方持有，范围外地点的正文不进入核查结果。见[场景地图入口](../story-workflow/legacy/scene/story-map-scene.ts)。

`requestStoryMapProposal` 重查缺口来源版本后启动一次临时地图 Agent。只把授权城市和已核实城门的正文传给 Agent，模型无地图、目录或文件工具。调用方提供模型、超时和取消信号。`readStoryMapProposal` 重读结果。只有占用而没有结果时报告 `pending`，保留核查线索。见[地图提案入口](../story-workflow/legacy/scene/story-map-scene.ts)。

`createStorySceneWithMap` 重读核查并验证交付与地图版本。现有资料充分时直接创建场景。需要提案时，调用方通过可信审阅检查适用条件及与闭门规则等约束的冲突，并须明确采纳。已保存场景可追溯核查和提案，普通 `createStoryScene` 会拒绝绕过已登记的地图需求。见[场景资料入口](../story-workflow/legacy/scene/story-map-scene.ts)。

`readStorySceneWorldEvidence` 按运行、故事和场景 ID 重读历史规划来源、核查和采纳记录，使用故事记录目录即可。未结算的地图需求由 `inspectStoryProgress` 标为待核查，处理中断沿用故事工作流现有的继续限制。见[第四阶段验收](../../docs/workflows/story-workflow/story-workflow-stage-4-world-materials-plan.md#固定替身验证)。

`bindStoryCharacters` 绑定直接演绎子故事、选定世界人物根和可信候选。调用方持有人物存储。`selectStoryCharacters` 使用当前待演绎场景和调用方选定的候选子集调用子导演，只提供候选身份、名字和到场依据。应用检查选中身份、场景和档案版本后分配参与请求 ID。见[参与绑定](../story-workflow/legacy/scene/story-character-participation.ts)。

绑定的 `prepare` 接受同一实例签发的参与请求和可信应用提供的逐角色认知授权。持久来源校验授权角色、场景、版本和文本片段，固定资料保留其明确来源和版本。角色认知输入使用这些片段与认知类别。导演原始邀请不作为角色可见材料。

`openStoryCharacterRuntime` 在子故事内按角色惰性装配实例并持有内存 Session。调用方提供每个角色的可信插件配置和版本，配置变化时更新版本。响应前重新检查认知，历史来源的授权不能确认时重新装配并开启新会话。`respond` 返回结构化结果，调用方在子故事退出前等待 `close()`。见[角色运行器](../story-workflow/legacy/agents/story-character-runtime.ts)。

`respond` 启动前独占保存参与请求，重复提交相同请求只重读结果。场景使用绑定的 `list(sceneId)` 读取获准角色的参与状态及响应，包含发言渠道和目标受话者。是否被其他角色感知由后续场景处理决定。`readPrivate` 需要调用方在绑定时明确授予角色权限，才能读取认知片段、原邀请与私有响应。见[记录格式](../story-workflow/README.md#角色参与记录)。

`openStorySceneInteraction` 从角色参与记录创建有序的场景事件。`decideStorySceneInteraction` 调用子导演，对每个在场角色判断感知并选择下一位。已用的独立触发从导演的可选条件中移除，同一角色可以接着处理自己获准观察到的行动结果。返回内容来自原发言或已确认的行动结果。`trace` 可查事件和已验证决定。见[场景互动记录](../story-workflow/README.md#场景互动记录)。

`runStorySceneInteraction` 从首个角色响应推动场景，复用调用方持有的角色运行器。调用方提供每次事件的条件、角色授权和本批事件上限。同一响应含公开发言和私语时，须逐角色逐条提供听闻条件。达到上限可携带相同起点再次推进。等待、复核、结束和角色结果未明都会返回明确状态。结束后由可信模拟器沿原入口保存场景结果。

`openStoryEvents` 采用绑定世界及运行中已有完整互动证据的结算场景。`openStoryConvoyState` 绑定独立状态根和单支商队，`prepare` 查已采用事件中的成功行动及期望版本，由可信调用方验证是否为指定商队和地点。获准操作另行保存，以操作 ID 重读。见[事件记录](../story-workflow/README.md#已采用的场景事件)。

调用方可显式 `apply` 已获准的操作，并用 `inspect` 按操作 ID 核查实际版本与结果。向 `runStoryTree` 和 `continueStoryTree` 提供状态句柄的 `progress`，父子导演会依据已采用事件及核实过的当前状态推进。与所选状态有关的获准操作尚未应用或回执无法核实时，程序在发起相关评估前停止。见[故事状态证据](../story-workflow/README.md#商队运行状态)。

`runStoryCollaboration` 由可信调用方指定已有规划及其中一个事件、独立记录目录、模型和模拟器；程序创建独立父子导演实例，由父导演交付任务，子导演组织模拟并根据模拟经过形成回报，父导演接收后保存结果。`readStorySimulation` 可核查已保存的模拟经过，`readStoryCollaboration` 读取完整协作结果；记录、失败及不自动重试的边界见[故事模块说明](../story-workflow/README.md)。本入口不接入真实角色、场景演绎或世界状态，也不推进下一个兄弟故事。

`runStorySiblings` 在同一规划中顺序处理兄弟故事，将之前的模拟回报提供给父导演决定是否继续、调整或取消；`readStorySiblingDecision` 读取已保存的决定。中断或失败后不会自动重试，同一规划也不会自动再次启动兄弟推进。

`runStoryTree` 基于已有规划逐层拆分和顺序推进故事，下级结束后回报直接上级；最小故事由调用方提供的模拟器演绎。它与 `runStorySiblings` 使用同一规划的独占运行记录，同一规划不能重复启动。失败后保留文件供核查，不自动恢复。

`runStoryTree` 和 `continueStoryTree` 接受可选的 `limit`，默认每批完成 5 个最小子故事。收到 `kind: 'paused'` 时，将返回的 `batch` 和原规划 ID 传给 `continueStoryTree`，可重新指定本次数量。收到 `kind: 'review'` 时进入父故事安排审阅。收到 `kind: 'result'` 表示整轮已结束。`completedCount` 表示本批完成数量。

多层推进的模拟器可以调用 `await reportEarly({ id, situation })` 汇报重大情况，`id` 为本子故事内稳定的 UUID。模拟器须等待决定，再按 `action` 继续、应用 `direction` 调整演绎，或结束演绎并返回已发生的模拟经过。同一 ID 和相同内容可重复读取本次决定。决定调用失败时应结束当前模拟并传播错误。

`readStoryRoundResult` 重新读取并核对已结束整轮的结果及评估。用户选择继续演化时，调用 `createNextStoryPlan`，传入上一轮规划 ID 和更新的 `PlanInput`。入口先核对上一轮的根故事、结果和评估，再用新资料建立独立规划。暂停的轮次应使用 `continueStoryTree`。调用方负责提供新一轮已知事实和发展方向。

`readStory` 从可信记录根按规划和故事 ID 重读任务、直接上级、同层位置及下级进展。省略故事 ID 时读取根故事。参数及状态见[读取父子故事](../story-workflow/README.md#读取父子故事)。

`inspectStoryProgress(options, planId)` 从已保存的故事、场景、回报和批次证据核查当前位置。可继续的状态为 `paused` 和 `review-ready`。见[进度状态与续跑条件](../story-workflow/README.md#核查运行进度)。

### 故事完整运行与恢复

正式 Node.js 入口为 [openStoryRunWorkflow](story-run-workflow.ts)。调用方提供已绑定的世界初始化交付、真实且隔离的运行、规划及协作目录、导演适配器、人物装配和审阅设置。需要地图、共享商队状态或并行排期时，配置相应可信入口，并在配置语义变化时更换 `configurationVersion`。应用借用资料和调度句柄，拥有本轮导演及角色作用域。关闭时先等待运行服务的 `close()`，再释放借用句柄。

1. 用调用方持有的稳定 UUID 和可信资料选择调用 `start(runId, selection)`。同一请求读回原规划。需要提前登记世界排期时，可用返回的规划 ID 绑定场景排期。
2. 用 `diagnose(runId)` 只读查看状态和证据版本。准备就绪、普通批次暂停、审阅已确认或结果待核查时，可调用 `advance(runId, version)`。入口重新核对对应位置，只补做可核验的步骤。正在等待审阅时，用 `submitReview`、`settleReview` 或 `refreshReview` 显式处理。
3. 重开用相同目录和配置，按原 ID 读取。状态待核查时，检查场景、角色参与、排期与操作回执。已有角色领取而缺少有效响应时，继续会停在相同位置。整个轮次结束后，可调用 `startNext(previousRunId, newRunId, selection)` 生成附带前轮结果摘要的新规划。

正式运行可通过 `execution.scene.directScenes` 让子导演验收每场结果，并在同一个子故事下安排续场。该模式当前供不带世界排期和商队状态写入的运行使用。固定替身样例通过 `pnpm run story-run-example` 创建新记录目录并停在审阅。输出中的 `root` 是重开所需目录。构建后，可分别执行以下命令观察跨进程继续。

```powershell
$runDirectory = '替换为样例输出中的 root'
node dist/app/story-run-example.js $runDirectory inspect
node dist/app/story-run-example.js $runDirectory approve
node dist/app/story-run-example.js $runDirectory advance
node dist/app/story-run-example.js $runDirectory next
```

样例使用固定交付和模型替身，真实启动需由可信调用方装配实际配置。记录和恢复依据见[统一运行记录](../story-workflow/README.md#统一运行记录)。

#### 接续真实模型的初始化样例

`pnpm run story-run-real -- <初始化样例目录>` 从 [世界初始化完整样例](world-initialization-full-example.ts)生成的唯一已确认交付读取设定、地图、历史、初始局势和故事线资料，使用本机 DeepSeek 配置生成故事规划。应用选择已交付的一名角色，由子导演根据需要安排场景。故事记录与初始化目录隔离，首次运行停在待审阅状态。程序输出初始化交付 ID、模型和新故事记录目录。

从构建产物重开时，依次指定原初始化目录和故事记录目录。操作 `inspect` 显示状态，`approve` 采用审阅中的推荐顺序，`advance` 调用真实导演和角色推进并保存结果。每次最多完成一个最小子故事。初始化样例所用的原世界与交付保持可独立重读。

```powershell
$initialization = Read-Host '初始化样例目录'
pnpm run story-run-real -- $initialization
$story = Read-Host '上一步输出的故事记录目录'
node dist/app/story-run-real.js $initialization $story inspect
node dist/app/story-run-real.js $initialization $story approve
node dist/app/story-run-real.js $initialization $story advance
```

首次生成规划会将入选交付正文提供给本机配置指定的模型服务。推进演绎时，角色模型还会收到该角色自己的档案片段和当前处境。若启动在模型返回前中断，使用原故事记录目录及 `start` 继续规划。

#### 手动验收一个完整子故事

[真实模型手动测试](tests/complete-story-real.manual.ts) 从现有的单子故事规划继续，核对该子故事的正常场景结算、采用事件和上级回执。通过后打印 `stories/substories/substory-<故事ID>.md` 的路径。每次场景结算都会更新同一个子故事文档。

```powershell
pnpm run test:story-run-real -- $initialization $story --approve
```

待审阅时，`--approve` 表示你接受当前推荐的安排。已经确认时可省略该参数。测试会调用本机配置的真实导演与角色，发送入选的世界资料和角色获准片段。该测试需手动运行。

角色回应后，子导演先根据行动结果判断是否需要下一回合，互动可结束时再核对当前场景目标。场景收尾后，子导演按已结算的情节决定结束子故事或续场。依据不足时保留待核查位置。`evolve <子故事数> --approve` 自动跨互动批次及场景，按这次新完成的直接演绎子故事计数。中断后重读已保存的回应、行动和续场决定。

连续多轮、结果检查与中断恢复的可复制命令见[曲水城真实模型测试指南](../../docs/cookbook/story-run-real-validation.md)。

当前轮结束后，用同一个初始化目录和故事记录目录开启下一轮。可在 `next` 后传入一条可选的情节目标。

```powershell
pnpm run story-run-real -- $initialization $story next '沿着已记录的水位变化开展后续调查'
pnpm run test:story-run-real -- $initialization $story --approve
```

`next` 读取上一轮已采用的事件，把角色已完成的行动作为新一轮规划依据，并停在待审阅。后续命令默认操作最新一轮，原规划、回报和 Markdown 保存在同一目录。旧版真实试跑已完成的轮次可读取并用作新版下一轮的起点，仍在进行的旧轮次保留供核查。模型调用中断时，以相同参数重跑可继续尚未保存的后续规划。

使用 `node dist/app/story-run-real.js $initialization $story export` 导出可供后续写作的 `writing-*` 目录。打开其中的 `README.md` 按顺序阅读，编号文档各对应一个子故事并收录其已结算场景。后续协作直接编辑这份独立副本。

### 世界时间与并行故事

从 [story-workflow.ts](story-workflow.ts) 调用 `openStoryWorldSchedule(roots, options)`，绑定一个世界、独立真实的排期目录和最大并发数。同一可信写入进程持有该世界的调度器；故事运行沿用原规划和协作根。应用通过 `openWindow` 定义世界时间基准、范围、起始角色位置和获准通行证据，再通过 `revise` 登记并批准场景区间、参与角色、资源及依赖。变更须携带上一版号。调用 `view` 查看等待原因、审阅批次、领取和结算状态，按版本调用 `read` 可查历史。

各条故事线分别调用 `runStoryTree` 或原批次继续入口，保留各自的父子推进顺序。模拟器先保存场景设置，再调用 `execute(slotId, { storyId, sceneId }, callback, signal)`。只有已获准的回调才调用角色、组织互动、保存该场景结果或应用其状态变化。等待前置结算或用户审阅期间，其他独立场景可照常推进。可信应用通过 `routeStillValid` 复核会变化的路线版本，通过 `endingPositions` 从已结算的结果核定移动后的位置。省略结束位置回调时，应用将已声明的场景位置作为结束位置，适用于静态场景。

可用 `allowExperience` 按角色和目标场景核准引入当前时间窗中已结算的经历。角色装配会在实际参与前重读这些证据。应用如启用共享商队状态，在调度器绑定 `convoy` 配置，登记场景的读写权限，并向需要这一状态的故事线提供 `schedule.progress(runId, signal)`。在获准回调内通过既有商队入口准备及应用变化，按第七阶段的授权和回执要求执行。

主动取消尚未领取的排期使用 `cancel`。关闭时从回调外等待 `close()` 完成，待执行或等待中的调用收到取消。重开后通过 `reconcile(slotId)` 重读已领取场景的现存证据，只在结果齐备时完成结算。对查无角色调用、互动或结果的场景，可明确选择 `cancel-empty`。有部分记录但缺少结算依据的场景保留待核查。时间窗的关闭条件和版本约定见[世界时间记录](../story-workflow/README.md#世界时间记录)。

### 父故事安排审阅

从 [story-workflow.ts](story-workflow.ts) 使用以下可信应用入口。开新轮次时设置 `review.policy` 为 `{ kind: 'timed', durationMs: 30_000 }` 或 `{ kind: 'indefinite' }`。默认关闭。应用可通过 `review.propose` 根据保存的子故事、父任务和状态返回允许的排列、依赖及推荐项。省略时提供继续初步安排。继续时传入同样的模式，以及原世界状态来源和目标（如启用）。

1. 用 `inspectStoryProgress(roots, runId)` 查找最新审阅批次。用 `readStoryReview(roots, runId, batch)` 重读目标、约束、初步安排、可选顺序、推荐理由、截止时间和既有决定。
2. 将用户看到的 `reviewId` 和 `version` 交给 `submitStoryReview(options, runId, batch, expected, choice)`。用户选择用 `{ kind: 'select', optionId }`，终止此次推进用 `{ kind: 'cancel' }`。若有状态来源或目标，决定入口使用相同的 `worldProgress` 和 `worldObjectives`。关闭界面保留审阅。
3. 对限时审阅，应用可在截止时调用 `settleStoryReview(options, runId, batch, expected)`。应用重启时先读批次，再结算已到期的等待。时钟默认是 `Date.now`，测试可在运行的 `review.now` 及决定入口的 `options.now` 注入固定时钟。读取与结算各自独立，等待期间释放导演资源。
4. 在选项决定保存后调用 `continueStoryTree(treeOptions, runId, batch)`。通过 `readStory` 查询采用的选项引用和实际顺序。状态升版使原决定过期时，调用 `refreshStoryReview` 固定同一来源的新版本，有自定义选项时重新提供 `propose`。使用返回的新批次展示并取得决定。

一个可信应用进程负责调度同一记录根的写入。用户选择、明确取消和超时在同一个决定入口边界内竞争。批次领取后若中断且缺少后续推进证据，进度核查返回 `needs-review`，应用保留现有资料供核查。文件格式及状态见[审阅记录](../story-workflow/README.md#父故事安排审阅记录)。

`createStoryScene` 为已确定直接演绎的子故事保存一个待演绎的场景。`readStoryScene` 按场景身份读取，`listStoryScenes` 按故事和顺序列出场景状态及结果。模拟器可通过 `recordSceneResult` 提交当前故事的场景模拟经过，已结算的场景可从故事回报追溯。见[场景设置](../story-workflow/README.md#保存和读取场景设置)和[结果记录](../story-workflow/README.md#保存模拟结果并形成故事回报)。

从仓库根目录运行 `pnpm run story-workflow-debug`，可用本机配置的 DeepSeek 测试整轮导演调用。样例每批最多完成一个最小子故事，并自动接续暂停批次。终端会显示运行记录目录，按 Ctrl+C 可取消。默认限时十分钟，也可用 `pnpm run story-workflow-debug deepseek 20` 改为二十分钟。场景由调试模拟器提供，导演回复来自真实模型。 [调试入口](story-workflow-debug.ts)

`createWorldInitializationAgentWithWorkspace` 接收可信应用显式指定的现有 `viewRoot`、`draftRoot` 和 `confirmedRoot` 绝对目录；创建前校验其真实路径与可写范围。它注册文件、搜索和委派工具，主 Agent 只能修改草稿根，通用子 Agent 只读；可选的角色创建 Agent 使用下文所述角色资料服务。已确认根不能与上游平台临时可写根重叠。内置 Skill 来源单独授权，Skill 正文可加载，但其资源路径不会因此自动成为文件工具的读取范围。该入口要求以仓库根目录启动，并适用于可信本地工作区；路径检查不能抵御恶意并发替换或硬链接。它不实现世界资料确认和持久化流程。

受控工作区为主 Agent 注册 `save_first_world_plan`：接收完整方案正文，在主 Agent 草稿根以独立名称创建带待审标题的 Markdown 文件，返回相对路径；创建条件禁止覆盖已有文件。结果为 `unknown` 时保留目标路径和错误信息，调用方须先核查实际状态，不能直接断定保存失败或成功。工具不会确认世界事实，也不验证正文完整性；是否在完整整合后调用及如何引用角色成果由主 Agent 决定。

受控入口根据实际工作区目录为主、子 Agent 分别注册文件权限提示词：主 Agent 获得草稿目录和路径示例，子 Agent 获得只读说明。提示词用于指导模型，实际访问仍由文件后端和读取授权检查执行。

`createCharacterCreator` 创建独立角色设定创建 Agent。可信应用显式提供世界和 Agent 身份、Session ID 及新建或恢复模式、现有的读取根、角色资料根、Session 根、模型适配器与默认生成数量；应用须在重新创建时提供相同的世界、Agent 和 Session ID。入口由三者派生存储用 Session ID，避免不同身份复用同名会话。角色根必须位于读取根内，Session 根与读取根不得重叠；角色根仅在明确指定初始化且为空时创建索引。Agent 注册角色资料工具及授权范围内的只读文件和搜索工具，返回的句柄负责运行、取消和等待释放。调用方必须 `await dispose()`，并确保同一世界没有其他进程同时写入；进程内相同身份或 Session 不允许并发启动。该独立入口不验证其他 Agent 的目录关系。

`createWorldBasicsAgent` 使用可信调用方提供的全部世界配置、世界 ID 和特殊 Agent ID 绑定世界基础信息 Agent 的读取根与专属目录；Session 根不得与任何传入世界读取根重叠。调用方提供模型、持久 Session 及单可信写入进程保证，使用后必须等待 `dispose()`；同世界相同身份在进程内独占。只读文件和搜索工具用于读取世界资料；`save_world_basics` 在专属目录以独立名称和 `createIfAbsent` 保存待审 Markdown，结果为 `unknown` 时按返回路径核查。可选目录服务须预先初始化，独立入口自行持有服务，同世界已有目录服务打开时不能再次打开；目录工具独立报告登记结果，保存和登记都不确认事实。恢复 Session 不证明业务任务完成；路径检查不提供跨进程锁或系统级隔离。

世界入口的部署配置可提供 `worldBasics`，以特殊 Agent 身份、Session 和模型配置装配 `delegate_world_basics`。主 Agent 提供任务和必要背景，世界、身份、目录与权限由工作区绑定；首次运行使用配置的 Session 模式，后续委派恢复同一 Session。角色创建与基础信息委派可同时装配并使用各自身份；启用目录时共享世界目录服务，各子运行使用独立绑定。父 Agent 关闭时取消并等待子运行释放；未配置时不注册该工具。主 Agent 的工作区提示词指导其将基础信息开发交给专用 Agent，并保留十模块之外的主动补充；提示词不保证真实模型遵循。

`createMapAgent` 为可信世界配置中指定的特殊 Agent 创建地图专用 Agent。该身份的 `writableRoot` 即地图根，调用前须建立真实的根目录及其 `places/`、`connections/` 子目录；Session 根必须是现有真实目录，且不能与任何传入世界读取根重叠。调用方提供世界 ID、Agent ID、Session ID、`create` / `resume` 模式、模型适配器及单可信写入进程保证。地图根、地图存储与工具权限由应用绑定，模型只能提供地图内容；地图工具返回相对地图根的路径，目录登记使用相对世界读取根的路径。使用完须等待 `dispose()`，取消和关闭不会删除已有地图文件。

世界入口的部署配置可提供 `mapAgent`，字段为 `agentId`、`sessionId`、`sessionMode`、`sessionRoot`、`provider`、`model`、`adapter`；从该身份的世界配置取得地图根，不能与角色创建或基础信息 Agent 使用相同身份。配置后主 Agent 获得 `delegate_map`，地图 Agent 通过地图插件执行读写；未配置时不注册该委派。启用目录时共享世界目录服务，地图 Agent 使用独立绑定；父 Agent 关闭时取消并等待子运行释放。Session 恢复对话历史，不证明地图任务已完成。提示词指导模型核实成果和遵守留白，但不能保证模型实际遵循。

地图模块的固定替身双世界走查与可选真实模型检查见[地图 Agent 验证指南](../../docs/cookbook/map-agent-validation.md)。真实模型检查使用隔离的临时世界，仅检验指定样例，不等于完整业务验收。

[基础信息端到端测试](tests/world-basics-e2e.test.ts)使用固定模型替身分别走查修仙世界和城邦群的主 Agent 委派、专用 Agent 保存及主 Agent 读取实际待审成果；目录登记、Session 恢复和失败处理分别由[委派测试](tests/world-basics-delegation.test.ts)与[独立入口测试](tests/world-basics.test.ts)覆盖。固定替身验证预设执行路径和状态，不证明真实模型正确规划、辨别来源或遵循留白。

`createWorldInitializationAgentWithWorkspace(workspace, characterCreator)` 可选接收可信角色创建配置，为主 Agent 装配 `delegate_character_creator`，通过 `persistent` Provider 委派；原有只读子 Agent 的 `delegate` 继续使用 `spawn`。角色读取根必须与主 Agent 读取视图一致，角色根必须位于视图内且与草稿根和已确认根不重叠，Session 根不能与读取视图重叠。首次成功启动按配置选择创建或恢复，后续委派恢复同一 Session。父 Agent 销毁会取消运行并等待子 Agent 清理。角色目录或 Session 初始化失败时保留已创建数据，调用方按实际状态重新配置；该入口不等于完整共享工作区隔离。

`createWorldInitializationAgentWithWorldWorkspaces` 接收可信应用提供的全部世界配置和选定世界 ID，并使用[世界工作区配置校验](../world-init/README.md)检查目录与身份关系。主 Agent 的草稿根绑定该世界主 Agent 的专属目录；角色和基础信息 Agent 的 `agentId` 必须属于该世界的特殊 Agent，各自目录从身份配置取得，模型不能指定这些授权。Session 根不得与任何传入世界的读取根重叠。主 Agent 的普通文件工具只能修改自己的目录；专用 Agent 通过各自工具维护成果，普通文件工具只提供读取和搜索。读取和搜索范围均为该世界读取根。调用方须传入 `{ singleWriterProcess: true }`，声明已确保同一世界只有一个可信应用进程写入；入口不会验证进程外的实际写入，也不提供跨进程锁。主 Agent 与专用 Agent 共用按世界和业务身份的进程内占用，启动到成功释放期间拒绝重复启动；清理失败保留占用。不同身份或世界不因身份相同而互斥。重建时调用方须继续提供相同的目录与 Session 配置。生产使用前须评估路径替换和硬链接风险。

部署配置传入 `discussion: { firstVersionComplete: true }` 可显式选择讨论装配；判断由可信调用方提供，不从 Session 或文件推断。普通文件工具、通用子 Agent 和按需委派的专用 Agent 只能读取与搜索，不借用初始化业务写句柄；初始化总览保存工具不可用。主 Agent 和专用 Agent 的讨论 Session 与初始化 Session 分离，恢复 Session 不改变当前工具权限。可选 `binding` 由可信应用提供讨论服务、讨论 ID 和可选关联目标，主 Agent 的候选工具只能使用这些目标；主 Session ID 必须与讨论记录一致。服务由调用方持有并关闭，候选目录不能与任一世界读取根或 Session 目录重叠。该模式暂不装配目录工具。

应用切换目标时关闭当前 Agent，并以另一讨论记录及其 Session 配置创建 Agent；返回原讨论时使用原 Session ID 和 `resume`。关联目标授权由可信应用重新提供；候选可通过讨论服务查询，显式放弃时调用服务的条件放弃操作。取消本轮、切换、子任务失败或关闭不会自动放弃已有候选；结果不确定时先按讨论查询。

讨论绑定可选提供同世界、同讨论服务的影响检查服务；主 Agent 与按需委派的专用 Agent 获得 `impact_check` 和 `impact_read`，仅能检查 / 读取授权目标的报告。报告目录不得与任一世界读取根、讨论根或 Agent Session 根重叠，服务与底层存储由可信调用方持有。检查结果是关联线索和覆盖范围，不代表自动完成语义冲突判断、用户确认或提交。

可信应用可通过 [`world-review.ts`](world-review.ts) 读取审阅全文和逐项正文差异，用于呈现用户选择；审阅和确认服务的身份、持久化与拒绝条件见[世界初始化业务说明](../world-init/README.md)。确认必须由可信应用接收明确用户动作，不能将确认服务作为 Agent 工具装配。

可信应用持有的受控发布服务按确认清单逐项执行，并向调用方返回发布及目录状态；部分失败须展示实际结果，后续目标重新检查并取得新的用户确认。发布服务和恢复选择不注册为模型工具，目录简介由负责人另行更新。装配和恢复约束见[世界初始化业务说明](../world-init/README.md)。

世界入口的部署配置可提供 `mainSession: { sessionRoot, sessionId, sessionMode }`，由可信应用使用 `create` 新建或 `resume` 恢复主 Agent 的 JSONL Session。`sessionRoot` 必须是现有绝对真实目录，不能与传入的任何世界读取根重叠；存储身份由世界 ID、主 Agent 身份和 Session ID 派生，重建时必须使用相同的值和目录。未提供配置时使用内存 Session。恢复后用户可在同一会话继续，主 Agent 根据历史和获授权工具核对成果并决定后续操作；中断工具结果未知时不得假设成功或盲目重试。持久化恢复的是会话历史，不保证模型正确排查，也不提供长期记忆。调用方须等待 `dispose()` 完成，后端随主 Agent 释放；已保存的世界成果不会因 Session 关闭而删除。

旧的 `createWorldInitializationAgentWithWorkspace` 主 Agent 没有世界业务身份，不参与新入口的身份占用；应用不能通过同时使用旧入口绕过同一世界目录的写入协调。角色资料服务和角色 Agent 的 `read_file` 直接访问文件，不产生普通文件工具的观察事件；观察策略本身不授予路径权限。角色 Session 恢复的是对话历史，不代表恢复长期记忆。

可信应用可在世界入口的部署配置中提供 `catalog: {}`（可配置目录及成果读取上限和凭据限制），为主 Agent 和角色创建 Agent 装配同一个世界资料目录服务及各自的工具。调用前须显式初始化 `catalog.json`；缺失或损坏会使装配失败，入口不会覆盖或修复文件。父 Agent 释放后关闭目录服务；每次角色 Agent 实例创建独立绑定并在释放时撤销其凭据。未提供目录配置时不注册目录工具，旧主 Agent 入口不自动启用。目录登记不确认事实；可查询、修改的范围及部署限制见[目录服务说明](../world-init/README.md)。

世界入口在启用资料目录时为主 Agent 提供其稳定负责人身份和已装配的负责人委派工具映射；角色创建配置存在时映射到 `delegate_character_creator`，未装配工具的身份不进入映射。检查、委派及复核由主 Agent 根据提示执行，模型不能通过委派参数指定身份、工作区或 Session；职责权限仍由可信绑定控制。

[资料目录对齐端到端测试](tests/catalog-alignment-e2e.test.ts)通过真实主子 Agent、目录工具和 Session，以及固定模型替身验证检查、委派、复核和未配置负责人的部分结果；该测试不验证真实模型是否遵循指引。

[世界工作区装配测试](tests/world-workspace-assembly.test.ts)验证同世界交叉读取、各自写入、跨世界及受保护目录拒绝、角色实例重建和 Session 复用；明确留白目前作为资料文件内容读取，不提供独立的结构化留白状态或业务解释接口。[双世界目录测试](tests/catalog-two-worlds.test.ts)还验证主 Agent 通过目录定位并读取本世界角色成果，成果变化后目录报告过期；这不保证跨文件版本一致或自动恢复生成进度。

[角色创建集成测试](tests/character-creator-integration.test.ts)使用固定模型替身验证主 Agent 委派、子 Agent 读取世界资料、创建多个角色、恢复 Session、按名称查找和保存待审修改；另验证读取缺失资料时错误和反馈在主子 Agent 之间传递。替身不验证真实模型的角色规划或工具选择能力。

[持续角色委派测试](tests/world-initialization-persistent-delegation.test.ts)覆盖未装配角色 Agent 时的资料读取、角色委派、子任务失败向主 Agent 传播以及取消和释放。固定模型替身按预设路径调用工具，不能证明真实模型会选择正确工具或完成第一版，也不能证明失败后自动恢复。

[世界工作区生命周期测试](tests/world-workspace-lifecycle.test.ts)覆盖主 Agent 生成失败后恢复同一 Session、重新读取已保存成果及继续输入，并验证不同世界的会话隔离；还覆盖角色创建后子任务失败、主子会话恢复、核查已有角色并保存总览。测试使用固定模型替身，不评估模型自主排查质量。

`agent_harness.ts` 提供 Cordis Harness 的独立调试函数 `debugAgentHarness(prompt)`，按角色 Preset 创建 Agent、读取本机 DeepSeek 配置并调用真实 Agent Loop，最后销毁实例。在仓库根目录运行 `pnpm run agent-harness-debug -- "你明天会回来吗？"`，或在 VS Code“运行和调试”中选择“调试 Cordis Agent Harness（DeepSeek）”并按 F5。该调试配置先构建 Agent 包和应用，可在函数、`AgentInstance.run()` 和 `AgentLoopRuntime` 中设置断点。

`world-initialization-debug.ts` 使用本机 DeepSeek 配置创建世界初始化主 Agent，在集成终端中直接输入并显示 Agent 回复；输入 `/exit` 结束。运行 `pnpm run world-initialization-debug`，或在 VS Code“运行和调试”选择“调试世界初始化主 Agent（DeepSeek）”并按 F5。调试入口以仓库为工作目录，使用仓库中的玄幻 Skill 样例；真实请求需要有效的模型配置和网络。此入口只测试 Agent 对话，不实现程序控制的确认和超时。

`world-initialization-files-debug.ts` 使用受控测试工作区和真实模型交互调试文件、搜索及委派工具，显示主 Agent 的工具调用；启动方式、测试任务和目录边界见[文件工具调试指南](../../docs/cookbook/world-initialization-file-tools-debug.md)。

`writer-agent-example.ts` 使用本地模型及凭据配置调用写作 Agent；运行前按[配置模块说明](../config/README.md)准备配置和凭据，也可用命令行参数选择 `settings.json` 中的提供商：

```bash
pnpm run writer-agent-example [provider]
```

## 一级子目录

| 子目录 | 作用 |
| --- | --- |
| agents/ | 各种 Agent 的应用层创建入口。 |
| tests/ | 应用入口与命令行交互测试。 |


[world-initialization-entry.ts](world-initialization-entry.ts) 的 `openWorldInitializationWorkflow` 是可信 Node.js 应用装配入口：调用方提供完整世界、现有隔离目录、本机文件后端、成果适配器、模块存储及全部 Session 根；入口组装协调器、讨论、检查、审阅、发布、任务和恢复服务，并返回交互 API 与异步关闭函数。调用方负责模型配置、借用资源及将确认动作绑定到真实用户；接口不实现独立图形界面。讨论启动前复核任务的第一版判断及 Session 关联，讨论 Agent 使用原有只读装配；检查、确认、发布和恢复通过可信应用显式调用。启动失败回收已打开资源，Agent 清理失败时保留业务资源和协调占用。

最终审阅和交付通过可信交互 API 调用；应用须向用户展示正文、候选和未覆盖项，接收逐项暂留、知悉及明确完成动作。交付记录保留历史正文；完成后修改不会改写该记录。存储目录、拒绝条件和保守限制见[世界初始化业务说明](../world-init/README.md)。

## 世界初始化完整流程样例

在仓库根目录运行 `pnpm run world-initialization-full-example`。样例使用本机 DeepSeek 配置及真实模型，在新的 `tmp/world-initialization-example-*` 目录保存世界、Session、候选、报告和交付；成功或失败均保留目录。模型调用会发送示例世界构想、提示词、工具定义及相关成果，并可能产生费用。模型和凭据的配置见[配置说明](../config/README.md)。

样例流程和可修改的用户输入字符串位于 [world-initialization-full-example.ts](world-initialization-full-example.ts)。它装配主 Agent 和现有专用 Agent，根据构想生成第一版，展示总览及已登记成果的正文，对总览开展局部讨论，检查并展示候选及影响范围，模拟确认后受控发布并生成最终交付。用户确认在此样例中全部由字符串模拟，不能视为真实用户审阅；确认字符串不匹配预设值时流程停止。目录不保证包含所有成果，实际完成程度、模型输出和未覆盖范围需人工核查。

样例在主 Agent 运行期间实时显示步骤、工具调用和返回情况，并每 15 秒显示等待时间；工具调用未报错不代表资料完整。子 Agent 的内部步骤不在主 Agent 的实时事件中，等待提示不能证明模型仍在正常响应。

该样例的修改目标是主 Agent 的总览文件，不把专用模块的数据当普通文件改写；局部讨论和最终交付的跨模块语义冲突没有自动判断。它不能替代交互式产品界面，也不保证真实模型一定完成所有任务。第一版和讨论的单轮超时可在样例源码的 `sampleTimeouts` 中调整；超时停止生成并保留已保存结果。失败时先根据输出的目录检查已有结果与记录，不要自动重试或覆盖。

续跑已有样例时，先确保原进程已经停止，再提供原目录的绝对路径：

```powershell
pnpm run world-initialization-full-example -- --resume "D:\路径\world-initialization-example-示例目录"
```

入口复用任务、世界身份及原 Session，并读取已有资料；第一版中已有文件或旧 Session 的专用模块默认禁止再次委派写入，人物索引经校验为空且无其他成果时允许继续。目录和 Session 只是查找线索，未委派模块是否完成仍需核查。已有候选、报告、审阅和确认按身份复用；已完成发布须核对正文，不会重复发布。已保存总览但没有第一版判断、讨论结果不确定、发布尚未结束或交付审阅存在但交付结果不明时，入口停止并提示核查；不会自动清理、覆盖或继续不确定写入。该机制仅协调单个可信写入进程，不是跨进程锁。

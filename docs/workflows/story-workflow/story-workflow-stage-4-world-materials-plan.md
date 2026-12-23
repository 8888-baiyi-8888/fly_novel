# 故事级工作流第四阶段：世界资料接入与按需补充

历史文件可通过 `git show 54b352d:<路径>` 查阅。现行入口见[故事工作流说明](../../../packages/story-workflow/README.md)。

本文细化[总体开发计划](story-workflow-development-plan.md)的第四阶段，业务约定见[故事级工作流](story-workflow.md)。按[学习型开发要求](../../history/2026-12-23-development-plan.md#学习型开发要求)逐步推进。每步先用曲水城示例核对输入、输出和拒绝条件，再确定所需接口、实现及验证。完成当前步骤后按用户指示继续。

## 当前基础与阶段目标

第三阶段已经能重读规划、父子故事、场景、模拟结果和运行进度。[故事入口](../../../packages/workbench/src/story/story-workflow.ts)仍由调用方传入任务、事实和发展方向。导演可以获取这些输入，场景演绎由可信模拟器提供。第四阶段让导演从可信应用选定的世界和资料范围取得可追溯的故事起点，并在当前任务需要时请求补充设定。

首个贯通示例只覆盖曲水城与城门。现有初始化交付提供夜间闭门规则，商贸趋紧使用固定故事输入，具体来源见[曲水城最小验收输入](#曲水城最小验收输入)。商队是否已经抵达应看选定的可信局势或事件依据。若已授权读取的城门资料缺少可用等候点，导演可以请求地图 Agent 提议一处临时安置点。应用核对提案适用的地点、依据和冲突，再决定本次场景是否可采用。用固定模拟器验证组织场景所需资料已经齐备，角色调用、角色认知、世界事实写入和通用发布仍按后续阶段推进。

## 现有能力及复用范围

| 来源 | 可复用能力 | 第四阶段需核查或补齐 |
| --- | --- | --- |
| [世界配置](../../../packages/world-init/src/workspace/config.ts)和[初始化交付](../../../packages/world-init/README.md) | 可信世界 ID、负责人及目录校验。初始化应用提供按 ID 重读交付，交付内含审阅过的正文、版本、范围、留白及暂留候选。 | 确认最小只读交付入口及句柄归属。交付正文表达所交付版本，故事入口还需核对所选世界和所需资料是否在交付范围。 |
| [资料目录](../../../packages/world-init/src/workspace/catalog/service.ts)及所属模块存储 | 目录帮助定位已登记资料，`readSharedSource` 可重读正文并校验目录 revision 和实际摘要。地图等结构化存储可按业务 ID 读取。 | 确认哪些来源可作为本次授权下的当前资料。目录状态、暂留候选和不可读内容分别表示。分页未完成时保留范围限制。 |
| [地图存储与查询](../../../packages/agents/plugins/map/README.md)及[地图 Agent 入口](../../../packages/agents/src/world/map/runtime.ts) | 地图提供按 ID 读取、局部查询及图一致性校验。现有地图 Agent 具备面向初始化工作区的装配和生命周期管理。 | 初始化地图 Agent 装配含写能力。故事补充须核查可复用的委派和只读地图能力，按故事用途限制可见资料，以结构化提案返回结果。 |
| [故事记录和进度核查](../../../packages/story-workflow/README.md) | 现有运行、故事、场景身份和暂停继续路径可关联读取及补充证据。 | 约定来源凭据、补充结果的归属和重读规则。保留既有独立规划和无世界绑定记录的语义。 |

## 读取与补充边界

- 可信调用方选定世界、交付 ID、可读资料及故事关注范围。导演只能提出业务查询或补充需求，应用用已绑定的来源、范围和业务 ID 解析。缺少授权、同名异世界、引用失配分别报告。
- 输入至少分清已交付设定、当前可信事实或已发生事件、发展方向、明确留白和未覆盖范围。资料读取失败、权限不足、引用过期与确实缺少资料分别处理。交付中暂留的候选保留其候选身份。相同主题在交付与当前来源出现不同版本时保留两者依据，按实际来源及适用时点解释，无法确认时暂停受影响的决定。
- 规划或场景使用的资料要能按世界、来源身份和版本重读。优先引用可验证的不可变交付正文。可变来源若无法按旧版本取回，保存本次实际使用的必要内容及其摘要，或明确报告旧版本无法重建。先确定记录范围、体积限制和拒绝或兼容策略，再引入对应存储字段。
- 专用 Agent 返回的补充先以提案记录。应用独立核对来源、结构化引用、与已确认资料的冲突及任务所需信息。若允许本次场景采用，应标明采用者、适用故事和场景以及补充来源。世界正文、资料目录、既有交付及正式发布由原有职责管理。Session 可用于追溯交互，业务进展由资料与故事记录核对。

## 分步开发

### 1. 核查配置、交付和可用读取入口

**输入与动作。** 从故事入口反查规划、导演调用和场景设置的真实输入，再沿[世界初始化入口](../../../packages/workbench/src/world/world-initialization-entry.ts)、[交付读取](../../../packages/world-init/src/recovery/delivery.ts)、资料目录、地图存储和地图 Agent 追踪调用关系。盘点世界 ID、交付 ID、目录、权限、资源生命周期和可重用测试。用现有固定数据核查一份城门资料的正文、版本及交付范围。

**本步交付。** 可核对的配置和资料清单，写明每类来源的读取者、选择者、版本、可见范围和失败方式。确定曲水城最小输入及验收数据来源。

**完成标准。** 能说明一条城门规则、一个商贸发展方向和一项缺口分别从哪里取得。能指出交付快照、目录简介和当前正文的不同用途。本步只做只读核查。

#### 配置与读取入口核查

| 来源 | 选择者、读取入口与版本 | 授权、失败方式及复用边界 |
| --- | --- | --- |
| 世界配置 | 可信调用方提供完整世界配置列表并指定 `worldId`。`validateWorldWorkspaceConfigs` 校验并固定读取根、已确认资料根、目录保护根、主 Agent 和专用 Agent 的专属根。世界绑定使用 ID 与完整配置。 | 重复身份、缺失目录、非真实路径、越界和重叠配置会被拒绝。可复用配置校验，故事运行仍需绑定世界并由应用选定允许读取的资料。见[世界配置](../../../packages/world-init/src/workspace/config.ts#L55)。 |
| 初始化交付 | 可信调用方指定世界、各业务记录根、Session 根和交付 UUID。`openWorldInitializationWorkflow` 返回 `workflow`，由 `workflow.readDelivery(id)` 读取 `<delivery>/deliveries/<id>.json`。返回值含交付文件 `FsVersion`、格式版本 1、`reviewVersion` 及各所选正文的来源版本和摘要。 | 读取校验外层世界与交付 ID、文件边界及记录格式。文件缺失、路径失配、重复键、未知版本、编码或大小异常及读取期间变化都会拒绝。现有入口需要整套初始化业务服务与协调器。调用方等待 `opened.close()`，文件后端、模块存储和 Session 服务由借出者关闭。见[应用装配](../../../packages/workbench/src/world/world-initialization-entry.ts#L23)、[交付读取](../../../packages/world-init/src/recovery/delivery.ts#L239)及[固定替身重开测试](../../../packages/workbench/src/world/tests/initialization-delivery-e2e.test.ts#L107)。 |
| 交付范围与历史正文 | `review.artifacts` 保存选定 `target`、来源 `version`、完整 `content` 与 SHA-256 `digest`。正文或 `notes` 可保留留白。`uncovered` 与 `acknowledgedUncovered` 分别记录未覆盖项与知悉决定。`deferred` 保存暂留候选的 ID、版本、目标和摘要。 | 重读返回历史快照，当前读入口没有逐项重算正文摘要或复核当前正文。候选正文需按候选身份另读。实现明确把目录及登记成果状态列入交付未复核范围，已交付的模块正文仍可保留 `suggested`。见[交付结构](../../../packages/world-init/src/recovery/delivery.ts#L19)、[未覆盖项](../../../packages/world-init/src/recovery/delivery.ts#L133)及[暂留测试](../../../packages/workbench/src/world/tests/recovery-orchestrator.test.ts#L77)。 |
| 资料目录和当前正文 | 可信装配以同世界 `agentId` 绑定 `CatalogService`。`read`、`search` 定位登记项。`readSharedSource(path, revision)` 按登记负责人解析实际文件，返回正文、实际摘要和 `current` 或 `stale`。后续页使用同一目录版本和 `nextOffset`。 | 文件须位于登记负责人的专属目录。共享读取允许同世界跨负责人读取登记正文，`readSource` 仅给本人签发更新凭据。应用须另行限制本轮可读路径。旧 revision、越权路径、文件缺失、超限及编码错误有不同失败方式。绑定由使用者关闭，服务及后端由装配方关闭。见[目录服务](../../../packages/world-init/src/workspace/catalog/service.ts#L87)及[路径校验](../../../packages/world-init/src/workspace/catalog/path.ts#L19)。 |
| 模块业务读取 | 可信应用按世界、负责人及业务 ID 使用 `MapStore.readOverview/readPlace/readConnection` 和 `MapQueries`。发展规划使用 `DevelopmentStore.readDocument(kind, id)`，初始局势使用 `SituationStore.readStart/readOverview/readSituation`。模块读返回正文、路径及文件版本。 | 地图核对身份、格式、父级图和查询版本。只读模式限制写入，地点范围仍由应用筛选。`SharedMapStorage` 由可信装配持有并关闭，借用者不关闭。初始局势可提供初始化起点，故事入口尚缺当前可信事件来源。见[地图存储](../../../packages/agents/plugins/map/store.ts#L229)、[共享句柄](../../../packages/world-init/src/storage/map.ts#L7)、[发展读取](../../../packages/agents/plugins/world-development/store.ts#L128)及[局势读取](../../../packages/agents/plugins/initial-situation/store.ts#L109)。 |
| 地图 Agent | 初始化普通委派由可信装配选择地图预设、世界和负责人，并可借用共享地图存储。工具包含地图读取、局部查询、坐标和连通查询，也包含创建概览、地点、连通和更新连通。另配文件读搜，可选配目录登记、更新和移除。初始化讨论模式使用专用的只读子 Agent 装配。 | 普通入口要求可写地图存储，文件沙箱的写根为负责人目录。可复用 Agent 身份、取消与释放、只读地图工具和地图查询。场景补充仍需限定地点、文件与目录访问，且缺少结构化提案返回。调用方等待 `dispose()`，外层装配关闭借出的存储。见[地图 Agent](../../../packages/agents/src/world/map/runtime.ts#L52)、[初始化委派](../../../packages/agents/src/world/world-initialization/runtime.ts#L386)及[地图工具](../../../packages/agents/plugins/map/tools.ts#L30)。 |

#### 故事资料接入位置

- **初步规划前。** `createStoryPlan` 校验调用方提供的 `task`、`facts`、`directions`，整体传给导演并随规划保存。应用可在调用前读取并核对世界资料。现有规划输入为文本，尚无世界、来源版本和授权范围的可重读凭据。见[规划入口](../../../packages/workbench/src/story/story-workflow.ts#L97)和规划实现（`54b352d:src/story-workflow/legacy/story/workflow.ts` 第 33 行）。
- **父子导演调用。** 单事件协作给父导演完整规划输入、当前事件，以及可选的兄弟结果和决定，子导演收到父导演生成的 `background`、`goal`、`constraints`。多层运行将事实和方向放进根任务 `background`，父导演根据父节点、当前子项和既有回报与决定生成子任务，子导演收到该子节点。依赖世界资料的决定需要保留应用核过的来源，嵌入任务文字后无法仅凭现有字段重建依据。见单事件协作（`54b352d:src/story-workflow/legacy/story/workflow.ts` 第 94 行）和多层推进（`54b352d:src/story-workflow/legacy/story/workflow.ts` 第 270 行）。
- **创建场景前。** 多层子导演返回 `direct.preparation` 后，可信模拟器得到 `runId`、`storyId`、任务、准备信息、提前汇报及场景结果写入回调。整轮测试通过模拟器提交 `order`、`situation`、`preparation`。城门和等候点核查可在直接演绎决定之后、`createStoryScene` 之前进行。场景设置版本 1 尚无资料引用和缺口字段。见模拟器调用（`54b352d:src/story-workflow/legacy/story/simulation.ts` 第 81 行）、场景设置（`54b352d:src/story-workflow/legacy/scene/scenes.ts` 第 25 行）和整轮测试（`54b352d:src/story-workflow/legacy/tests/round.test.ts` 第 13 行）。

#### 曲水城最小验收输入

本机完整样例由[世界初始化完整示例](../../../examples/src/world-initialization-full-example.ts)生成并记录模拟确认。核查副本位于 `tmp/world-initialization-example-1fyf8t`，世界 ID 为 `0912e69d-b9b4-4309-a777-37a1bbbf5e55`，交付 ID 为 `46fa8526-f8a5-4cbe-834d-73a386d109a2`，记录根为副本内的 `delivery`。交付包含 39 项正文和空暂留清单，保留了未选正文、目录状态和世界语义一致性等未覆盖项。`tmp/init-delivery-real-c8y8ii` 留有另一世界的规则单项交付，可作独立读取样例。上述 `tmp/` 副本受 Git 忽略，可重复验收仍需准备固定资料。

| 固定输入 | 来源、版本和范围 |
| --- | --- |
| 世界、交付及可读范围 | 可信调用方提供校验过的世界配置、交付 ID 与业务根，将本轮范围限定为曲水城、城门规则、一个发展方向及入城场景所需空间资料。 |
| 夜间闭门规则 | 完整交付选中了主 Agent 总览 `main/world-plan-52b82f11-dd47-4ab8-86cd-68e4ef7189d8.md`，来源 SHA-256 以 `6be3b26d6cf7` 开头。正文写明城门夜间关闭，紧急医疗运输可申请通行。 |
| 商贸发展方向 | 「城防与商贸可能趋紧」来自故事固定输入（`54b352d:src/story-workflow/legacy/tests/fixtures.ts` 第 31 行），对应核查提交 `c873f33`，现有交付缺少这条方向。现有交付可另用 `development` 的宏观蓝图 `babca068-ba7c-481a-9795-8956924c90aa` 核验「码头航道恢复」，正文格式 1，来源 SHA-256 以 `00bb2ff771c3` 开头，标为近至中景的未来方向。 |
| 当前局势与任务 | 处理城防与商贸矛盾、处理入城请求可沿用故事固定输入（`54b352d:src/story-workflow/legacy/tests/fixtures.ts` 第 26 行）。现有「商队夜间抵达」仅见于脚本规划和场景处境。若验收采用「商队已经抵达」，需另提供带来源、版本、地点和时点的可信固定局势或事件。 |
| 城门位置及等候点缺口 | 曲水城地点 ID 为 `b3d3aa6c-3fc1-45f4-8dba-ff148980a91a`，格式 1，交付与当前登记正文 SHA-256 均以 `1fda533fa799` 开头，目录 revision 为 `c2747d59-bcee-4d1e-acd9-aefede836941`。当前地图快照只有 1 个地点、0 条连通，行政层子地点查询完整返回空，城市 `frameBox` 为 `null`。城市级高地概述未标明城门位置或车队可用的等候点。可用整轮夹具（`54b352d:src/story-workflow/legacy/tests/round.test.ts` 第 13 行）的「核对高地是否可以临时停放货车」表达需要，夹具里的高地等候结果仍属于模拟。 |

#### 读取结果的判定

- **确实缺少资料。** 已授权且读取、查询均完成的范围中没有所需项目。本次地图检查属于这种情况。
- **无权读取。** 调用方未授予访问，或身份、所有权、路径校验拒绝。报告拒绝所针对的对象与操作。
- **读取失败。** I/O、编码、格式、未知版本、超限或读取期间变化阻止核查。目录已登记而文件缺失时，记录两者的差异。
- **来源过期。** 旧目录 revision 会冲突。登记摘要与实际正文不一致时返回 `stale`。历史交付按原版本重读，用于当前决策前另查对应现时版本。
- **范围未覆盖。** 交付未选、分页未完成或相关范围尚未核查时，保留未覆盖结论。目录简介用于定位，正文用于核对内容，交付快照证明所选历史版本。

**实际验证。** 用 `node -` 调用已有 `dist` 的初始化应用读取完整样例，独立核对 39 项正文 SHA-256。用 `CatalogService` 重读曲水城正文，得到 `current`，并验证旧 revision 返回 `CATALOG_CONFLICT`、跨负责人获取更新凭据返回 `CATALOG_FORBIDDEN`。用只读 `MapStore` 及 `MapQueries` 验证地点、连通数量和行政层子地点查询结果。核查前后 `git status --short` 均无输出。未重新构建、未运行测试套件，未发起模型请求。

### 2. 绑定世界并重读一份初始化交付

**输入与动作。** 可信调用方提供有权限的世界配置、交付 ID 和本轮关注范围。从现有交付中选择城门规则及发展规划，核对世界和交付身份，读取实际正文和交付版本。

**本步交付。** 一个可复用的只读接入路径，为故事调用方提供有来源依据的交付资料、已知留白和未覆盖信息。确定目录、同世界校验、读取句柄的归属和释放方式。

**完成标准。** 重开后能重读同一交付及所选内容。拒绝同名异世界、错误交付 ID、无权、未知版本和损坏。缺少交付的旧工作区保留现状并明确报告缺失，第三阶段的固定输入路径仍可使用。

`bindStoryWorld` 借用初始化应用的交付读取函数，完整比对世界配置并固定交付 ID 和目标白名单。读取时沿用交付格式校验，再核对嵌套审阅身份与所选正文摘要。应用保留清理责任，故事绑定不额外占用目录或持有后端。见故事资料入口（`54b352d:src/story-workflow/legacy/world/story-world-materials.ts`）及[固定替身重开测试](../../../packages/workbench/src/world/tests/initialization-delivery-e2e.test.ts)。

### 3. 接入当前资料并形成导演输入

**输入与动作。** 用最小授权范围读取曲水城相关的地图、已提供的当前局势或已发生事件。优先用所属模块结构化身份查询，目录用于定位来源。把当前资料与交付时点、发展方向和明确留白一并传给初步规划导演。若没有可信的当前事件来源，示例显式提供固定资料并标注其来源。

**本步交付。** 一份可供导演规划的世界背景及其可重读凭据。确定哪些内容会随规划保存、如何在父子调用中传递、继续时怎样核对原输入和变化的来源。字段及版本规则在实现前随接口确认。

**完成标准。** 导演能区分夜间闭门规则、商贸趋紧方向和已发生事件。把规划里「商队预计夜间抵达」误作事实的输入可被发现。测试覆盖范围之外、授权拒绝、目录或正文读取失败、来源变化，以及确实没有相关记录或存在明确留白。

`prepareStoryWorldInput` 在可信应用边界选择分类并固定正文和摘要。目录来源按指定 revision 校验且要求正文处于 `current`。世界绑定规划使用格式 2，父子导演及继续使用同一份快照。见[应用说明](../../../apps/README.md)及规划格式（`54b352d:packages/story-workflow/README.md` 的「世界绑定规划」一节）。

### 4. 在选择或组织当前场景时发现资料缺口

**输入与动作。** 选中「处理入城请求」后，只核对城门位置与商队可用的等候点。导演用业务问题指出还需什么资料、关联地点和预期用途。可信应用检查现有来源，区分可直接回答、需要补充，以及因无权、读取异常或版本变化需要先核查的情况。

**本步交付。** 串通一个场景设置前的资料核对点。缺口要能关联当前故事、目标地点、查询范围和未满足的条件，并保留足够证据供暂停后查看。

**完成标准。** 资料充分时继续组织场景，无需调用地图 Agent。确认缺少等候点时给出具体补充请求。无权、索引不完整和读取失败都有可区分的结果，并保持当前场景待处理。

子导演可在世界绑定的直接演绎决定附上 `mapNeed`。可信模拟器在场景创建前使用 `inspectStoryMapScene` 核对城市、地图层面和范围，保存按运行及故事重读的核查记录。核查失败可查到所停位置。见场景地图入口（`54b352d:src/story-workflow/legacy/scene/story-map-scene.ts`）。

### 5. 通过可信装配委派一次地图补充

**输入与动作。** 用单个曲水城地图缺口验证委派输入，包含目标地点身份、适用范围、已知约束和完成条件。应用选择和装配地图 Agent，限制其资料访问范围。优先复用现有 Agent 生命周期和只读地图工具，用固定替身返回临时等候点的结构化提案。

**本步交付。** 一条有明确完成和取消语义的地图补充路径。记录请求与当前故事的关系、提案正文及引用依据。调用结束后按实际生命周期释放实例、工具注册和借用资源。

**完成标准。** 成功提案可独立重读。超时、取消、拒绝或内容无效时保留可核查状态，不产出可用于场景的有效资料。测试确认 Agent 只获得授权范围内的数据，也无法通过该调用改写世界正文。

`requestStoryMapProposal` 在重查版本后独占取得核查 ID 的提案尝试。地图 Agent 接收应用读出的获准正文，使用临时会话与空工具集。提案正文和失败结果可按同一核查 ID 重读，遗留占用显示为 `pending`。见委派及释放入口（`54b352d:src/story-workflow/legacy/scene/story-map-scene.ts`）。

### 6. 核对补充结果并接回场景准备

**输入与动作。** 重读提案及相关世界来源，核查地点身份、来源版本和原始缺口。比较与已知城门、地形和约束是否冲突。由可信调用方决定是否允许该提案用于本故事中的场景，并记录依据及适用边界。

**本步交付。** 一条从资料缺口经补充、复核到场景设置的证据链。场景需要而仍无法核实的条件保持待处理。核对继续时同一提案的重读与重复请求语义，无法确定已有调用结果时保留状态供核查。

**完成标准。** 采用的等候点能在场景记录追溯到原提案和依据。验证落在错误地点、来源版本变化、与现有设定冲突、补充仍不充分及调用方未采用的情况。世界正文和既有交付仍能按原版本重读。

`createStorySceneWithMap` 重查地图与交付来源，并由可信审阅者结合本轮材料判断提案是否可用。版本 2 场景保存核查、提案摘要和采纳决定。未采纳及依据变化时保留已保存核查和提案，场景继续待处理。重复调用可先用同一核查 ID 重读提案，已有尝试不能重新执行。见场景资料入口（`54b352d:src/story-workflow/legacy/scene/story-map-scene.ts`）。

### 7. 验证曲水城从交付到场景的完整读取

**输入与动作。** 通过声明入口使用固定交付、当前资料和模型替身，依次执行故事规划、发现城门缺口、委派地图 Agent、重新核查及保存场景设置。重开世界资料与故事记录，沿运行、故事和场景身份追溯所用版本及补充决定。

**本步交付。** 可重复运行的集成用例、相关入口说明和供下一阶段使用的最小资料契约。验证后对照 [DeepSeek Harness 委派能力的项目对照记录](../../modules/agents/tool-subagent-development-plan.md)，说明可比的权限装配、调用生命周期与结果边界。记录实际运行的命令及结果。

**完成标准。** 可以追溯同一场景采用了哪份交付、哪些当前资料和哪条补充。缺失、无权、读取失败、补充失败和来源过期均得到明确结果。旧故事记录可重读，固定替身验证与任何真实模型观察分别报告。第四阶段完成后按用户指示进入下一阶段。

#### 固定替身验证

[初始化与故事集成用例](../../../packages/workbench/src/world/tests/initialization-delivery-e2e.test.ts)用两个隔离世界生成夜间闭门交付，以固定商贸方向和商队已到达事件启动故事。当前地图有曲水城概况，缺少城门和车队等候点。子导演提出场景地图需求，地图 Agent 提交北门外高地提案，可信审阅确认本场景的临时等候方案并保存结果。`readStorySceneWorldEvidence` 在关闭初始化应用后独立重读交付版本、当前地图目录摘要、核查和提案采纳。集成用例比较前后地图与交付并检查旧 revision、交付越权、未知交付版本、正文损坏、异地点提案、拒绝采纳和场景证据失配。

参照[项目的 DeepSeek Harness 对照记录](../../modules/agents/tool-subagent-development-plan.md)，两条路径都由可信装配选择预设，前台等待结果并释放实例，取消由调用方传入。阶段四由应用根据已保存的地图缺口触发，地图 Agent 只接收选定正文且工具集为空。应用将输出校验为结构化提案，通过核查 ID 和采纳记录保存业务证据。项目对照记录中的通用委派则通过父 Agent 工具触发，工具执行结果交回父 Loop。

**实际验证。** `pnpm run typecheck`、`pnpm run build` 和 `pnpm exec tsc -p tsconfig.test.json` 均通过。相关测试通过 77 项，包含地图证据损坏时停在待核查、恢复原记录后从下一批继续并重读整轮结果。正式构建通过 `node -` 读取本机既有交付并核对规则正文摘要。未发起真实模型请求。

以下命令记录历史版本的验收过程。

```powershell
node --test ".test-dist/story-workflow/legacy/tests/*.test.js" packages/workbench/.test-dist/src/world/tests/initialization-delivery-e2e.test.js packages/world-init/.test-dist/src/workspace/catalog/tests/catalog-service.test.js packages/agents/plugins/map/.test-dist/tests/map-store.test.js packages/agents/plugins/map/.test-dist/tests/map-query.test.js
```

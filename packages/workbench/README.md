# @fly-novel/workbench

通过[公共入口](src/index.ts)装配当前工作区。调用方传入可信目录和已校验的操作输入，负责在结束时释放打开的工作区。工作台不解析请求体或拼装页面地址。

## 世界

使用 `openWorldInitializationWorkflow` 绑定初始化任务和持久化证据。进度观察返回清理函数。受管世界由 `ManagedWorldStorage` 和 `WebWorldInitialization` 绑定，外部资料沿用只读来源。恢复时根据[世界业务包](../world-init/README.md)的记录核查，不能用模型会话代替确认。

受管世界 `web.json` 的第 1 版仍按原结构读取，不自动改写。第 2 版允许空构想，新建只需名称，同一 UUID 重试不得改写已有世界。仅可补录空构想，启动生成前要求有效构想，模型配置通过后才创建初始化任务。第 3 版附带可复现外观及可选 384 × 192 RGB8 像素，随世界记录原子发布，旧版记录仍按原格式补录或读取。未知版本拒读写，列表单列异常。原服务不识别新增格式，不可回退到旧写入方。

## 故事

`createStoryPlan` 和 `openStoryExecution` 绑定可信导演及场景能力。`WebStoryRuns` 选择交付快照并管理任务和会话目录。执行权、审阅和正式结算以[故事工作流](../story-workflow/README.md)的记录为准。

## 小说

受管作品位于当前小说根的 `<id>/` 下。`web-novel.json` 仅接受 `formatVersion: 2`，包含与目录一致的 UUID `id`、所属 `worldId`、时间 `createdAt` 和必填的 `source`。未关联时明确写入 `null`，现有 AI 建书写入 `{ deliveryId, storyRunId }`。名称、简介和章节仍由[作品目录](../novel-writing/ARCHITECTURE.md#小说工作区)管理。旧版或损坏记录不迁移、不覆盖，能核实归属时在列表中标为不可用。

`WebNovels` 使用作品目录操作读取作品、改稿和枚举任务。详情中的 `sources.status` 分别用 `unlinked`、`linked`、`unavailable` 表示未关联、关联有效和来源不可用。写权限由受管身份或外部登记授权决定，写入前重核当前记录。HTTP 详情的 `availability` 分列手动和 AI 可用性，已有写权限、作品和有效素材时再检查模型配置。执行操作时重新校验。

`openNovelWorkbench` 返回绑定到同一工作区的 `NovelOperations`。工作台绑定章节读取范围和确认流程，写作 Agent 仅处理已授权素材。受管小说的只读限制、任务取消和手动重评由工作台核对。

章节目录 `GET /api/worlds/{worldId}/novels/{id}/chapters` 只返回身份、写入权限、待核查标志与按真实章序排列的 ID 和标题，作品未创建时章节集合为 null。POST 携带 `X-Fly-Workspace` 与 `{ novelId, id, title }` 追加空章，标题去首尾空白后限 1 至 65 个 UTF-16 代码单元，不允许多行和控制字符。以作品为单位串行追加，响应携带服务端分配的章号。同次重试使用同一章 UUID v4，遇到待提交记录先核查，不自动清理。

新版草稿 `/api/worlds/{worldId}/novels/{novelId}/drafts/{id}` 的 GET 和 POST 均须携带打开稿件时的 `X-Fly-Workspace`。GET 返回 `{ worldId, novelId, id, number, writable, title, body, revision }`。POST 提交完整 `{ worldId, novelId, id, requestId, baseRevision, title, body }`，标题沿用建章规则，正文原文可空。UTF-8 JSON 整包最多 2 MiB，超限返回 413。目标字段不匹配或输入无效返回 400，世界或作品不存在返回 404。新 Web 禁止通过旧章稿保存动作绕过修订检查。

成功返回 200 和 `{ worldId, novelId, id, requestId, revision }`。每次编辑提交使用新 UUID v4，丢失回执时原样重试。最近一次生效的请求、基础修订和内容全部匹配时确认原修订。基于当前修订的同稿也返回当前修订。后续修改已生效时旧请求返回 409。错根、只读、目标章未登记、写入竞争和待核查也返回 409。保留本地稿并核对上下文后重新读取，勿直接换基础修订覆盖。回执只确认对应请求，不能清除之后的编辑。详见[章节存储](../novel-writing/ARCHITECTURE.md#章节草稿与存储)。

作品详情 `GET /api/worlds/{worldId}/novels/{id}` 在作品已创建时返回资料 `version`。同路径 POST 携带当前 `X-Fly-Workspace` 和 `{ action: "save-profile", title, synopsis, version }`，只修改名称与简介。过时版本拒绝覆盖，重复提交当前内容可确认成功。保存独立于素材和 AI 配置。

新版 `POST /api/worlds/{worldId}/novels` 携带当前 `X-Fly-Workspace` 和 `{ id, title }` 手动建书。客户端为每次主动创建分配 UUID v4，重试复用原 ID。书名去除首尾空白后限 1 至 48 个 UTF-16 代码单元，禁止换行和控制字符。世界须在当前受管目录或已核实的外部世界中。只在受管小说根发布，不写外部绑定。相同 ID 的并发请求核对世界和名称后共享结果，已发布作品还须核对身份、无来源状态和资料。成功返回 201 及 `{ id, worldId }`。AI 建书请求仍须提供交付、演绎及确认。

作品列表按世界筛选，只读取身份、作品资料和章节目录，不展开章稿、评估及 AI 素材。摘要的 `source` 仅核对关联标识及位置，进入作品后再核对素材内容。无法核实归属的记录只在本机记录诊断，不进入任何世界列表。作品根不可读或系统资源耗尽时报告读取失败。

## 服务生命周期

`WebStorage.load` 读取偏好和指定目录。`openWorkspaceServices` 检查根目录隔离并绑定三个服务。宿主在活动请求期间阻止切换，在 `changing` 期间暂停业务请求。工作台检查后台任务，切换时等待旧服务释放，退出时等待 `close()`。

`listWorkspaceTasks` 返回各世界的任务及来源问题。调用方保留所有可用结果并按自身展示需要排序，由服务端根据业务标识生成页面跳转地址。

# 第二阶段：Scene Execution 详细开发计划

历史文件可通过 `git show 54b352d:<路径>` 查阅。现行入口见[故事工作流说明](../../../packages/story-workflow/README.md)。

本阶段交付绑定到单场的业务服务。可信调用方可以查询开场、提交一项受控变更、请求结算，并在重新打开后从本地业务记录读回状态。实现范围见[总体计划](story-workflow-scene-runtime-plan.md#第二阶段scene-execution)。

## 职责与实现位置

| 对象 | 位置与职责 |
| --- | --- |
| Scene Execution | [scene-execution.ts](../../../packages/story-workflow/src/scene-execution/scene-execution.ts) 绑定场景身份和获准操作，校验业务状态、确认依据及请求，决定何时保存变更或结算。 |
| Scene Execution 记录 | [scene-execution-records.ts](../../../packages/story-workflow/src/scene-execution/scene-execution-records.ts) 负责本地读写，归 Scene Execution 模块。它定义记录格式、核对身份和前序摘要、按顺序读取并独占发布。底层复用版本化运行步骤记录（`54b352d:src/story-workflow/legacy/run/run-records.ts`）。 |
| 开场与结算存储 | 复用 CollaborationStore（`54b352d:src/story-workflow/legacy/storage/store.ts`） 的场景设置及结果读写。现有场景查询（`54b352d:src/story-workflow/legacy/scene/scenes.ts`）仍可读取结算。 |
| Scene Runtime | 提供[已保存的领取和 Session 关联](../../../packages/story-workflow/src/scene-runtime/scene-runtime.ts)。业务结算由 Scene Execution 响应显式结束请求处理。 |

第二阶段用固定数据和可信调用方验证服务。场景导演从第三阶段起通过角色调用工具提交角色互动请求。LLM 由 Agent Loop 调用。世界构建、暂停恢复和正式入口切换随各自阶段接入。

## 调用与授权

可信装配选择 `runId`、`storyId`、`sceneId` 及获准操作。这里的 `runId` 沿用场景业务记录中的规划身份。打开服务时复用故事归属和场景设置核查，并对照 Runtime 领取绑定导演 Session。写操作复查领取及最新业务状态。场景身份和 Session 取自可信绑定，导演请求提供操作内容和证据引用。

| 操作 | 输入与结果 |
| --- | --- |
| 查询本场 | 返回获准读取的开场、已确认变化、未决事项及结算状态。查询只读。 |
| 提交操作 | 使用稳定请求 ID 提交操作名、导演决定与可选 JSON 入参。先检查本场操作授权并保存意图，再分派给对应业务处理器。执行结果引用请求，区分完成、拒绝与待核查。 |
| 请求结束 | 使用稳定请求 ID 请求结束。服务根据已确认的变化和未决事项生成结算内容，并通过现有结果入口保存。最终场景状态以保存的结果为准。 |

## 本地记录与一致性

- 新记录保存在场景所在的 `collaborationRoot`，沿用运行步骤记录的外层格式。记录保存场景身份，通过领取关联到导演 Session，并区分请求、实际结果及结算引用。结果绑定请求内容和确认证据；会话仍由现有 JSONL Session 存储提供。
- 优先复用现有版本化、独占发布机制。场景内按单一有序记录流仲裁变更与结算。发布下一条记录前核对上一条及当前状态，遇到竞争时重读并校验赢家记录。结算占用该场景的写入位置后，再按已核对的记录保存结果，避免并发变更落在结算依据之外。
- 同一请求 ID 和相同内容重读原结果。同一 ID 携带不同内容时拒绝。仅存意图且效果无法确认时，保留待核查状态。若场景结果已保存而结算回执缺失，按该次结算所绑定的证据核对已有结果。无法核对时保留现场待核查。
- 在写入新场景结果前检查现有结果。旧场景及其结果继续由现有读取入口解释。场景执行内容按当前结构严格校验，拒绝旧格式、身份冲突和无效引用，并保留原文件。结算结果沿用现有格式。实现时核对场景查询、阅读稿和事件采用的读取条件；世界状态仍通过事件采用（`54b352d:src/story-workflow/legacy/world/story-event.ts`）及对应授权入口处理。

## 场景变更与结算规则

- 可信装配按场景绑定可执行操作。处理器使用自己的业务规则，返回实际结果、变化和证据引用，或返回拒绝原因。开侧门、商队改道和询问守卫是测试样例。结算从实际结果中的变化汇总事实。
- 结束请求遇到已有意图且结果尚缺失时，立即返回 `needs-completion`、缺失原因及该变更请求 ID。运行流程可定位负责该操作的执行方，在结果保存后再次请求结算。只有中断意图且效果无法核实的处理见后续恢复阶段。
- 结算汇总已确认事实，剧情未决事项可作为结算内容保存。没有变更请求的场景可显式结算。

## 实施顺序

1. **建立单场服务和只读查询。** 复用故事定位、设置读取和领取核查。用固定开场验证重复查询、越权拒绝和错误归属，核对查询前后的磁盘记录。
2. **实现 Scene Execution 的本地记录读写。** 校验身份、请求关联和记录结构，验证两次打开读到同一批记录。用独立调用方验证同一请求的竞争和冲突，覆盖旧格式拒绝。
3. **实现单场操作分派。** 根据场景授权分派操作，在执行前保存导演决定与意图，并记录业务处理器返回的结果。验证同场不同操作、越权拒绝及重复调用，结算汇总实际发生的变化。
4. **实现显式结束与结算。** 在同一写入仲裁下核对未完成请求和已确认变化，按确认后的业务规则处理证据不足。保存结果后用现有场景查询重新读取。验证重复请求、结算后变更、变更与结束竞争，以及结算写入后回执缺失的路径。
5. **完成集成回归和说明。** 在 `packages/workbench/src/story/tests/scene-execution.test.ts` 用固定用例跑通开场、变更和结算，更新模块 README、受影响目录的 AGENTS.md 与 Agent Note。

## 验收

- 固定样例可重读开场，保存一项经确认的场景变更，并从新入口和现有场景查询读到一致的结算。
- 导演决定、实际变化及剧情未决事项能逐项区分，并能追溯到该场景和导演 Session。
- 相同请求可重读，冲突请求、越权、记录格式错误和证据不足均有明确结果。并发变更与结算只采用有效证据。中断时，已提交记录保留且可核查。
- 历史验收从仓库根目录运行 `pnpm run build:tests`，再用 `node --test` 执行 `.test-dist/story-workflow/tests/scene-execution.test.js`、`.test-dist/story-workflow/tests/scene-runtime.test.js`、`.test-dist/story-workflow/legacy/tests/scenes.test.js`、`.test-dist/story-workflow/legacy/tests/run-workflow.test.js` 和 `.test-dist/story-workflow/legacy/tests/user-review.test.js`，最后运行 `git diff --check`。

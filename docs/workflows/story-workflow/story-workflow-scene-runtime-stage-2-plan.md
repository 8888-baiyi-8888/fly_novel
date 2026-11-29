# 第二阶段：Scene Execution 详细开发计划

本阶段交付绑定到单场的业务服务。可信调用方可以查询开场、提交一项受控变更、请求结算，并在重新打开后从本地业务记录读回状态。实现范围见[总体计划](story-workflow-scene-runtime-plan.md#第二阶段scene-execution)。

## 职责与实现位置

| 对象 | 位置与职责 |
| --- | --- |
| Scene Execution | [scene-execution.ts](../../../src/story-workflow/scene/scene-execution.ts) 绑定场景身份和获准操作，校验业务状态、确认依据及请求，决定何时保存变更或结算。 |
| Scene Execution 记录 | [scene-execution-records.ts](../../../src/story-workflow/scene/scene-execution-records.ts) 负责本地读写，归 Scene Execution 模块。它定义记录格式、核对身份和前序摘要、按顺序读取并独占发布。底层复用[版本化运行步骤记录](../../../src/story-workflow/legacy/run/run-records.ts)。 |
| 开场与结算存储 | 复用 [CollaborationStore](../../../src/story-workflow/legacy/storage/store.ts) 的场景设置及结果读写。现有[场景查询](../../../src/story-workflow/legacy/scene/scenes.ts)仍可读取结算。 |
| Scene Runtime | 提供[已保存的领取和 Session 关联](../../../src/story-workflow/scene/scene-runtime.ts)。业务结算由 Scene Execution 响应显式结束请求处理。 |

第二阶段用固定数据和可信调用方验证服务。场景导演在第三阶段通过 Scene Tools 调用本服务。LLM 由 Agent Loop 调用。角色回应、世界构建、暂停恢复和正式入口切换随各自阶段接入。

## 调用与授权

可信装配选择 `runId`、`storyId`、`sceneId` 及获准操作。这里的 `runId` 沿用场景业务记录中的规划身份。打开服务时复用故事归属和场景设置核查，并对照 Runtime 领取绑定导演 Session。写操作复查领取及最新业务状态。场景身份和 Session 取自可信绑定，导演请求提供操作内容和证据引用。

| 操作 | 输入与结果 |
| --- | --- |
| 查询本场 | 返回获准读取的开场、已确认变化、未决事项及结算状态。查询只读。 |
| 提交变更 | 使用稳定请求 ID 提交结构化场景操作，先保存导演决定与调用意图，再由可信规则核对依据。执行结果引用请求，明确区分已确认、拒绝与待核查。已确认的结果参与场景状态重建。 |
| 请求结束 | 使用稳定请求 ID 请求结束。服务根据已确认的变化和未决事项生成结算内容，并通过现有结果入口保存。最终场景状态以保存的结果为准。 |

## 本地记录与一致性

- 新记录保存在场景所在的 `collaborationRoot`。每条记录保存格式版本和场景身份，通过领取关联到导演 Session。记录区分请求、实际结果及结算引用。结果绑定请求内容和确认证据；会话仍由现有 JSONL Session 存储提供。
- 优先复用现有版本化、独占发布机制。场景内按单一有序记录流仲裁变更与结算。发布下一条记录前核对上一条及当前状态，遇到竞争时重读并校验赢家记录。结算占用该场景的写入位置后，再按已核对的记录保存结果，避免并发变更落在结算依据之外。
- 同一请求 ID 和相同内容重读原结果。同一 ID 携带不同内容时拒绝。仅存意图且效果无法确认时，保留待核查状态。若场景结果已保存而结算回执缺失，按该次结算所绑定的证据核对已有结果。无法核对时保留现场待核查。
- 在写入新场景结果前检查现有结果。旧场景及其结果继续由现有读取入口解释。新增记录使用明确的初始版本，读取时拒绝未知版本、身份冲突和无效引用。结算结果优先沿用现有格式。实现时核对场景查询、阅读稿和事件采用的读取条件；世界状态仍通过[事件采用](../../../src/story-workflow/legacy/world/story-event.ts)及对应授权入口处理。

## 场景变更与结算规则

- 首个受控变更为开侧门。调用方提交导演决定及证据引用，可信装配提供只读确认函数，服务将确认或拒绝结果关联到已保存的决定和意图。
- 结束请求遇到已有意图且结果尚缺失时，立即返回 `needs-completion`、缺失原因及该变更请求 ID。调用方可定位负责该操作的执行方，在结果保存后再次请求结束。工具接入后由导演接收具体反馈并协调相关 Agent。只有中断意图且效果无法核实的处理见后续恢复阶段。
- 结算汇总已确认事实，剧情未决事项可作为结算内容保存。没有变更请求的场景可显式结算。

## 实施顺序

1. **建立单场服务和只读查询。** 复用故事定位、设置读取和领取核查。用固定开场验证重复查询、越权拒绝和错误归属，核对查询前后的磁盘记录。
2. **实现 Scene Execution 的本地记录读写。** 固定身份、请求关联及版本校验，验证两次打开读到同一批记录。用独立调用方验证同一请求的竞争和冲突，保留旧记录读取路径。
3. **实现首个受控场景变更。** 按确认后的业务契约保存导演决定和意图，核验证据并发布结果。读取当前场景时从开场和已确认结果派生处境。验证无依据、越权和待核查请求不会进入已确认事实。
4. **实现显式结束与结算。** 在同一写入仲裁下核对未完成请求和已确认变化，按确认后的业务规则处理证据不足。保存结果后用现有场景查询重新读取。验证重复请求、结算后变更、变更与结束竞争，以及结算写入后回执缺失的路径。
5. **完成集成回归和说明。** 在 `src/story-workflow/tests/scene-execution.test.ts` 用固定用例跑通开场、变更和结算，更新模块 README、受影响目录的 AGENTS.md 与 Agent Note。

## 验收

- 固定样例可重读开场，保存一项经确认的场景变更，并从新入口和现有场景查询读到一致的结算。
- 导演决定、实际变化及剧情未决事项能逐项区分，并能追溯到该场景和导演 Session。
- 相同请求可重读，冲突请求、越权、未知版本和证据不足均有明确结果。并发变更与结算只采用有效证据。中断时，已提交记录保留且可核查。
- 从仓库根目录运行 `pnpm run build:tests`，再用 `node --test` 执行 `.test-dist/story-workflow/tests/scene-execution.test.js`、`.test-dist/story-workflow/tests/scene-runtime.test.js`、`.test-dist/story-workflow/legacy/tests/scenes.test.js`、`.test-dist/story-workflow/legacy/tests/run-workflow.test.js` 和 `.test-dist/story-workflow/legacy/tests/user-review.test.js`，最后运行 `git diff --check`。

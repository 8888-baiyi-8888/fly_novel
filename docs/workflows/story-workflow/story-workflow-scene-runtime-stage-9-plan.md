# 第九阶段 Story Runtime 详细开发计划

Story Runtime 在一个故事任务的作用域内运行故事导演。导演在同一 Agent Loop 中调用获准的 Story Tools、读取结果并继续决策。首个验收用例是让一个已获准直接演绎的子故事启动场景、取得已核对的结算并提交回报。阶段范围见[总计划](story-workflow-scene-runtime-plan.md#第九阶段story-runtime)。

## 职责与接入范围

| 模块 | 第九阶段职责 |
| --- | --- |
| [故事导演装配](../../../packages/agents/src/story/story-director/runtime.ts) | 创建导演实例、配置模型和会话后端、注册调用方提供的工具。 |
| [Story Runtime](../../../packages/story-workflow/src/story-runtime/AGENTS.md) | 组装任务上下文、选择工具、运行导演、关联会话并处理取消和恢复。 |
| [Story Execution](../../../packages/story-workflow/src/story-execution/AGENTS.md) | 核对故事归属、权限和进度，分派演绎，保存决定并重读业务证据。 |
| [Scene Runtime Manager](../../../packages/story-workflow/src/scene-runtime-manager/AGENTS.md) | 领取场景执行权、运行场景导演、恢复场景、结算并完成场间交接。 |

用受控入口接入真实的 Story Execution 与 Scene Runtime Manager。统一运行入口切换、运行级批次和用户审阅接线由[第十阶段](story-workflow-scene-runtime-plan.md#第十阶段story-workflow-manager)完成。旧文档中的[父子导演委派](story-workflow-stage-2-director-delegation-plan.md)和[按保存点恢复](story-workflow-stage-10-recovery-run-entry-plan.md#按保存点恢复)用于补充回报、裁决和证据核对。

## 导演任务与工具

可信调用方提供工具绑定的业务身份。修改故事树时，调用方持有该树的执行权。导演上下文包含当前任务的目标、背景、约束、已保存决定和获准证据，工具参数只接收当前任务的业务决定。业务接口在每次执行前重读当前状态，已注册的工具也须通过前置条件校验。

| 任务阶段 | 工具与结果 |
| --- | --- |
| 初步规划 | `submit_story_plan` 保存事件或无事件结果，返回分配后的规划身份。 |
| 子故事决定 | `submit_story_decision` 保存拆分安排或直接演绎决定。拆分结果交给故事侧分派子任务。 |
| 直接演绎 | `run_story_scenes` 分派当前子故事，取得结算并保存回报所需的模拟输入。 |
| 子故事回报 | `submit_story_report` 在演绎结果已保存后提交回报，重读本故事的场景证据并取得直属上级回执。 |
| 父故事评估 | `submit_story_assessment` 在子项均已完成或取消后提交评估。补充安排保存后回到推进阶段，最终评估按既有流程形成父故事回报。 |

## 分步开发与验收

### 1. 建立单个故事任务的运行入口

明确首次运行、恢复、正常收束、取消和待核查的返回语义。以可信任务身份打开运行范围，从业务记录组装提示词，通过应用工厂创建实例并注册获准工具。沿用现有取消和释放约定，等待导演、工具和会话资源完成清理后返回。以一次导演调用推进本次任务，工具结果在该轮内回送给导演。

**验收** 用模型替身验证导演收到正确的任务和工具。跨故事输入和不符合进度的调用被拒绝，取消或装配失败后实例与会话可正常关闭。

### 2. 跑通启动场景到提交回报

从已保存直接演绎决定的最小子故事开始。导演调用 `run_story_scenes` 后，由 Story Execution 通过场景管理器取得结算，并用既有故事步骤保存、重读模拟输入。工具在该步骤确认后把摘要、变化、未决事项和场景证据交回导演。导演在同一轮据此调用 `submit_story_report`，由直属上级提供回执，再按故事记录确认完成。

**验收** 固定模型替身在同一故事导演 Turn 依次调用演绎和回报工具。提前回报被拒绝。可从故事回报按序重读所有场景结算，故事导演、场景导演和角色的 Session 分别可查。

### 3. 接入规划、拆分、父级评估和上级协助

沿用现有规划、拆分、发展与评估提示词中的业务职责，改用对应工具提交决定。场景请求上级协助时，复用已有的提前汇报、直接上级裁决和证据记录。子故事回报送达直属上级后，由父故事导演根据已核对的子项结果提交评估；补充安排重新进入推进，直属上级的终止决定按既有方式保存已发生的经过。

**验收** 一个父故事能够生成子任务、接收实际场景回报并提交评估。分别验证补充推进和上级终止的记录与流转。各导演只收到属于其职责和当前任务的上下文与工具。

### 4. 以业务证据判定完成

定义各任务的完成证据。规划以已保存的规划为准，拆分以已保存并可重读的子项安排为准，直接演绎以核对通过的场景结算、故事回报和上级回执为准，父故事以最终评估和已保存的回报为准。区分导演正常返回、未提交决定、工具失败、步数耗尽和取消。正常返回后按当前任务重读业务证据，给调用方返回可定位的结果或待处理原因。

**验收** 导演只回复「已完成」或触发步数上限时，缺少上述证据的故事保持原进度。记录归属、场景引用或评估与回报不一致时返回可定位的核查原因。

### 5. 接通会话持久化和恢复

在可信运行记录中关联任务身份与故事导演 Session。规划在获得业务规划 ID 之前使用调用方预留的任务身份，保存后关联规划 ID。已有故事按业务运行标识、故事 ID 和导演任务核对会话归属。复用 [Agent Loop 的会话恢复](../../../packages/harness/plugins/loop/README.md)和 [Session 持久化](../../../packages/harness/plugins/session-persistence/README.md)。恢复前核对任务身份、当前授权和已保存业务进度，再用原 Session 恢复导演。新增持久化记录须声明格式版本及对未知版本的读取策略。

恢复时依据原工具调用位置和业务请求身份核对进度。已保存的业务结果在归属与输入一致时用于重建丢失的工具结果；场景执行的恢复交由 Scene Runtime Manager 继续原任务。证据证明调用从未开始时可在复核权限后按原身份执行。已开始且结果无法确认时，保留原请求并返回待核查。Session 保存模型上下文和检查点，业务记录决定步骤是否已经生效。

**验收** 分别在场景结算已提交但工具结果未回写、子故事回报已保存但父级评估未完成时中断，重开后复用已核对结果，只执行缺失步骤。验证更换任务、权限过期、结果不明和重复启动的拒绝路径。

## 检查与交付

新增第九阶段的聚焦测试放在 `packages/workbench/src/story/tests/`，覆盖单轮工具闭环、权限、显式完成证据及恢复。执行 `pnpm run build:tests` 后运行新增用例，并回归以下现有用例。

```powershell
node --conditions=fly-novel-test --test packages/workbench/.test-dist/src/story/tests/story-execution.test.js packages/workbench/.test-dist/src/story/tests/scene-runtime-manager.test.js packages/agents/.test-dist/tests/agent-loop-tool-recovery.test.js
git diff --check
```

交付时记录受控运行入口、任务与会话的绑定、可重读业务证据以及恢复失败的诊断结果，供第十阶段接入正式运行入口。

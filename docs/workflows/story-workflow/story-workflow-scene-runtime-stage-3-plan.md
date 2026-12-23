# 第三阶段：Scene Tools 详细开发计划

本阶段给场景导演接入一个角色调用工具。导演选择本场的一名角色并给出互动任务。角色 Agent 以自然语言回应，工具原样把文本交给导演。阶段边界见[总体计划](story-workflow-scene-runtime-plan.md#第三阶段scene-tools)。

开场和任务沿用导演运行上下文。场景收场由运行流程处理。世界构建工具随第五阶段接入，角色档案、本轮交代和会话隔离见[第四阶段计划](story-workflow-scene-runtime-stage-4-plan.md)。

## 工具契约

工具名为 `call_scene_character`，每次调用一名角色。导演收到的候选信息由可信装配提供，包括可调用角色的 ID、名称及本场可公开的出场信息。

| 字段 | 约定 |
| --- | --- |
| `characterId` | 当前场景获准调用的角色 ID。导演从已给出的候选中选择。 |
| `task` | 非空的互动任务，例如请守卫说明北门开放时间。角色 Agent 自主决定如何回应。 |
| `context` | 可选。本轮才向该角色交代的场景信息，随互动任务进入该角色的对话。 |

工具的场景身份、导演 Session 和角色档案授权由可信装配提供。工具参数由 Tools 校验。角色回复使用自然语言，成功时工具返回原文。请求 ID、选定角色和运行结果由 Scene Execution 保存。本轮交代的原文留在会话，场景操作以其摘要核对重复提交。角色文字可以描述行动尝试，实际发生的业务效果由相应操作记录。

## 接线与职责

1. **应用装配。** [场景导演装配](../../../packages/agents/src/story/scene-director/runtime.ts)从 Scene Runtime 接收已领取的场景及导演 Session。可信配置提供本场角色候选、档案版本和角色模型。应用为有候选的导演实例注册工具。
2. **工具转发。** [工具定义](../../../packages/agents/src/story/scene-director/tools/call-scene-character.ts)通过[Tools 调用上下文](../../../packages/harness/plugins/tools/contracts.ts)核对会话及工具调用，把请求和取消信号交给[场景角色互动](../../../packages/story-workflow/src/scene-execution/scene-character-interaction.ts)。请求 ID 由场景、导演 Session、Turn、Step 和 Tool Call ID 派生。
3. **授权、记录和分派。** 场景角色互动从授权候选中核对角色 ID 与当前档案版本，经 [`submitChange()`](../../../packages/story-workflow/src/scene-execution/scene-execution.ts) 保存意图并运行角色。Scene Execution 保留回复原文或程序产生的失败结果。
4. **角色运行。** [应用角色装配](../../../packages/agents/src/story/character/runtime.ts)复用角色 Preset 和系统提示词服务。导演接收角色自然语言原文。资料传递、实例复用及释放见[第四阶段计划](story-workflow-scene-runtime-stage-4-plan.md)。

## 失败与重复调用

| 情况 | 预期 |
| --- | --- |
| 参数格式错误、角色越权或场景已结算 | 返回明确失败，角色模型调用次数为零。 |
| 角色正常回应、等待或婉拒 | 保存并返回自然语言。程序不分析回复是否表达同意或拒绝。 |
| 同一次调用重复提交 | 重读同一请求已保存的结果。同一身份携带不同输入时拒绝。 |
| 工具取消、模型失败或空回复 | 传播取消信号，并按已有 Tools 失败契约返回。明确的失败结果保存在场景操作记录。 |
| 请求只有意图而结果尚无法核实 | 保留意图，按 Scene Execution 待核查语义处理。后续跨进程恢复随 Scene Runtime Manager 接入。 |

## 实施顺序

1. **接入获准角色。** 核对角色档案和版本，分别提供导演可见的候选信息及角色自身可见的资料。
2. **实现并绑定角色调用工具。** 按本场绑定 Scene Execution，复用现有 Tools 的注册、执行及释放。
3. **跑通正常链路。** 使用固定模型替身运行导演和角色的实际 Agent Loop。导演的下一步能读取角色的自然语言原文，结果可从场景记录重读。
4. **验证拒绝、取消与去重。** 验证未授权角色及非法输入不触发角色模型，重复请求只发起一次角色回应，取消或失败可追溯。更新模块说明和受影响目录的 AGENTS.md。

## 验收

- 本阶段的场景工具集合只包含角色调用工具。导演能在同一 Turn 收到回应并继续；导演 Turn 正常返回后，业务结算状态由运行流程管理。
- 工具调用与 Scene Execution 操作记录可以互相追溯。候选名单仅包含本场授权角色，导演工具返回角色回应原文。
- 在仓库根目录运行 `pnpm run build:tests`，再用 `node --test` 执行 Scene Tools、Scene Execution 和 Scene Runtime 的聚焦测试，最后运行 `git diff --check`。

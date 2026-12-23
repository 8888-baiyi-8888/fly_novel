# 第四阶段：角色 Agent 模块详细开发计划

本阶段沿用第三阶段的角色调用链路。让同一角色能在一场内继续对话，让不同角色只读取各自获准的资料，并按现有业务记录区分角色说了什么、尝试了什么和实际发生了什么。范围见[总体计划](story-workflow-scene-runtime-plan.md#第四阶段角色-agent-模块)。

角色对导演的回复继续使用自然语言，由工具原样返回。调用身份、资料版本和实际执行结果由程序记录。角色通过具体工具表达需要程序处理的动作。

## 优先复用的机制

| 能力 | 复用入口及本阶段工作 |
| --- | --- |
| 导演调用角色 | 沿用 [`call_scene_character`](../../../packages/agents/src/story/scene-director/tools/call-scene-character.ts) 和[场景角色互动](../../../packages/story-workflow/src/scene-execution/scene-character-interaction.ts)。导演继续提供角色 ID 和任务。Scene Execution 保留调用去重、结果记录和取消传播。 |
| 角色 Agent 与会话 | 复用[角色 Preset](../../../packages/agents/src/story/character/preset.ts)、[角色应用装配](../../../packages/agents/src/story/character/runtime.ts)和[现有 Agent Loop、Session](../../../packages/agents/README.md)。把角色实例的所有权从单次调用移到当前场景，沿用 Agent Manager 创建、运行和释放实例。 |
| 角色档案 | 复用 [CharacterStore 的版本化读取](../../../packages/agents/plugins/character/store.ts)及[角色提示词插件](../../../packages/agents/prompts/character-system-prompt/plugin.ts)。应用核验档案后通过插件配置提供给角色。 |
| 场景资料和操作记录 | 复用 [Scene Execution](../../../packages/story-workflow/src/scene-execution/scene-execution.ts)及其现有记录入口。以场景事实、逐角色获准感知和实际读回的内容追溯角色认知。 |

## 角色生命周期

同一场景内，相同角色在授权和模型配置有效时复用同一个 Agent 和 Session。其他角色、导演和其他场景各有自己的 Session。角色实例首次被调用时创建，场景正常退出、失败或取消时释放。重复工具请求沿用原请求号重读结果，模型不会因此再运行一次。

每次调用前重核角色档案版本和获准资料。若已写进历史的资料失去授权，关闭该角色实例，以当前获准资料开启新 Session。授权更新方式见[场景导演调用角色](../../../packages/story-workflow/README.md#场景导演调用角色)。本阶段验证单场内的连续互动，跨进程及跨场恢复归 Scene Runtime Manager。

## 角色档案和本轮信息

- **角色档案。** 应用读取获准版本的档案，在角色实例创建时将档案传给角色提示词插件。每次调用前核对档案版本。
- **本轮交代。** 导演调用角色时，可在任务旁提供这次才应交给该角色的信息。文本进入角色自己的对话。角色会话沿用现有 JSONL Session 后端，场景操作记录保存档案版本、内容摘要和成功调用的角色会话消息引用。

## 角色回应与实际效果

| 数据 | 记录方式 |
| --- | --- |
| 角色回复 | 保留原文，关联导演工具调用和角色 Session。 |
| 行动尝试 | 已有具体业务工具时，由工具记录请求、行动角色及场景身份。角色口头描述也可作为导演后续决策的输入。 |
| 实际变化 | 由对应业务处理器确认并返回实际结果，Scene Execution 保存结果及证据。写入世界资料沿用其可信授权入口。 |
| 逐角色感知 | 由获准的来源确定哪些角色看到或听到了某项结果，按角色身份形成可读取证据。 |

按实际能力注册行动工具。阶段测试可使用固定业务处理器验证记录链路，具体工具的入参和规则由对应业务场景确定。

## 实施步骤与验收

1. **改为按场持有角色实例（已验收）。** 复用 Agent Manager 和 Session。验证同一角色连续两次调用保留上下文，两名角色互相隔离，退出和取消时完成释放。见[场景工具联调](../../../packages/workbench/src/story/tests/scene-tools.test.ts)。
2. **接通档案和本轮信息（已验收）。** 档案进入角色系统提示词，导演本轮交代进入该角色对话。验证角色隔离、历史承接及重复调用的内容核对。
3. **保存资料交付与行动证据（已验收）。** 复用现有会话和操作记录关联本轮交代。通过固定业务处理器验证行动请求和实际效果另行记录，角色自然语言中的动作描述只作为回应保存。
4. **联调导演和两个角色（已验收）。** 固定模型替身通过第三阶段工具发起多轮互动，覆盖正常回应、重复调用、撤回角色及其资料授权、取消和角色之间的信息隔离。撤回后重新授权时，角色读取当前档案并开启新会话，另一角色继续使用原会话。

实现后运行 `pnpm run build:tests`，再运行新增角色联调用例及受影响的 Scene Tools、Scene Execution、角色资料与 Session 聚焦测试，最后运行 `git diff --check`。

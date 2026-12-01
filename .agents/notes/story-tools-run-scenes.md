# 故事导演的场景演绎工具

Story Execution 提供直接演绎任务分派和结算重读。工具 `run_story_scenes` 接受空参数，执行调用方绑定的任务，由 Story Execution 核对任务、授权和结算证据。

故事导演工厂在创建实例时注册调用方提供的工具。测试绑定场景演绎工具并通过该工厂创建导演，再用受控 Agent Loop 调用。正式故事入口直接使用 Story Execution 执行演绎。Story Runtime 接入工具的时机归第九阶段。

`pnpm run build:tests` 和 Story Execution、Scene Runtime Manager 聚焦测试覆盖编译与回归。工具联调用模型替身验证了拒绝额外故事身份和返回已读回的结算。

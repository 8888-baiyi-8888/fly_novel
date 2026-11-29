# Scene Runtime 迁移边界

正式运行的场景编排将回合调度与故事级结果交接合在同一路径。按[第一阶段架构核查](../../docs/workflows/story-workflow/story-workflow-scene-runtime-architecture.md)的边界，将单场导演的运行和恢复放在场景侧，保留故事树的直接演绎回调作为集成点。

Story Workflow 接收可核实的场景结果并负责故事级推进。场景导演使用自身 Session 调用受控业务工具，业务记录负责恢复时判断结果是否可重用。当前阶段只记录边界，正式执行按原路径运行。测试编译通过，故事侧 42 项和 Harness 复用侧 32 项通过，2 项真实模型测试跳过。

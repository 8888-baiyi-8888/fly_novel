# Scene Runtime 启动条件

查询和启动共享只读检查。已有 Runtime 领取时，按当前场景上下文核对领取和退出。无领取时，按场景结果、角色参与的顺序检查旧业务证据，两种证据均阻止启动。查询结果是快照，执行权由现有运行步骤记录的独占发布确定。

启动检查复用旧存储的读取接口，沿用原有版本化记录。导演 Turn 退出记录绑定领取时的 Session，场景结算继续由业务结果记录表示。

`pnpm run build:tests` 通过。Scene Runtime、旧场景及正式工作流共 18 项聚焦测试通过。并发测试让两个入口抵达领取文件的发布点，再执行实际硬链接，核对唯一领取、模型调用和 Session。验证入口见[第一阶段计划](../../docs/workflows/story-workflow/story-workflow-scene-runtime-stage-1-plan.md#验证与完成条件)。

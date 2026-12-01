# 场景运行与执行

## 仓库结构

- `scene-runtime.ts`：独立场景任务的启动、开场上下文、领取、取消和只读状态查询。
- `scene-runtime-manager.ts`：最小子故事的场景执行权、恢复、自动结算与续场。
- `scene-tool-recovery.ts`：按原导演调用身份核对并重用结果，独占分派已证实未开始的工具调用。
- `scene-character-interaction.ts`：本场角色授权及档案校验，经 Scene Execution 记录自然语言互动。
- `scene-execution.ts`：已领取场景的业务查询、变更与显式结算。
- `scene-execution-records.ts`：单场版本化业务记录、读回核对与顺序发布。
- `story-scenes.ts`：创建和读取已获准直接演绎故事的场景设置与结算。
- `scene-schedule-context.ts`：在单场许可内核对角色授权并提供可见经历。
- `scene-map-evidence.ts`、`scene-event-evidence.ts`：已保存的地图来源和已采用场景事件校验。
- `scene-participation-records.ts`、`scene-interaction-evidence.ts`：读取角色参与和逐回合互动证据时使用的格式及核对。

# 场景运行与执行

## 仓库结构

- `scene-runtime.ts`：独立场景任务的启动、开场上下文、领取、取消和只读状态查询。
- `scene-character-interaction.ts`：本场角色授权及档案校验，经 Scene Execution 记录自然语言互动。
- `scene-execution.ts`：已领取场景的业务查询、变更与显式结算。
- `scene-execution-records.ts`：单场版本化业务记录、读回核对与顺序发布。

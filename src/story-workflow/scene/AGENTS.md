# 场景运行与执行

## 仓库结构

- `scene-runtime.ts`：独立场景任务的启动、开场上下文、领取、取消和只读状态查询。
- `scene-execution.ts`：已领取场景的业务查询、变更校验及提交。
- `scene-execution-records.ts`：单场版本化业务记录、读回核对与顺序发布。

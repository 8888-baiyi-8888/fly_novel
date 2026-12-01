# Scene Runtime

## 仓库结构

- `scene-runtime.ts`：打开场景上下文、独占领取、启动导演、传递取消及记录退出。
- `scene-schedule-context.ts`：在本场运行范围内提供角色许可和获准经历。

应用负责装配场景导演和 Session。单场的领取与退出按运行步骤持久化。

# 故事世界证据与调度

## 仓库结构

- `story-world-materials.ts`：限制交付读取范围并生成规划使用的资料快照。
- `story-event.ts`、`scene-event.ts`：采用并重读已结算的场景事件及事件格式。
- `story-convoy-state.ts`、`convoy-state.ts`：商队状态授权、版本化操作、回执及记录格式。
- `world-progress.ts`：导演评估使用的可信事件、状态及目标证据。
- `story-world-schedule.ts`、`world-schedule.ts`：世界时间窗、场景准入、占用和结算及其记录。
- `story-schedule-context.ts`：当前排期执行的许可及角色经历范围。

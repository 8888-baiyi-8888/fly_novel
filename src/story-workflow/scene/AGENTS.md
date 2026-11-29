# 场景演绎

## 仓库结构

- `story-run-scene.ts`：正式运行的场景准备、互动、收尾和续场。
- `scene-runtime.ts`：独立场景任务的启动、开场上下文、领取、取消和只读状态查询。
- `scenes.ts`：场景设置及结果查询。
- `story-map-scene.ts`、`map-scene.ts`：地图核查与补充流程及证据格式。
- `story-character-participation.ts`、`character-participation.ts`：角色邀请、逐角色授权、参与记录及格式。
- `story-scene-interaction.ts`、`scene-interaction.ts`：互动记录服务与事件、感知、行动和派发格式。
- `run-interaction.ts`：从已保存的互动位置推进一个批次。

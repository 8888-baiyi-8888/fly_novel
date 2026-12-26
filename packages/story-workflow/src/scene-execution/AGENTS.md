# Scene Execution

## 仓库结构

- `scene-execution.ts`：查询已领取场景、分派获准的业务操作、显式结算。
- `scene-execution-records.ts`：场景操作和结算事件的顺序发布与重读核对。
- `scene-character-interaction.ts`：核对角色授权和档案版本，通过业务操作调用角色并保存其结果。
- `story-scenes.ts`：创建并查询属于直接演绎故事的场景。

场景工具的参数与调用入口位于 `packages/agents/src/story/scene-director/tools/`，由应用绑定当前场景和获准能力。

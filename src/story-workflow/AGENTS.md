# 故事级工作流目录说明

## 仓库结构

- `index.ts`：应用可用的统一入口，导出现行规划、故事执行和场景契约。
- `legacy/`：Scene Runtime 引入前的只读源码和测试归档，独立于现行构建及测试入口。
- `story-workflow-manager/`：故事运行入口、本地执行权、批次和恢复。
- `story-runtime/`：故事导演调用、取消、资源释放和模型响应接入。
- `story-execution/`：故事规划、父子决定、场景分派、上级协助和回报。
- `scene-runtime-manager/`：多场编排、执行权、工具恢复、结算和续场调度。
- `scene-runtime/`：单场上下文、独占领取、导演运行和退出记录。
- `scene-execution/`：场景查询、业务操作、角色互动及结算记录。
- `records/`：故事与场景共用的业务存储、记录格式和子故事阅读稿。
- `run/`：故事与场景共用的运行步骤记录、文件发布和本地执行者判断。
- `tests/`：场景运行、角色工具、故事推进和中断恢复测试，以及真实模型验收。
- `README.md`：模块职责、文件格式和使用约定。

职责按[故事与场景运行流程](../../docs/workflows/story-workflow/story-workflow-scene-runtime-plan.md#6-故事与场景运行流程参考)组织。应用在 `src/app/` 装配 Agent，Scene Tools 位于 `src/tools/scene/`，角色与世界构建 Agent 通过现有 Harness 接入。

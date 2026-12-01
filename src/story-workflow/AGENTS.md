# 故事级工作流目录说明

## 仓库结构

- `index.ts`：应用可用的统一入口，导出旧工作流契约及独立场景入口。
- `legacy/`：Scene Runtime 引入前的全部实现及其回归测试。正式入口在切换前使用此处实现。
- `scene/`：Scene Runtime、Scene Runtime Manager、Scene Execution 和场景角色互动。
- `story-execution.ts`：核对故事树的直接演绎任务并分派场景。
- `story-assistance.ts`：保存场景向直接上级发起的请求，重读已保存裁决。
- `story-simulation.ts`：故事树的直接演绎生命周期与上级裁决。
- `story-tree-execution.ts`：故事树执行权、批次及中断恢复入口。
- `story-progression.ts`：导演规划、受执行权约束的父子故事推进、暂停和回报。
- `story-progress.ts`：核对故事分支和暂停快照，领取已保存的继续位置。
- `story-query.ts`：核对故事身份、上级链、安排和完成证据。
- `story-store.ts`、`story-record-formats.ts`：故事与场景读写、版本和证据校验。
- `story-review-evidence.ts`、`story-world-evidence.ts`：推进时使用的父故事审阅和世界目标证据。
- `story-model-output.ts`：导演输出解析及按校验结果重试。
- `story-decision-output.ts`：读取并保存已核验的故事导演决定。
- `run-records.ts`、`run-file.ts`：运行步骤的版本校验和原子发布。
- `run-owner.ts`：故事和场景的本地执行者身份及退出判断。
- `substory-document.ts`：从已结算场景生成和发布阅读稿。
- `tests/`：场景运行、角色工具、故事推进和中断恢复测试。`story-fixtures.ts` 保存脚本化导演、已保存规划和现行故事推进夹具。`scene-runtime-manager-real.manual.ts` 通过应用入口使用现有角色库，核对场景结算与上级回执。
- `README.md`：模块职责、文件格式和使用约定。

生产代码通过公开契约接收应用装配的能力。存储内部类和记录格式供业务实现和测试使用。

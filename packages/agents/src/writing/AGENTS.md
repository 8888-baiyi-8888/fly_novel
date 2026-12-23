# 小说创作 Agent

## 仓库结构

- `writer/` 写作与 Deep Agents 入口。
- `chapter-evaluator/` 章节评估。
- `shared/` 处理写作、评估及操作 Agent 的轮次取消与监听释放。
- `novel-operator/` 按任务派生操作 Agent，只接收工作台已绑定的小说操作。

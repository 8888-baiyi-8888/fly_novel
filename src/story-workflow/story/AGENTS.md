# 故事规划与推进

## 仓库结构

- `story-progression.ts`：导演规划、父子故事顺序推进和回报。
- `story-tree-execution.ts`：故事执行权、批次和中断恢复入口。
- `story-progress.ts`：核对故事分支和暂停记录，领取保存的继续位置。
- `story-query.ts`：核对故事身份、上级链、安排和完成证据。
- `story-execution.ts`：核对直接演绎任务并分派场景。
- `story-simulation.ts`：直接演绎生命周期、提前汇报和上级裁决。
- `story-assistance.ts`：保存场景的上级协助请求并重读裁决。
- `story-model-output.ts`：解析故事导演输出并按校验结果重试。
- `story-decision-output.ts`：保存和重用已核验的故事导演决定。

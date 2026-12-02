# Story Execution

## 仓库结构

- `story-planning.ts`：核验输入、请求导演规划并保存初步安排。
- `story-progression.ts`：父子故事决定、推进、按量暂停和回报。
- `story-execution.ts`：核对直接演绎任务，调用场景管理器并汇总结算。
- `story-decisions.ts`：核对并保存演绎决定、子故事回报、父故事评估及补充安排。
- `story-simulation.ts`：直接演绎生命周期、上级裁决和已结算模拟输入的保存。
- `story-assistance.ts`：场景上级协助请求与裁决重读。
- `story-decision-output.ts`：按输入摘要保存与重用已核验的导演决定。
- `story-progress.ts`：核对故事分支、恢复位置及暂停记录。
- `story-query.ts`：只读核查故事身份、上级链、安排与完成结果，并按故事树顺序提供已结算素材。
- `tools/`：故事导演调用故事执行的工具。

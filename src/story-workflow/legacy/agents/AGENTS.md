# 故事 Agent 适配

## 仓库结构

- `child-director.ts`：使用注入的导演创建能力执行单次调用，传播取消并释放实例。
- `story-character-runtime.ts`：同一子故事内的角色实例、Session、参与响应和资源释放。
- `model-output.ts`：结构化输出解析和纯生成的格式修正。

# Story Runtime

## 仓库结构

- `story-director-runtime.ts`：单次故事导演调用的作用域、取消和释放。
- `story-task-runtime.ts`：绑定当前子故事任务，运行演绎判断或直接演绎与回报的导演轮。
- `story-model-output.ts`：现行导演输出的解析、校验错误和修正请求。

导演实例和模型由应用层装配。Story Runtime 向执行层交付导演结果。

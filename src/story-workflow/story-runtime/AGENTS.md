# Story Runtime

## 仓库结构

- `story-director-runtime.ts`：单次导演调用的作用域、取消、释放和退出诊断。
- `story-task-runtime.ts`：装配规划、演绎决定、直接演绎与回报及父故事评估的导演轮。
- `story-task-session.ts`：绑定故事导演会话、独占执行权和原工具调用的恢复结果。
- `story-model-output.ts`：现行导演输出的解析、校验错误和修正请求。

导演实例和模型由应用层装配。Story Runtime 向执行层交付导演结果。

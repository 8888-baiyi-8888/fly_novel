# @fly-novel/workbench

通过[公共入口](src/index.ts)装配当前工作区。调用方传入可信目录和已校验的操作输入，负责在结束时释放打开的工作区。工作台不解析请求体或拼装页面地址。

## 世界

使用 `openWorldInitializationWorkflow` 绑定初始化任务和持久化证据。进度观察返回清理函数。受管世界由 `ManagedWorldStorage` 和 `WebWorldInitialization` 绑定，外部资料沿用只读来源。恢复时根据[世界业务包](../world-init/README.md)的记录核查，不能用模型会话代替确认。

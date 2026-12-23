# @fly-novel/harness

从包入口调用 `createHarness()` 创建独立的 Cordis Context、插件和预设注册表、工厂与实例管理器。默认只注册通用子 Agent。传入预设清单和完整插件清单时，按传入顺序注册并检查每个插件绑定。缺失绑定会拒绝创建。模型路由、文件与工具授权由调用方提供。

`manager.create` 在初始化期间占用实例 ID。任务结束后由持有者调用 `manager.dispose(id)`，关闭框架前等待 `manager.disposeAll()`。子任务和 Agent Loop 在作用域释放前结束，插件负责注销自身服务。JSONL 持久化由宿主显式装配。业务进度与 Session 事件各自保存。

独立插件见[插件目录](plugins/AGENTS.md)。框架内的 [read_file](src/tools/read-file.ts) 和文件插件的 `read` 分别注册，不互相替代。小说预设由[领域入口](../../src/agents/bootstrap.ts)组合。

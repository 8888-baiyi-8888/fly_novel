# Story Workflow 按运行流程划分

[故事与场景运行流程](../../docs/workflows/story-workflow/story-workflow-scene-runtime-plan.md#6-故事与场景运行流程参考)区分运行管理、导演运行、业务执行和工具。源码按这些长期职责组织，故事与场景各有对应目录。

Story Runtime 统一一次导演调用的取消和资源释放。Story Execution 负责规划、业务决定和场景分派。Scene Tools 放在现有工具模块的 `scene/` 下，由应用绑定导演、角色与专用 Agent。故事和场景记录格式分文件维护，业务记录的版本和路径沿用原协议。

聚焦验证涵盖正式应用与工具入口加载、故事推进与恢复、角色工具、场景结算和跨进程领取。

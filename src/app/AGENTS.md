# src/app 目录说明

## 仓库结构

- `README.md`：目录职责和使用说明。
- `agents/`：各类 Agent 的应用层创建入口。
- `novel-writing.ts`：打开小说工作区，提供创建小说、初始资料生成、单章草稿和章节批次入口。
- `novel-workbench.ts`：绑定当前工作区并提供人和 Agent 共用的小说操作。
- `novel-workbench-cli.ts`：小说终端工作台命令和 Agent 操作入口。
- `story-workflow.ts`：装配故事和场景导演、独立故事任务、Scene Runtime Manager 及受管故事入口。
- `story-workflow-real-example.ts`：读取初始化交付，用正式入口和真实模型分批演绎。
- `tests/`：所属模块的自动化测试。
- `web/`：本机 Web 工作台启动、HTTP 接口、只读交付绑定和受管世界初始化。
- `world-initialization-entry.ts`：世界初始化可信应用及业务服务装配入口。
- `world-initialization-files-debug.ts`：世界初始化受控文件工具的真实模型交互调试入口。
- `world-initialization-full-example.ts`：世界初始化全流程真实模型样例，用户输入由文件顶部字符串模拟。
- `world-initialization-layout.ts`：本机世界初始化目录、业务根和负责人布局。
- `world-initialization-progress.ts`：世界初始化样例的主 Agent 实时进度提示。
- `world-initialization-resume.ts`：本机初始化工作区的任务、会话与成果续跑前核查。
- `world-initialization-workflow.ts`：世界初始化任务、讨论、审阅与发布的可信交互 API。
- `world-review.ts`：世界资料审阅正文、差异与建议的可信应用展示入口。

# src/app 目录说明

## 仓库结构

- `README.md`：目录职责和使用说明。
- `agents/`：各类 Agent 的应用层创建入口。
- `story-workflow.ts`：装配故事和场景导演、Scene Runtime Manager 及故事执行，提供故事操作入口。
- `story-run-workflow.ts`：正式故事运行的应用装配入口。
- `story-run-example.ts`：使用固定交付和模型替身的曲水城运行与恢复样例。
- `story-run-real.ts`：读取已确认的初始化样例交付，使用本机真实模型推进故事。
- `story-workflow-debug.ts`：使用本机真实模型与模拟演绎运行整轮故事的调试入口。
- `tests/`：所属模块的自动化测试，`complete-story-real.manual.ts` 是手动运行的真实模型子故事验收。
- `world-initialization-entry.ts`：世界初始化可信应用及业务服务装配入口。
- `world-initialization-files-debug.ts`：世界初始化受控文件工具的真实模型交互调试入口。
- `world-initialization-full-example.ts`：世界初始化全流程真实模型样例，用户输入由文件顶部字符串模拟。
- `world-initialization-progress.ts`：世界初始化样例的主 Agent 实时进度提示。
- `world-initialization-resume.ts`：世界初始化样例既有任务、会话与成果的续跑前核查。
- `world-initialization-workflow.ts`：世界初始化任务、讨论、审阅与发布的可信交互 API。
- `world-review.ts`：世界资料审阅正文、差异与建议的可信应用展示入口。

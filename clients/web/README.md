# 小说 Web 工作台

本目录用于开发小说工作台的浏览器界面，呈现小说简介、章节目录、正文和评估报告，并提供创建小说、确认主角及风格、推进章节批次的操作。

小说操作复用现有的工作台服务。接入时由 Node.js 应用绑定工作区并向浏览器提供操作接口，目录访问、模型调用与凭据留在应用层。当前已初始化目录，前端框架和运行入口待界面开发时确定。 [现有工作台服务](../../src/app/novel-workbench.ts) · [小说写作架构](../../src/novel-writing/ARCHITECTURE.md)

平台、世界和小说工作空间的页面规划见 [Web 页面信息架构](../../docs/modules/clients/web/PAGE-ARCHITECTURE.md)。

浏览器代码布局、Node.js 接入和任务恢复见 [Web 客户端代码架构](../../docs/modules/clients/web/ARCHITECTURE.md)。

各页面接入顺序和验收条件见 [Web 页面开发计划](../../docs/modules/clients/web/DEVELOPMENT-PLAN.md)。

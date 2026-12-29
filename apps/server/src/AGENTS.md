# HTTP 服务源码说明

## 仓库结构

- `index.ts` 承载本机 HTTP 启动、版本选择、数据根联检和请求分发。
- `web-assets.ts` 预载选定版本的资源白名单与合法深链。
- `writer.ts` 为本机 Web 服务独占受管目录和可写小说绑定。
- `world-api.ts` 处理世界、手动建书、作品资料和外观推荐请求，校验路由、请求与同源写操作。
- `tasks.ts` 按启动版本把任务标识转换为跳转链接并按世界名和链接排序。
- `config.ts` 读取本机世界和已有小说的绑定。
- `world-action.ts` 校验世界初始化请求。
- `story-action.ts` 校验规划、推进和审阅请求。
- `novel-action.ts` 校验小说创建和章节操作，汇总手写与 AI 可用性。

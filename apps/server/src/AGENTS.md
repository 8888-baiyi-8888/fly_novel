# HTTP 服务源码说明

## 仓库结构

- `index.ts` 承载本机 HTTP 启动和静态资源白名单。
- `world-api.ts` 校验路由、请求与同源写操作。
- `tasks.ts` 把任务标识转换为跳转链接并按世界名和链接排序。
- `config.ts` 读取本机世界和已有小说的绑定。
- `world-action.ts` 校验世界初始化请求。
- `story-action.ts` 校验规划、推进和审阅请求。
- `novel-action.ts` 校验小说创建和章节操作。

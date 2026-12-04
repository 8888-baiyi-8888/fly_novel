# Web 应用目录说明

## 仓库结构

- `index.ts` 承载本机 HTTP 启动和静态资源白名单。
- `world-api.ts` 校验路由、请求与同源写操作。
- `tasks.ts` 汇总可访问工作区的全局任务状态与跳转目标。
- `config.ts` 读取本机世界和已有小说的绑定。
- `storage-settings.ts` 管理单一数据根目录、迁移和便携格式。
- `world-storage.ts`、`world-initialization.ts` 管理 Web 创建的世界和初始化操作。
- `world-list.ts`、`world-deliveries.ts`、`world-resources.ts` 读取获准的世界交付并生成目录。
- `story-runs/` 将世界交付、持久故事运行和结算素材装配到 Web。
- `novels/` 管理 Web 小说目录、已有小说绑定、章节批次与手动送评，复用小说工作台操作。

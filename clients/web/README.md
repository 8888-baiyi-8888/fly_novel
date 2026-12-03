# Fly Novel Web 工作台

平台首页以宇宙星图显示 Node.js 绑定的世界。每个世界对应一颗可选择的星星。搜索名称或标识会高亮匹配项，回车可打开首个匹配项的详情。近期查看的世界保存在当前浏览器中。世界创建、演绎、小说管理等入口在对应页面接入前显示状态提示。

在星图选择世界后，点击「进入世界」打开总览。总览提供资料分类和当前交付版本，从人物或地点等分类可以进入目录、打开正文并复制链接。资料来自当前绑定交付的只读快照。交付历史在后续页面接入。

## 本地启动

在仓库根目录构建 Node.js 应用和浏览器资源。

```sh
pnpm run build
pnpm run build:web
pnpm run web
```

打开服务打印的地址，默认是 `http://127.0.0.1:4310/`。可用 `--port` 指定其他端口。未传入配置时，首页显示空列表。

## 绑定已有世界

在 `.fly-novel/web.local.json` 写入世界列表，例如本机已有青河谷交付时可以使用下列配置。

```json
{
  "worlds": [
    {
      "deliveryPath": "../tmp/world-initialization-example-1fyf8t/delivery/deliveries/46fa8526-f8a5-4cbe-834d-73a386d109a2.json",
      "name": "青河谷",
      "description": "以青河为生、资源有限的河谷城邦世界。"
    }
  ]
}
```

```sh
pnpm run web --config .fly-novel/web.local.json
```

每个世界绑定一份已交付的 JSON。相对路径以配置文件所在目录为基准。名称和简介由本地配置提供，省略名称时使用交付中的世界标识。服务启动时读取配置，每次加载列表时只读校验交付。交付失效时，首页提示对应来源和原因，终端保留具体路径和诊断。

## 设计文档

平台、世界和小说工作空间的页面规划见 [Web 页面信息架构](../../docs/modules/clients/web/PAGE-ARCHITECTURE.md)。

浏览器代码布局、Node.js 接入和任务恢复见 [Web 客户端代码架构](../../docs/modules/clients/web/ARCHITECTURE.md)。

各页面接入顺序和验收条件见 [Web 页面开发计划](../../docs/modules/clients/web/DEVELOPMENT-PLAN.md)。

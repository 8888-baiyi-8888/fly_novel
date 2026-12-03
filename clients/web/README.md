# Fly Novel Web 工作台

平台首页以宇宙星图显示 Web 创建的世界和本地配置绑定的交付。每个世界对应一颗可选择的星星。搜索名称或标识会高亮匹配项，回车可打开首个匹配项的详情。近期查看的世界保存在当前浏览器中。演绎和小说管理入口随对应页面接入。

在星图选择世界后，点击「进入世界」打开总览。总览提供资料分类、当前交付和交付记录。目录显示当前交付中的资料，交付记录按各版本保存和显示原始内容。

## 本地启动

在仓库根目录构建 Node.js 应用和浏览器资源。

```sh
pnpm run build
pnpm run build:web
pnpm run web
```

打开服务打印的地址，默认是 `http://127.0.0.1:4310/`。可用 `--port` 指定其他端口。没有外部交付和受管世界时，首页显示空列表。

## 创建与交付

在星图点击「创建世界」，填写名称和构想。创建成功会返回星图并选中新世界，从详情选择「继续初始化」。生成和讨论使用本机 DeepSeek 配置，会把构想或局部修改请求及相关上下文发送给模型。模型配置见 [配置说明](../../src/config/README.md)。

生成后核对第一版资料。局部讨论的目标为世界总览，通过候选、影响范围审阅和手动确认发布。资料发生变更后需重新确认。交付审阅要求逐项知悉未覆盖范围、明确暂留的候选，再手动确认交付。影响检查的范围和限制显示在审阅页。

新世界默认保存在 `data/web-worlds/`。可通过 `--world-root` 指定仓库内或其他获准的真实目录，每个受管目录只由一个 Web 进程写入。生成与讨论的时限可分别通过 `--generation-timeout-ms` 和 `--discussion-timeout-ms` 设置。任务可取消，刷新后重读进度或已保存的业务记录。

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

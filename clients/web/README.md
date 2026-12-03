# Fly Novel Web 工作台

平台首页以宇宙星图显示 Web 创建的世界和本地配置绑定的交付。每个世界对应一颗可选择的星星。搜索名称或标识会高亮匹配项，回车可打开首个匹配项的详情。近期查看的世界保存在当前浏览器中。世界详情可进入故事演绎列表。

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

## 故事演绎

从交付详情点击「从此交付新建演绎」，或从演绎列表选择一个交付版本。填写任务、补充事实和发展方向后，规划使用本机 DeepSeek 配置。每次演绎保存一份经过校验的交付副本，角色资料也从该版本读取。

详情可查看故事树、场景、角色行动、未决事项和正式回报。默认一批最多完成两个子故事。父故事安排等待人工审阅，确认后用「从保存点继续」推进。暂停或刷新保留原演绎与已保存进度。正式结算的直接演绎子故事可供小说工作区绑定。

演绎默认保存在 `data/web-story-runs/`。可通过 `--story-root` 指定独立运行根，通过 `--story-timeout-ms` 调整单次操作时限。

## 小说管理与阅读

从世界的「小说管理」新建小说，也可从演绎详情的「正式回报」点「使用这些素材创建小说」。确认交付和对应的已结算演绎后，现有小说工作台使用本机 DeepSeek 配置生成书名和简介。默认在 `data/web-novels/` 下为每本书建立独立目录，可用 `--novel-root` 指定运行根，用 `--novel-timeout-ms` 指定创建时限。

已有小说可在同一份本机 Web 配置中，通过顶层 `novels` 数组登记。每项提供稳定的 UUID `id`、所属 `worldId`、`novelDirectory`、`worldDeliveryPath` 和 `storyRunDirectory`。三处路径均以配置文件所在目录为基准。可一并保留对应的 `worlds` 绑定，以便从星图导航。已有绑定用于浏览简介、章节和评估。

例如把《河不等人》登记到青河谷，在 `novels` 数组加入以下条目。

```json
{
  "id": "35031eec-31d3-40fd-800f-d56cc754180b",
  "worldId": "0912e69d-b9b4-4309-a777-37a1bbbf5e55",
  "novelDirectory": "../tmp/novel-real-4OF351",
  "worldDeliveryPath": "../tmp/world-initialization-example-1fyf8t/delivery/deliveries/46fa8526-f8a5-4cbe-834d-73a386d109a2.json",
  "storyRunDirectory": "../tmp/story-workflow-real/46fa8526-f8a5-4cbe-834d-73a386d109a2"
}
```

目录按保存的阅读顺序显示章号。评估有可用行号时，可跳到同一章正文，报告对应旧稿时会标明版本状态。

## 章节创作

从小说总览进入「章节创作」，选择章数，默认 1 章。风格候选保存后开始计时，主角可多选，风格单选，两项可分别确认。到期后点击继续，服务器只为未确认项取排在第一位的候选。

「创作批次」显示已保存的候选、确认结果和章节链接。每章单独送评并保存。停止或失败后可以阅读已保存章节，再从原批次继续。模型调用沿用本机 DeepSeek 配置，单次 Web 小说操作时限由 `--novel-timeout-ms` 控制。

Web 创建的小说可直接创作。已有本地小说默认只读；如需从 Web 继续写作，在对应 `novels` 配置条目设为 `"writable": true` 并重启，再打开该小说。请保证同一个可写目录只由一个应用进程推进章节。

## 设计文档

平台、世界和小说工作空间的页面规划见 [Web 页面信息架构](../../docs/modules/clients/web/PAGE-ARCHITECTURE.md)。

浏览器代码布局、Node.js 接入和任务恢复见 [Web 客户端代码架构](../../docs/modules/clients/web/ARCHITECTURE.md)。

各页面接入顺序和验收条件见 [Web 页面开发计划](../../docs/modules/clients/web/DEVELOPMENT-PLAN.md)。

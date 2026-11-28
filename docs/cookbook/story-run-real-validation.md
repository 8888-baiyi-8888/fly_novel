# 曲水城真实模型测试指南

这个测试沿用已确认的世界初始化交付和现有故事记录，用 DeepSeek 演绎后续场景。所有命令在仓库根目录的 PowerShell 中执行。模型请求使用本机配置，会发送入选的世界资料、相关场景和获准的角色档案片段。配置见[模型配置说明](../../src/config/README.md)。

## 一条命令测试连续演化两轮

复制下面整段。两个目录对应曲水城现有的初始化交付和故事记录。测试其他运行时，替换这两个变量即可。

```powershell
$initialization = 'tmp/world-initialization-example-1fyf8t'
$story = 'tmp/story-run-real-NEmM8q'
pnpm run story-run-real -- $initialization $story evolve 2 --approve
```

`2` 是这次要完成的轮数，可以改成任意正整数。如果目录里有进行中的一轮，先完成这一轮，再完成余下轮数。如果当前轮已结束，从它之后开始计数。`--approve` 表示你接受本次指定轮数内的推荐安排，程序会自动处理这些审阅。成功时会依次打印 `本次已完成 1/2 轮`、`本次已完成 2/2 轮`，最后返回 `status: completed`。

每个子故事需要几场由子导演判断。互动可结束时，子导演核对当前场景目标，决定收尾、续场或等待核查。达到运行上限时会停下来保留现场。

## 查看结果

每个子故事有一份 Markdown。首场结算后立即生成文档，后续场景结算后按场景顺序接在同一份文档里。查看正在更新的文档：

```powershell
Get-ChildItem -LiteralPath (Join-Path $story 'stories/substories') -Filter 'substory-*.md'
```

准备交给别人续写时，复用上面的两个变量运行 `export`。导出可直接交接的 Markdown 目录，`README.md` 给出阅读顺序，每篇包含已收尾场景的处境、对白和确认过的行动结果。旧记录中仍有未决行动的场景保留在运行记录中，交付稿跳过整场。

```powershell
node dist/app/story-run-real.js $initialization $story export
```

命令打印导出篇数、场景数和索引路径。可复制整个 `writing-*` 目录供后续写作，目录里的文档可独立阅读和编辑。导出可从旧记录补齐子故事文档，无需模型请求。只查最新轮次时使用：

```powershell
node dist/app/story-run-real.js $initialization $story inspect
```

| 检查项 | 预期结果 |
| --- | --- |
| 世界来源 | 命令输出保留原初始化交付 ID。新规划的 `input.world.materials` 包含原交付资料和上一轮已采用的场景经历。 |
| 轮次 | 每轮有独立的规划 ID。新轮的运行记录引用前一轮，旧规划和回报可重读。 |
| 场景与回报 | `stories/` 保存场景结果、已采用事件与子故事回报。手动测试检查最新一轮的已结算场景和上级回执，并打印该子故事的阅读稿路径。 |
| 完成状态 | `inspect` 重读最新结果，演化轮数保持不变。已完成子故事再次导出时复用保存的证据。 |

## 只测试一个子故事

如果想先查看导演安排，只启动下一轮。看完输出后，再显式确认并完成它。

```powershell
node dist/app/story-run-real.js $initialization $story next '顾潮整理水位和旧滩界的观察'
pnpm run test:story-run-real -- $initialization $story --approve
```

第一条预期返回 `awaiting-review`。第二条完成角色演绎、核对场景及回报，并打印 `$story/stories/substories/substory-<故事ID>.md` 的路径。如果已有一轮在等待审阅或继续，直接执行第二条。

## 中断后怎么继续

保留原目录，先用 `inspect` 看最新状态。需要继续批量测试时，根据最后打印的完成数填写剩余轮数。比如原定两轮已完成一轮，使用 `evolve 1 --approve`。程序从当前记录位置恢复。

| 状态 | 检查与动作 |
| --- | --- |
| `awaiting-review` | 审阅安排仍在。如果接受它，运行手动子故事测试或指定剩余轮数的批量命令。 |
| `review-ready`、`paused` | 继续同一个目录。已有审阅决定会被复用。 |
| `needs-review` | 查看 `scenes[].participation` 和上一次停止原因。角色结果为 `responded` 时可以尝试继续，程序先复核保存的回应。只有领取、响应未知时保留现场，避免重复调用同一角色。旧版试跑尚未结束的轮次可用原记录核查，新版演绎需另开运行。 |
| `completed` | 当前轮已结束。可导出结果，或开启下一轮。 |

如果错误提示子导演返回了额外的 `mapNeed` 字段，更新后的入口会根据本次实际装配的地图能力生成决定。没有地图补充入口时，程序要求导演基于现有资料给出处境；格式错误时会提示修正一次。已保存的父导演决定、任务和审阅可在原记录目录重用。

如果行动判断报 `observable` 字段不被识别，检查角色响应是否已保存。待定行动只保留判断依据，额外的 `observable` 不会成为场景事实。更新后从原目录继续，程序会复用已保存的角色响应。

模型输出可带一层包住整份 JSON 的代码围栏。正式入口对初步规划、父子导演的结构化输出、首回合选角和行动判断在保存前校验，收到格式不符的响应时尝试修正一次。真实单人样例的首个角色回应也可在同一业务领取内修正一次。修正失败会说明出错环节，已保存的回应和业务记录供重开核查。网络错误和超时沿用原有失败处理。

入口和数据约定见[真实模型故事运行说明](../../src/app/README.md#接续真实模型的初始化样例)。

# Fly Novel Web 页面信息架构

平台、世界和小说三个层级的页面规划，涵盖各页面的功能模块、导航关系和交互形式。

## 一、整体页面架构

我建议采用三个层级：

1. 平台级：管理世界。
2. 世界级：管理世界资料、故事演绎和小说。
3. 小说级：管理具体小说的创作。

**平台首页**

世界列表 · 最近访问 · 全局任务

**世界工作空间**

世界总览

世界信息与活动

世界初始化

构建与修改

世界资料

人物、组织、地点

世界交付

交付快照管理

故事演绎

演绎项目管理

小说管理

小说项目管理

进入小说 / 返回世界

**小说工作空间**

小说总览

创作准备

小说目录

正文编辑

评估报告

创作记录

素材绑定

## 二、平台级页面

### 1. 世界列表首页

[Reband: Modern Dark Project Management Dashboard by NICKELFOX on Dribbble](https://images.openai.com/static-rsc-4/ja4tp371Q3O4RaEgq5r1zGVNHsYypcEmWhvbG1KBZFxS8_w2wFb2WF9PlK02f8msHbUOTHmBc7zsDCPZOfd91iinC4Z7_BO3H2hMXP5lzznoKkVIGirgAjR9frcOkK5Dn3Tnl6mBQwLrXmfG9TGHnTPTkeyybb4JoSfHixsi23Q?purpose=inline)

[dribbble.com](https://dribbble.com/shots/27788004-Reband-Modern-Dark-Project-Management-Dashboard?utm_source=chatgpt.com)

这是打开 Fly Novel 后的默认页面。

| 页面区域 | 功能模块            |
| ---- | --------------- |
| 顶部导航 | Logo、搜索、任务中心、设置 |
| 操作区域 | 创建世界、导入或使用已有资料  |
| 世界列表 | 世界卡片、搜索、排序、筛选   |
| 最近访问 | 最近打开的世界及小说      |
| 全局任务 | 正在运行、等待确认、失败的任务 |

世界卡片展示：

- 世界名称和封面。
- 世界简介。
- 当前交付版本。
- 小说数量。
- 最近更新时间。

**跳转：**

- 点击世界卡片 → 世界总览。
- 点击创建世界 → 世界初始化。
- 点击最近访问的小说 → 对应小说工作空间。

## 三、世界工作空间

进入某个世界后，使用独立的世界导航。

### 2. 世界总览

[InkSeer - All in one Worldbuilding and Creative Writing tool](https://images.openai.com/static-rsc-4/B9H5tGRvMIFX-XivM9LFntc9s7hcB39rGoWtMB8u5xnT1yNfvPxvo9st-beHWQeTTL-WdrB2cly97SxAvBtwy_SoO8wMXghN3XYNsnNeohZIW5uaJr9vLIO0gLmFBvzF_lQFhg6_yLxtf49rasDCfx4llbk9NuU5YguU-Q6gQ98?purpose=inline)

[inkseer.com](https://www.inkseer.com/?utm_source=chatgpt.com)

这是世界工作空间的首页。

| 页面模块  | 展示内容            |
| ----- | --------------- |
| 世界信息  | 名称、简介、封面、创建时间   |
| 初始化状态 | 当前初始化阶段、资料完成情况  |
| 世界资源  | 人物、组织、地点等数量     |
| 世界交付  | 当前交付版本、历史版本入口   |
| 故事演绎  | 最近演绎记录及状态       |
| 小说作品  | 当前世界下的小说卡片      |
| 最近活动  | 最近修改、交付、演绎、创作记录 |

快捷操作：

- 创建或继续世界初始化。
- 新建故事演绎。
- 创建小说。
- 查看世界资料。

### 3. 世界初始化

[NeuroBook · 写长篇，也该有个 IDE 了](https://images.openai.com/static-rsc-4/03GN359y7ae28soA0kFsBoNvy7Lrj908-p9D4FA943hXSsH3OrSWK2u_Uu0IOw_x2TbsPb9QSAR6pQIVSr5g2ARfWuovECK90hOBgJYD1RdxJN9KY_yJwKuuj3vFgGr5JSk3r9PYw050YUThohUqsZusYzEVIdTaVazzCmQcMOY?purpose=inline)

[blog.notnotype.com](https://blog.notnotype.com/neuro-book/official/?utm_source=chatgpt.com)

建议采用三栏工作台。

| 区域 | 模块                 |
| -- | ------------------ |
| 左侧 | 世界资料目录、分类、生成状态     |
| 中间 | 资料正文、编辑、版本对比       |
| 右侧 | Agent 对话、修改候选、影响分析 |

内部可以根据业务状态切换不同视图：

- 第一版生成与预览。
- 第一版确认。
- 局部资料讨论。
- 修改候选审阅。
- 修改影响检查。
- 世界交付审阅。

其中世界交付审阅建议作为独立子页面，而不是普通弹窗。

交付审阅页面包含：

1. 交付资料范围。
2. 已发布内容。
3. 暂留候选。
4. 未覆盖项目。
5. JSON 预览。
6. 确认交付。

### 4. 世界资料

[Myth Meister - D&D Campaign Manager for Dungeon Masters](https://images.openai.com/static-rsc-4/mboRHetaC5m2I46Yw5XRoZUbwvH0LBA-siJbqEbigU3WtMEUYeVhpuw4210O68YcAbm-Oovyiw7y4-s7hKaHel0RW2qYanM8-a866bL7GaprRac1oNgj97BMD4YJBcgA9V1Oc8_-qQyZK2zA2VoZCaAiZ6neO1yEz9OfyPS994o?purpose=inline)

[mythmeister.com](https://www.mythmeister.com/?utm_source=chatgpt.com)

建议采用左侧分类、中间列表、右侧详情的布局。

| 区域 | 模块                                 |
| -- | ---------------------------------- |
| 左侧 | 世界基础信息、历史、人物、组织、地图、地点、关系、世界法则、专有模块 |
| 中间 | 资料列表、搜索、筛选                         |
| 右侧 | 资料详情、关联信息、编辑入口                     |

点击资料可以查看详情，具体编辑可以通过右侧抽屉或独立编辑页面完成。

### 5. 世界交付

[Kigen Technologies | AI Venture Studio](https://images.openai.com/static-rsc-4/lJuyGFD448peF84byEFCt8_4GYQr8-WcdYAqr1OJkHGBUdNrceCmrrMGEOcFlPSzh4ne2BraD_S5r5sI9JXuWZc0H17hco-Nc81R6QdGHkgB0BTILKVRvr0m45BUNOk4MIO57Xp9EuMWpcBgjWBF-Sznu9tuYx3eOYP0lsdPZ90?purpose=inline)

[kigentechnologies.com](https://kigentechnologies.com/?utm_source=chatgpt.com)

页面模块：

- 交付版本列表。
- 交付时间。
- 交付范围。
- 关联故事演绎。
- 关联小说。
- JSON 预览。
- 版本差异对比。

点击交付版本 → 交付详情。

交付详情包含资料树、JSON 内容和版本信息，所有历史快照只读。

### 6. 故事演绎列表

[Camunda Platform Home Dashboard by WKCodeWorks on Dribbble](https://images.openai.com/static-rsc-4/-ePqzJEbqg2ecNUXHvHhicWO3SlcPHAm3kbuWThka4dZ9g0EB1K9U0kYqGy2HOz0PwBoHVt8SXjeM2HDCqjgHrmdFufMJ4NACN9Bwted8VH28-a7bLc4gDFG56n-DOUq_hKcBqe0GRkmainGL6-vPitO-vXc48w4u71glKLGI_E?purpose=inline)

[dribbble.com](https://dribbble.com/shots/26535114-Camunda-Platform-Home-Dashboard?utm_source=chatgpt.com)

这是世界级的故事演绎管理页面。

页面模块：

| 模块   | 内容             |
| ---- | -------------- |
| 顶部操作 | 新建演绎           |
| 筛选区域 | 演绎状态、创建时间、交付版本 |
| 演绎列表 | 名称、任务描述、状态     |
| 执行信息 | 事件数量、正式回报数量    |
| 关联信息 | 使用的交付版本、关联小说   |

点击新建演绎 → 新建演绎页面或创建向导。

创建时选择：

- 世界交付快照。
- 演绎任务。
- 已知事实。
- 发展方向。

### 7. 故事演绎详情

[Hierarchical Multi-Agent Workflow: Visual Tree-Based Agent Orchestration in Codex App - Deprecations - OpenAI Developer Community](https://images.openai.com/static-rsc-4/aF6WIvWj31P2RqNZl5Gs6LfXrKJkCildyZCxyuUv-q5xB13KuxtYzC8mbHrxS72IPtYR9p6MyxY69r6xOEisOUQJ8Qwk_l6Vky9V8i4vyR1yImyxMHUUhnk-IH_oo1PMD5Mk4U1DYL1bx627ch46LwF5vQ0NXL5s_0LCLt_1SvI?purpose=inline)

[community.openai.com](https://community.openai.com/t/hierarchical-multi-agent-workflow-visual-tree-based-agent-orchestration-in-codex-app/1401395?utm_source=chatgpt.com)

这是一个独立工作台。

顶部：

- 演绎名称。
- 当前状态。
- 世界交付版本。
- 推进一批、暂停、继续、恢复。

主体采用四个 Tab：

| Tab  | 内部模块                |
| ---- | ------------------- |
| 演绎总览 | 基本信息、运行状态、进度、统计     |
| 故事规划 | 导演规划、父子故事树、事件详情     |
| 演绎过程 | 场景执行、角色行动、场景结算、执行记录 |
| 正式回报 | 故事回报、未决事项、结算素材      |

用户需要审阅时，在当前详情页显示审阅面板，处理后继续运行。

### 8. 小说管理

[Bookwiz Review: Your AI Co-Author for Writing a Novel?](https://images.openai.com/static-rsc-4/fhuBIJLdzHyYyrd4LrDob9yHqQ5pL_c6R2jOtp5FAeMNtyjeCEKcFjbSXCyuPsiRKuLG2PvdXJVtEf1rEhrHxKppPZxEcuVC3FBhgfgfs6pIaXAgII-Lb5OJmDb1bSUSAWQh6kRVTb4w4IiIbfpoVVB_N56JmfchVH9tG0lxCDM?purpose=inline)

[skywork.ai](https://skywork.ai/skypage/en/Bookwiz-Review-Your-AI-Co-Author-for-Writing-a-Novel/1976474516311437312?utm_source=chatgpt.com)

页面模块：

- 小说列表。
- 小说搜索与筛选。
- 创建小说。
- 小说卡片。
- 创作进度。
- 素材绑定概况。

点击小说 → 小说总览。

创建小说建议使用独立创建向导，包含素材绑定、书名生成、简介生成和创建结果。

## 四、小说工作空间

进入小说后，切换到独立的小说导航。

### 9. 小说总览

[Storybound – The Writer's Creative Studio](https://images.openai.com/static-rsc-4/8PFv_F5bo4YizRMm5GfxRMVDPaVcToR2oOlT-S20-3aTITTvM7loP-mN1XQvQ92SMRjTmOrWTWbYOJid8v4mw6lNpKxKmg12gakxDYIBLni_-xRC1qEIIrMgj0UpXMMVTMF43-N9-5UeDY6rja6MOsKbBBuFg1xbRj29MQjJvcM?purpose=inline)

[storyboundnovelplanner.com](https://storyboundnovelplanner.com/?utm_source=chatgpt.com)

页面模块：

| 模块   | 内容             |
| ---- | -------------- |
| 小说信息 | 书名、简介、封面       |
| 素材来源 | 世界交付、故事演绎      |
| 创作进度 | 已完成章节、待创作章节    |
| 最近批次 | 最近创作任务及状态      |
| 最近章节 | 最近生成的正文        |
| 快捷操作 | 创建批次、继续创作、打开正文 |

### 10. 创作准备

[Revolutionizing Creative Storytelling: Lore Machine’s AI-Powered Visual Tool | by BluShark Media | Medium](https://images.openai.com/static-rsc-4/fu1NLsLweO6W7OH_JZnon3K3q6Rx6cLYSmZ6HEXUVgFjKiJ5fLdv_haA2A22HmwYmxe8Mycm7iwREzcryTxf80qpaWJizc8xbBLluI2MnV-NIqyqdB166idUp7f_Rfu_qEUPuCh4JpiDl9AEU_fYOQr5iyWiuvFFA-5j_H6uw84?purpose=inline)

[blusharkmedia.medium.com](https://blusharkmedia.medium.com/revolutionizing-creative-storytelling-lore-machines-ai-powered-visual-tool-37a774df1019?utm_source=chatgpt.com)

建议采用分区布局。

| 页面模块 | 功能            |
| ---- | ------------- |
| 素材选择 | 故事树、正式回报、结算素材 |
| 创作参数 | 章节数量，默认 1     |
| 主角选择 | 人物多选          |
| 风格选择 | AI 生成候选、单选    |
| 确认状态 | 确认期限、倒计时、确认结果 |
| 开始创作 | 创建写作批次        |

候选准备完成后才开始倒计时。

### 11. 小说目录

[Alternatives to Chapterly: What Writing Tool is Best For You?](https://images.openai.com/static-rsc-4/8Qj1T8sXM1Lb6Qq61RL-DayXe2LYKS5QLYDaP6cwirRqXkg09jpi79QyBdEG9EkDxANYNnP2X_q0o-cBIUouCqGX9zWPIhaT-NtsELcrKUqDu7Dv7jYu6sAnCm4MO3tcRvU1ZdKjtTeZfdgwn7ufCmwLRcu9JPzBYh-QASIbjRk?purpose=inline)

[dabblewriter.com](https://www.dabblewriter.com/articles/chapterly-alternatives?utm_source=chatgpt.com)

页面模块：

- 分卷列表。
- 章节目录。
- 章节标题。
- 章节状态。
- 章节字数。
- 创建或管理章节。

点击章节 → 正文编辑，并定位到该章节。

### 12. 正文编辑

[Distraction-Free Novel Editor with Chapters | NovelOS Studio](https://images.openai.com/static-rsc-4/h3KZpuZVGtSDtAPoOwrYokxsiC26Nti4blaheNpPgbutHyKCqa8Xnr1ryz2QDC5AnvznoB9zoo0YYqu9kpD9jpnzyaMNp1gGZ9MiK2dhextthLSj5ZDSLK7fI-uUWBqswGggWLzTnGQT8CefHAEdFkZMbEvrsrzUan2zpBBbrPo?purpose=inline)

[novelos.studio](https://novelos.studio/features/manuscript/?utm_source=chatgpt.com)

建议采用三栏布局：

| 区域 | 模块                |
| -- | ----------------- |
| 左侧 | 分卷、章节导航           |
| 中间 | 正文编辑器、保存状态、章节信息   |
| 右侧 | 评估报告、故事素材、AI 修改讨论 |

正文编辑器支持：

- 阅读和编辑。
- 保存正文。
- 查看评估状态。
- 重新评估。
- 定位评估问题。

### 13. 评估报告

[原稿との不整合やチェック漏れを見逃さない！ 校正・校閲に特化した新機能を３連続リリース！ | 株式会社Brushupのプレスリリース](https://images.openai.com/static-rsc-4/Kfr69nIDslvQcxF2mtTnV8nf7oa8zvZyGOx-Wqjz_o0Tzgl6wheZC1FKCsYXmJMkItYoYmckwqMfgh9FE8Y9Qw9wYT5EMS54sCLbanUkyTsaou1Icnvfv9RnQdzp7Vh-mlsKdeYFRhWMRwK9BggLfvqKa88NCEEFpq9CgFRDQgA?purpose=inline)

[prtimes.jp](https://prtimes.jp/main/html/rd/p/000000029.000028456.html?utm_source=chatgpt.com)

页面模块：

- 章节选择。
- 历史评估记录。
- 当前评估结论。
- 问题列表。
- 严重程度。
- 正文行号定位。
- 评估版本与正文版本对应关系。

点击问题 → 跳转正文编辑，并定位对应行。

### 14. 创作记录

页面模块：

- 创作批次列表。
- 批次状态。
- 创建时间。
- 主角与风格选择结果。
- 各章节写作状态。
- 各章节评估结果。
- 失败原因。
- 继续推进或恢复入口。

点击批次 → 批次详情，查看候选顺序、确认期限、最终选择和章节执行情况。

### 15. 素材绑定

页面模块：

- 小说可写目录。
- 世界交付 JSON，只读。
- 故事演绎运行目录，只读。
- 当前绑定状态。
- 资源查看与重新绑定。

## 五、全局页面与公共交互

除了上述页面，还需要一个全局任务中心。

**任务中心**

有待处理任务

**世界初始化**

执行中

苍穹世界 · 资料生成

**小说创作**

等待确认

河不等人 · 主角与风格

**故事演绎**

已暂停

苍穹世界 · 边境冲突

任务中心从顶部导航进入，可以使用右侧抽屉，也可以点击「查看全部」进入独立任务页面。

## 六、页面跳转关系总图

这是可以直接交给 Codex 的页面路由关系图。

```mermaid
flowchart TD
    Home[平台首页 · 世界列表] --> World[世界总览]
    Home --> Init[世界初始化]
    Home --> Tasks[全局任务中心]
    Home --> Novel[小说总览]
    World --> Init
    World --> Library[世界资料]
    World --> Deliveries[世界交付]
    World --> Runs[故事演绎列表]
    World --> Novels[小说管理]
    Init --> Changes[修改候选审阅]
    Init --> Release[交付审阅]
    Release --> Deliveries
    Library --> Detail[资料详情]
    Deliveries --> Snapshot[交付详情]
    Snapshot --> Comparison[JSON 预览与版本对比]
    Runs --> NewRun[新建演绎]
    Runs --> Run[演绎详情]
    NewRun --> Run
    Run --> Overview[演绎总览]
    Run --> Plan[故事规划]
    Run --> Runtime[演绎过程]
    Run --> Results[正式回报]
    Results --> NewNovel[创建小说]
    Novels --> NewNovel
    Novels --> Novel
    NewNovel --> Novel
    Novel --> Prepare[创作准备]
    Novel --> Catalog[小说目录]
    Novel --> History[创作记录]
    Novel --> Binding[素材绑定]
    Catalog --> Manuscript[正文编辑]
    Manuscript --> Evaluation[评估报告]
    Evaluation --> Manuscript
    History --> Batch[创作批次详情]
    Novel --> World
```

## 七、页面跳转规则

我建议统一以下规则：

| 用户操作    | 跳转方式        |
| ------- | ----------- |
| 打开世界    | 进入世界总览      |
| 打开世界初始化 | 独立页面        |
| 查看修改候选  | 当前工作台切换审阅视图 |
| 完成交付    | 独立交付审阅页面    |
| 查看世界资料  | 资料列表与详情布局   |
| 打开故事演绎  | 演绎详情独立页面    |
| 查看演绎过程  | 详情页 Tab 切换  |
| 新建小说    | 创建向导        |
| 打开小说    | 切换小说工作空间    |
| 查看章节    | 正文编辑页面      |
| 查看评估问题  | 正文编辑器定位     |
| 查看任务    | 任务抽屉或独立任务页面 |
| 返回世界    | 恢复原世界工作空间   |

**最终建议的页面数量：**

- 平台级：1 个核心页面。
- 世界级：6 个核心页面，加上交付审阅、演绎详情等子页面。
- 小说级：7 个核心页面。
- 全局：1 个任务中心。

这些是页面及功能入口数量，不意味着每个功能都必须对应独立路由。

这套结构可以直接作为 Codex 设计 `clients/web/` 的前端页面架构依据。

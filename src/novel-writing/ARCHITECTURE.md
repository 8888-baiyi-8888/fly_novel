# 小说写作模块架构

## 1. 功能实现逻辑

### 小说工作区

每个工作区对应一本小说。应用绑定小说目录，并从各自的原位置接入世界初始化交付和故事演绎记录。打开时校验三处来源。小说状态由 `novel.json` 决定，文件缺失时为 `uncreated`，有效时为 `existing`。版本 1 元数据包含 `formatVersion: 1`、`title` 和 `cover`，空封面使用 `null`。格式无效或版本未知时报告元数据路径。

世界素材来自交付正文快照。故事素材来自故事工作流核对过的直接演绎回报及其引用的结算场景。读取时重新核对来源。多个工作区可以共享同一交付文件和运行目录，小说目录与只读来源须隔离。

`createNovelFile` 在小说目录内的现有父目录独占发布文件，已有文件保留。小说文件操作使用相对路径，并拒绝通过链接访问目录外的资料。可信应用负责管理绑定的宿主目录及其结构。Agent 通过应用绑定的读取工具自行读取本小说资料和获准素材。

### 写作流程

创建小说和创作章节的工具由应用绑定到当前工作区，工具参数只接收章数等操作输入。

1. **创建小说。** 写作 Agent 使用题目和简介工具生成初始信息。创建流程写入 `novel.json`（题目与封面引用）、`synopsis.md`（简介）、`contents.json`（空目录列表），并创建空的 `chapters/` 正文目录。封面引用先置为空，图片生成后续再开发。
2. **创作章节。** 用户指定本次创作章数（正整数，默认 1），从素材中的角色选择一位或多位主角，并确认 AI 根据素材生成的一种写作风格。确认超时后，未确认的项目采用各自的第一项。写作 Agent 围绕选定的主角按确认的风格逐章写作，每章写完后通过 `evaluate_chapter` 委派评估子 Agent，达到指定章数后结束。每章独立保存为 `chapters/<章节ID>.md`，评估报告按章保存。`contents.json` 按阅读顺序记录章节 ID、标题和正文的相对路径。

**操作入口。** 人类在小说工作台打开工作区，使用「创建小说」或「创作章节」操作，并查看同一工作区的目录、正文和评估报告。Agent 通过 `create_novel` 和 `create_chapters` 调用这两条流程。界面和工具共用业务逻辑与文件存储。

### 创建小说

应用通过 `createNovel(workspace)` 先生成书名，再用该书名生成简介。两项成功后才写文件。工作区在生成前和保存前检查四个初始化路径，在进程内对同一目录只运行一个创建任务。保存从独占发布 `synopsis.md` 开始，随后写入 `contents.json` 并建立空的 `chapters/`，最后发布 `novel.json`。目录文件初始格式为 `{"formatVersion":1,"chapters":[]}`。后续目录读取须明确处理格式版本。

已有初始化路径会导致创建失败并列出冲突。保存失败保留已发布项目，并报告失败路径。未写入 `novel.json` 的工作区重开时仍显示 `uncreated`，再次创建会报告已存在的初始化路径，供调用方核查。

### 小说题目

`title/` 管理单次书名生成任务。应用为该任务装配题目提示词，并为写作 Agent 绑定素材读取工具和 `submit_title`。提交移除书名首尾空白，空书名可更正，每次任务只接受首个合法提交。正常结束时仍无有效提交则报错，提示空书名或缺少提交。调用方取得生成的书名，文件保存由创建小说流程负责。

### 小说简介

`synopsis/` 根据调用方提供的书名和当前工作区的获准素材生成简介。应用为该任务装配独立的简介提示词以及素材读取工具和 `submit_synopsis`。提交沿用题目任务的非空校验与首个有效提交规则，保留简介内部的段落。生成失败时标明简介生成阶段。生成接口返回正文，已保存的 `synopsis.md` 可独立读取并保留文件格式。

### 章节草稿与存储

单章任务接收结算故事 ID 和相关的已登记前文章节 ID。故事素材使用故事工作流已经核对过的结算记录，前文按小说目录顺序提供。写作 Agent 可通过当前任务的读取工具访问选定素材、小说元数据、简介和已交付的世界资料，通过 `submit_chapter` 提交标题和 Markdown 正文。程序接受首个已完成对应版本评估的有效草稿，文件发布由可信调用方独立发起。

版本 1 的 `contents.json` 以 `chapters` 数组保留阅读顺序。条目包含 UUID `id`、`title`、正文 `path` 和可空的 `reportPath`。正文为 `chapters/<ID>.md`，随附报告为 `chapters/<ID>.evaluation.md`。读取拒绝未知目录版本、重复 ID 和与 ID 不匹配的文件路径。

保存先独占发布 `chapters/.pending.json`，其中记录本次章节及文件路径，再写正文和可选报告，最后在同目录以原子重命名替换 `contents.json` 并清理待提交记录。后续写入遇到待提交记录会报错。重开后用 `inspect()` 核对已登记条目、待提交记录以及缺失或无效的文件路径。待提交记录可能来自正在运行的保存，也可能来自中断。目录已经更新而清理失败时，核查会同时看到已登记章节和待提交记录。

### 章节评估

写作 Agent 通过 `evaluate_chapter` 送交标题和正文。应用通过 Harness 的进程内 Spawn 创建专用评估子 Agent，以独立会话接收这份稿件、选定结算故事和前文。评估输出为问题及正文行号。正文从第 1 行计数，空行计入行号，程序拒绝越界行号。

程序以去除首尾空白后的标题和正文计算 SHA-256 稿件版本，每份报告按该版本登记。改动标题或正文后须评估新版本才能提交。保存结构化报告时重新核对待保存稿件的版本，Markdown 报告保留稿件版本和问题行号。

## 2. 代码布局

```text
src/
├─ novel-writing/
│  ├─ index.ts                    # 导出工作区及后续流程的入口和公共类型
│  ├─ types.ts                    # 工作区绑定、小说状态和公共接口
│  ├─ workspace.ts                # 绑定三个位置，约束读写并检查小说状态
│  ├─ text-submission.ts          # 书名和简介共用的单次提交校验
│  ├─ create-novel.ts             # 创建小说资料和章节存储目录
│  ├─ create-chapters.ts          # 确认主角和风格，按章数编排创作、评估和保存
│  ├─ title/                      # 小说题目生成
│  ├─ synopsis/                   # 小说简介生成与读取
│  ├─ cover/                      # 小说封面生成，后续实现时建立
│  ├─ chapter/
│  │  ├─ index.ts                 # 章节模块公开入口
│  │  ├─ types.ts                 # 素材、草稿、目录条目和存储契约
│  │  ├─ chapter-draft.ts         # 校验和接收单章草稿
│  │  ├─ chapter-evaluation.ts    # 计算稿件版本并校验、格式化评估问题
│  │  ├─ chapter-material.ts      # 整理已结算的演绎素材和相关前文
│  │  └─ chapter-store.ts         # 保存正文和评估报告，更新 contents.json
│  └─ tests/                      # 小说工作区及后续流程测试
├─ agents/
│  ├─ writer/                     # 写作 Agent 的 Preset 和职责提示词
│  └─ chapter-evaluator/          # 章节评估 Agent 的 Preset 和职责提示词
├─ tools/
│  ├─ novel-writing/
│  │  ├─ create-novel.ts          # 操作 Agent 发起创建小说
│  │  ├─ create-chapters.ts       # 操作 Agent 发起指定章数的创作
│  │  ├─ index.ts                 # 导出已实现的小说工具
│  │  ├─ read-workspace.ts        # 读取当前小说工作区的获准资料
│  │  ├─ submit-title.ts          # 写作 Agent 提交书名
│  │  ├─ submit-synopsis.ts       # 写作 Agent 提交简介
│  │  └─ submit-chapter.ts        # 写作 Agent 提交章节草稿
│  └─ subagent-chapter-evaluator/
│     └─ evaluate-chapter.ts      # 写作 Agent 委派评估子 Agent
└─ app/
   ├─ novel-writing.ts            # 打开工作区，创建小说，生成和读取初始资料
   └─ agents/
      ├─ writer.ts                # 创建写作 Agent，按流程注册提交和评估工具
      └─ chapter-evaluator.ts     # 创建受委派的章节评估 Agent
```

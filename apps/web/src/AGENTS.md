# 新版浏览器源码

## 仓库结构

- `app/` 装配 React 入口、页面入口、深链解析与目标校验。
- `capabilities/editor/` 通过 `index.ts` 暴露 CodeMirror 稿件状态、视图挂载、模式与命令，`text.ts` 和 `tests/` 维护并验证原文换行与撤销保真。
- `capabilities/universe/` 由 `index.tsx` 公开星空、缩略图、星球预览与交互星图，接收展示数据和事件回调，独立管理渲染资源。
- `shell/` 组装空间导航、侧栏、工作台标签和窗口级恢复记录。
- `api/` 校验数据根、世界请求响应与目标归属。`settings.ts` 校验模型配置与目录检查结果。`tasks.ts` 筛查任务链接并读取停止批次。`chapters.ts` 校验轻量目录、真实章序、建章回执与草稿归属。`spaces.ts` 校验演绎和作品摘要，区分空集合、单项不可读和来源异常，校验作品详情及资料版本，并在手动建书和保存资料时核对回执与当前数据根。
- `modules/platform/` 管理世界列表、搜索、选择、创建表单、外观调整与贴图处理。`Settings.tsx` 处理设置表单与离开保护。`Tasks.tsx` 管理跨空间任务中心、历史选择和原路返回。`Spaces.tsx` 承接演绎摘要和对象定位。
- `modules/novel/` 通过 `NovelSpace.tsx` 组装当前世界的全部作品和作品页面，`ChapterDirectory.tsx` 展示连续滚动目录，`Writing.tsx` 组装轻量目录、只读回退与按需加载的 `WritingEditor.tsx`，`draftSession.ts` 管理各标签的文档和暂存调度，`localDrafts.ts` 隔离 IndexedDB 副本，`Recovery.tsx` 处理稿件取回及意外离开保护，`chapters.ts` 提供标题校验、检索、排序及章号定位，`ChapterDialog.tsx` 处理手动建章和重试，`NovelOverview.tsx` 展示作品资料、创作概况和素材状态，`NovelDialog.tsx` 管理建书、编辑资料、离开保护和重试，`labels.ts` 统一生成书架与导航的同名作品标签，`Cover.tsx` 根据作品身份绘制默认封面和空态插图。
- `modules/world/` 在总览展示世界、交付资料、演绎与作品，允许补录空构想。

浏览器代码不得引入 Node 内置模块。使用 `@/` 指向本工程源码根，跨工作区类型仅通过公开契约引用。

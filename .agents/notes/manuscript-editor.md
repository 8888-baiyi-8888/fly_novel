# 章节文档和浏览器副本

CodeMirror 6 用统一换行表示文档。按行保存原始分隔符，通过 StateField 与 invertedEffects 跟随编辑和历史，避免局部改动波及未编辑段落。只在取回和暂存时重建原文，React 不持有每次按键的全文快照。

[即时渲染插件](https://github.com/blueberrycongee/codemirror-live-markdown)的 0.5.1-alpha.1 是 MIT 许可，仓库已归档。只启用已验证的标记显示与文本样式装饰，锁定版本，用 packageExtensions 补齐声明文件引用的 highlight.js。图片、链接跳转、HTML 渲染和代码高亮器均未接入。保留同一文档上的原文模式。备选 [rich-markdoc](https://github.com/segphault/codemirror-rich-markdoc) 0.0.2 发布更早，未引入。

浏览器窗口锁只用于区分会话。副本按工作区、世界、作品、章节、窗口和副本 ID 分开保存，跨窗口继续编辑生成新副本。存储异常、修订不符和多份副本均不得覆盖其它稿件。见[设计与时序](../../docs/plans/web-workbench-technical-design.md)和[增量验证](../../apps/web/README.md#自动验证)。

在隔离数据上验证混合换行、Chrome 组合事件、双窗口、迟到回执、事务中止、空间不足、切根和导出。Chrome 自动化不覆盖真实系统输入法候选窗。

# Fly Novel 新版 Web 入口

首页读取受管世界及外部交付。按 `/` 搜索名称或标识，选择世界可查看详情，进入 `/workbench?world=…` 查看世界总览。创建世界仅需填写名称。现有创作功能见[旧版说明](../web-legacy/README.md)。

创建页可重随机、手动调整和撤销。贴图支持不超过 8 MiB 的 PNG、JPEG 或 WebP，建议使用 2:1 全景图。浏览器仅提交缩放后的 384 × 192 RGB 像素。点击 AI 推荐时，`POST /api/planet-recommendations` 将名称与构想交给已配置的模型，贴图留在本地。推荐不可用时可直接按当前预览创建，也可复制需求并粘贴外部助手返回的参数。

新世界按保存的种子和外观参数显示，未配置外观的世界按世界标识生成地表。拖动旋转，右键拖动平移，滚轮或双指缩放。点选星球查看详情，搜索后回车可聚焦，继续靠近即可进入世界。底部提供复位、暂停及操作说明。星图使用 Three.js 和 React Three Fiber，三维不可用时自动改用列表。列表与星图共用真实世界数据，不填充示例世界。

`POST /api/worlds` 接受 `name`、可选 `idea`、可选外观 `appearance` 和可选的 UUID v4 `id`。客户端在重试同一提交时复用标识。空构想可通过 `POST /api/worlds/{id}/idea` 提交非空 `idea` 补录。记录兼容与初始化校验见[工作台服务](../../packages/workbench/README.md#世界)。

新版任务与手工深链共用 `/workbench?world=…&scope=…&page=…&id=…&item=…`。省略页面默认世界总览，具体资料、演绎与作品用 `id`，批次和章节评估另带 `item`。无 `scope` 的直达链接按当前目录解析。新版从 `GET /api/workspace` 获取目录与绑定摘要，业务请求通过 `X-Fly-Workspace` 联检。切根后旧摘要请求返回 409，返回星图重新选择。摘要仅用于隔离，不能替代服务端的对象归属和读写校验。

总览的星球与星图共用外观。已交付资料按最新可读快照统计，演绎与小说取自当前世界的实际记录。某一来源读取失败时可单独识别并重试。受管世界仅在构想为空时允许补录。

演绎与小说空间入口按当前世界读取服务端摘要，分别使用 `page=stories` 和 `page=novels`。中央区域按服务返回顺序展示前 3 项，顶栏可选择其他可读对象。演绎卡片显示交付标识前缀、创建日期、状态和已完成项数，作品行显示可核实的标题与章数。单本不可读时保留提示，整个来源读取失败时可重试。对象直达使用 `page=story&id=…` 或 `page=novel&id=…`。目标失效可返回所属空间，只有在成功读取摘要后才按当前世界的对象集合清理失效标签。入口只提供定位，不包含建书建章、演绎执行或完整结果。其余工作台页面仅承接导航。

星图和各空间顶栏的任务中心以 `#tasks` 打开，可直达 `/#tasks`。面板打开时每 5 秒读取 `GET /api/tasks`，按运行中、待处理、失败显示，部分来源异常时保留可读条目。停止批次走 `#stopped`，按世界和作品从批次历史中读取。任务链接仅用于定位，打开后重新核对归属。可返回任务中心再关闭，回到来源页面。任务中心不启动、重试或恢复业务任务。

星图及各空间顶栏可打开系统设置，也可直达 `/#settings`。模型凭据按本机注册的供应商读取，编辑时 API Key 留空保留原凭据，删除须确认。输入的密钥不写入浏览器存储。数据存储先检查绝对路径，再明确确认打开已有目录或迁移到空目录。迁移保留原件。指定独立数据路径启动时禁用切换。切换前请保存各窗口的编辑，成功后返回星图。关闭设置不切换目录时留在原页面。

React Router 管理深链和前进后退，TanStack Query 按数据根、世界和目标隔离读取，Zustand 管理空间标签。顶部切换世界或空间时恢复各自的上次位置，直接打开链接按指定目标定位。支持 Web Locks 的浏览器以独占锁区分复制窗口，窗口标识、标签、滚动、焦点和未提交的补录文字保存在当前标签页的 `sessionStorage` 中，不作为服务端授权或正式保存。缺少锁时采用新的临时身份，禁用会话存储时无法保证恢复。关闭浏览器标签页后的恢复取决于浏览器是否保留该会话。

在根目录运行 `pnpm run build:web` 独立构建新版，`pnpm run build:web-legacy` 构建旧版。新版使用 React、TypeScript、Vite 和 CSS Modules。浏览器类型检查只读取 Contracts 的公开类型，组件不导入旧版源码。Web 本地 TypeScript 6 满足 ESLint 解析器的版本范围，根工程沿用 TypeScript 7 的依赖检查。

根目录先运行 `pnpm run build` 构建服务端。构建所选前端后运行 `pnpm run web --web new` 或 `pnpm run web --web legacy`（默认旧版）。仅加载所选版本，新版按 Vite 清单预载入口、分块、样式和图像。缺少产物时启动失败。设置与数据路径参数见[旧版说明](../web-legacy/README.md)。

本机 Web 服务通过命名管道或 Unix 套接字独占受管子目录及显式可写小说目录，切换时先预留目标。切换版本前先关闭原进程。此保护不协调其他主机、CLI 或外部文件写入，测试必须指定隔离的三个数据目录。

## 自动验证

在根目录运行 `pnpm test`，需要兼容已锁定依赖的 Node.js（本次使用 24.20）和可用的浏览器。Windows 优先使用默认安装位置的 Chrome，其他情况使用 Playwright 管理的 Chromium，缺少时运行 `pnpm --filter @fly-novel/web exec playwright install chromium`。

- Node 执行工程与服务测试。新版模块的 `tests/**/*.test.ts(x)` 由 Vitest 执行。浏览器入口测试使用 `apps/web/tests/**/*.spec.mjs`，由 Playwright 在独立浏览器上下文中通过正式服务验证，三个受管目录均指向临时工作区。
- 根脚本核对各组文件清单。聚焦验证先运行 `pnpm run build:tests`，浏览器用例还需要构建服务和两个 Web 入口，再运行 `node scripts/tests.mjs run App.test.tsx routes.test.ts spaces.test.ts art.test.ts entry.spec.mjs`。正式构建禁止夹带测试模块。页面经用户逐页验收后才建立视觉基准。

## 首屏视觉复验

验收版本 `6f8f536` 的空状态、五世界星图及列表基准在 `tests/entry.spec.mjs-snapshots/`。创建页另以 `c06cc12` 的随机与手调外观为基准，固定种子 423510。世界总览按 `a2749ce` 固定有构想和空白世界两种状态。双空间按 `784af10` 固定演绎与小说入口的摘要夹具。任务中心按 `8159807` 固定待处理和失败任务的面板。使用 Windows 中文字体环境、Chrome 159、SwiftShader、1440 × 900、像素比 1、固定时间及固定 ID，开启减少动态。完成正式构建后在仓库根运行 `pnpm --filter @fly-novel/web exec playwright test entry.spec.mjs -g 首屏视觉基准`。其他系统跳过这组图像比较。默认不写基准，复核差异并经用户验收后才能显式追加 `--update-snapshots=all`。

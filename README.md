# fly_novel

`fly_novel` 是以持续演化的虚拟世界为基础的小说创作项目。项目使用 TypeScript、Node.js 和插件化 Agent Harness；世界初始化与故事创作流程的开发方向见[长期开发计划](docs/development-plan.md)。

## 环境与检查

使用 Node.js 24 和 pnpm 12.4.1 或兼容版本。在仓库根目录执行：

```bash
pnpm install
pnpm run build
pnpm run typecheck
pnpm test
```

构建和测试编译分别清理 `dist/` 和 `.test-dist/` 后生成产物。真实模型调用需要配置供应商与凭据，见[配置模块说明](src/config/README.md)。

## 文档入口

- [Agent Harness 和使用方式](src/agents/README.md)
- [应用入口与 Agent 调试](src/app/README.md)
- [世界初始化工作流方案](docs/workflows/word-initialization/world-initialization.md)
- [项目目录架构](docs/architecture.md)
- [故事执行与恢复](src/app/README.md#故事执行与恢复)
- [打开小说工作区](src/app/README.md#小说工作区)
- [小说终端工作台](src/app/README.md#小说终端工作台)
- [Web 工作台启动与世界绑定](clients/web/README.md)

真实模型完整流程样例可通过 `pnpm run world-initialization-full-example` 启动；输入字符串与确认动作可在[样例源码](src/app/world-initialization-full-example.ts)中修改。样例使用隔离目录并模拟用户确认，具体范围及限制见[应用说明](src/app/README.md)。

# 命令入口

## 仓库结构

- `novel-workbench-cli.ts` 负责参数、终端输出和中断传递。命令和操作 Agent 共用已绑定的小说操作。
- `credentials-cli.ts` 处理凭据交互。
- `init-encryption-key.ts` 显式初始化本机密钥。
- `debug/` 保留 Harness、初始化主 Agent 和文件边界调试。

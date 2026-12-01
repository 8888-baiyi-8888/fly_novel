# 共享运行基础

## 仓库结构

- `run-records.ts`：按运行身份与步骤保存和重读版本化记录。
- `run-file.ts`：有界文件读取与同目录原子发布。
- `run-owner.ts`：记录本地执行者并核查进程是否退出。
- `tool-call-history.ts`：从会话检查点核对尚无确定结果的原工具调用。

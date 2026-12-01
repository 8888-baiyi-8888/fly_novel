# Scene Runtime Manager

## 仓库结构

- `scene-runtime-manager.ts`：管理最小子故事的多场演绎、执行权、恢复、结算和续场。
- `scene-tool-recovery.ts`：从原会话和业务回执核查中断调用。
- `scene-recovery-errors.ts`：运行阻塞与资源清理失败的错误契约。

单场上下文和领取由 Scene Runtime 提供。场景业务变更和结算由 Scene Execution 核对并发布。

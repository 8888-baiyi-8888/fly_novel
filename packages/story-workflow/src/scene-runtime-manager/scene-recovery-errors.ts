export class SceneRecoveryBlocked extends Error {
  constructor(readonly reference: string, message: string) { super(message) }
}

/** 应用无法确认导演及其会话已经释放。 */
export class SceneRuntimeCleanupError extends AggregateError {}

/** 管理一个最小子故事的连续场景。读入口从不改变业务文件或 Session。 */

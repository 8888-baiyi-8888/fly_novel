import type { OpenDirectors } from '../story/workflow.js'

/** 装配一次子导演调用并在返回、失败或取消后释放实例。 */
export function childDirector(openDirectors: OpenDirectors, signal?: AbortSignal) {
  return async (prompt: string) => {
    signal?.throwIfAborted()
    const framework = await openDirectors()
    try {
      const director = await framework.create('child-director')
      const cancel = () => director.cancel()
      signal?.addEventListener('abort', cancel, { once: true })
      try {
        signal?.throwIfAborted()
        const output = await director.run({ prompt })
        signal?.throwIfAborted()
        return output.content
      } finally { signal?.removeEventListener('abort', cancel) }
    } finally { await framework.dispose() }
  }
}

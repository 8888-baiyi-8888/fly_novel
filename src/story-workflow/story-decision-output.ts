import { z } from 'zod'
import { runDigest, storyRunDigestSchema, type openStoryRunRecords } from './legacy/run/run-records.js'

/** 按稳定步骤身份与输入摘要重用已验证的模型结果。 */
export function bindStoryDecisionOutput(records: Awaited<ReturnType<typeof openStoryRunRecords>>, runId: string, planId: string, signal?: AbortSignal) {
  return async <T>(key: string, input: unknown, schema: z.ZodType<T>, generate: () => Promise<T>) => {
    const format = z.object({ input: storyRunDigestSchema, value: schema }).strict()
    const digest = runDigest({ planId, input })
    const output = await records.read(runId, key, format)
    if (output) {
      if (output.input !== digest) throw new Error('保存的导演依据已变化')
      return output.value
    }
    const value = await generate()
    signal?.throwIfAborted()
    return (await records.save(runId, key, format, format.parse({ input: digest, value }))).value
  }
}

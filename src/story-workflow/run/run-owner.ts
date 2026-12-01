import { hostname } from 'node:os'
import { z } from 'zod'

export const runOwnerSchema = z.object({ host: z.string().min(1), pid: z.number().int().positive() }).strict()

export function currentRunOwner() { return { host: hostname(), pid: process.pid } }

/** 同一主机进程命名空间内，只有 ESRCH 能证明原执行进程已退出。 */
export function readRunOwner(owner: z.infer<typeof runOwnerSchema>): 'running' | 'exited' | 'unknown' {
  if (owner.host !== hostname()) return 'unknown'
  try { process.kill(owner.pid, 0); return 'running' } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ESRCH') return 'exited'
    return 'unknown'
  }
}

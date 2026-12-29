import { readModelCredentials } from '@fly-novel/config'
import type { WebNovels } from '@fly-novel/workbench'
import { chapterBody } from '@fly-novel/novel-writing'
import { z } from 'zod'

export const createNovelSchema = z.object({ storyRunId: z.uuid(), deliveryId: z.uuid(), confirm: z.literal(true) }).strict()

const draftVersion = z.string().regex(/^[a-f0-9]{64}$/)
export const chapterActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('save'), version: draftVersion, body: chapterBody.refine(body => !!body.trim()) }).strict(),
  z.object({ action: z.literal('evaluate'), version: draftVersion }).strict(),
  z.object({ action: z.literal('cancel-evaluation') }).strict(),
])

/** 只提供配置就绪提示，执行 AI 操作时仍要重新验证实际输入和凭据。 */
export async function novelAvailability(detail: Awaited<ReturnType<WebNovels['detail']>>) {
  const manual = detail.writable && detail.novel.status === 'existing'
  const blockers: string[] = []
  if (!detail.writable) blockers.push('readonly')
  if (detail.novel.status !== 'existing') blockers.push('uncreated')
  if (detail.sources.status !== 'linked') blockers.push(detail.sources.status)
  if (!blockers.length) {
    try {
      const [model] = await readModelCredentials(['deepseek'])
      if (model.status !== 'configured') blockers.push('model')
    } catch (error) {
      console.error('无法核对创作模型配置', error instanceof Error ? error.name : typeof error)
      blockers.push('model')
    }
  }
  return { manual, ai: blockers.length === 0, blockers }
}

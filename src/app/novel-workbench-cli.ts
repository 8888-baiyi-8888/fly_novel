import { parseArgs } from 'node:util'
import type { ChapterBatchResult } from '../novel-writing/index.js'
import { runNovelOperator } from './agents/novel-operator.js'
import { openNovelWorkbench } from './novel-workbench.js'

const usage = [
  '用法：pnpm run novel-workbench -- <小说目录> <世界交付 JSON> <故事运行目录> <命令>',
  '  status                         查看小说与简介',
  '  create                         创建小说',
  '  prepare [章数]                  准备主角和风格候选',
  '  confirm <批次ID> [--protagonist <角色ID>]... [--style <风格>]',
  '  advance <批次ID>                推进创作',
  '  batch <批次ID>                  查看确认和进度',
  '  list                           查看章节目录',
  '  read <章节ID>                   查看正文和评估报告',
  '  agent "<操作要求>"              由 Agent 操作当前小说',
].join('\n')

function oneArgument(args: string[], label: string): string {
  if (args.length !== 1 || !args[0]?.trim()) throw new Error(`请指定${label}`)
  return args[0]
}

/** 通过命令行执行一次可信操作，所有命令使用同一工作区服务。 */
export async function runNovelWorkbench(
  input: readonly string[],
  io: { readonly out: (text: string) => void; readonly progress: (text: string) => void },
  signal?: AbortSignal,
): Promise<number> {
  const args = input[0] === '--' ? input.slice(1) : [...input]
  if (args.length === 0 || (args.length === 1 && args[0] === '--help')) {
    io.out(usage)
    return 0
  }
  const [novelDirectory, worldDeliveryPath, storyRunDirectory, command, ...parameters] = args
  if (!novelDirectory || !worldDeliveryPath || !storyRunDirectory || !command) throw new Error(usage)
  signal?.throwIfAborted()
  const operations = await openNovelWorkbench({ novelDirectory, worldDeliveryPath, storyRunDirectory })
  signal?.throwIfAborted()
  const json = (value: unknown) => io.out(JSON.stringify(value, null, 2))
  const showBatch = (batch: ChapterBatchResult) => {
    json({ ...batch, deadlineLocal: new Date(batch.deadline).toLocaleString() })
    return batch.status === 'failed' ? 1 : 0
  }
  if (['status', 'create', 'list'].includes(command) && parameters.length) throw new Error(`${command} 无需参数`)
  switch (command) {
    case 'status':
      json(await operations.readNovel())
      return 0
    case 'create':
      io.progress('正在创建小说…')
      json(await operations.createNovel(signal))
      return 0
    case 'prepare': {
      const amount = parameters.length ? oneArgument(parameters, '章数') : undefined
      if (amount !== undefined && !/^[1-9]\d*$/.test(amount)) throw new Error('章数须为正整数')
      io.progress('正在生成章节批次候选…')
      return showBatch(await operations.createChapters({ chapterCount: amount === undefined ? undefined : Number(amount) }, signal))
    }
    case 'confirm': {
      const [batchId, ...flags] = parameters
      if (!batchId) throw new Error('请指定批次 ID')
      const { values } = parseArgs({
        args: flags, options: { protagonist: { type: 'string', multiple: true }, style: { type: 'string', multiple: true } },
      })
      if (values.style && values.style.length > 1) throw new Error('只能确认一个写作风格')
      return showBatch(await operations.confirmChapterBatch(batchId, { protagonistIds: values.protagonist, style: values.style?.[0] }))
    }
    case 'advance': {
      const batchId = oneArgument(parameters, '批次 ID')
      io.progress(`正在推进批次 ${batchId}…`)
      return showBatch(await operations.createChapters({ batchId }, signal))
    }
    case 'batch':
      return showBatch(await operations.inspectChapterBatch(oneArgument(parameters, '批次 ID')))
    case 'list': {
      const novel = await operations.readNovel()
      if (novel.status === 'uncreated') throw new Error('当前工作区尚未创建小说')
      json(novel.chapters)
      return 0
    }
    case 'read': {
      const chapter = await operations.readChapter(oneArgument(parameters, '章节 ID'))
      io.out([chapter.entry.title, chapter.body.trimEnd(), chapter.report?.trimEnd() ?? '本章暂无评估报告。'].join('\n\n'))
      return 0
    }
    case 'agent': {
      const prompt = oneArgument(parameters, '操作要求')
      io.progress('正在运行小说操作 Agent…')
      io.out(await runNovelOperator(operations, prompt, signal))
      return 0
    }
    default:
      throw new Error(usage)
  }
}

async function main() {
  const controller = new AbortController()
  const cancel = () => controller.abort(new Error('操作已取消'))
  process.on('SIGINT', cancel)
  try {
    process.exitCode = await runNovelWorkbench(process.argv.slice(2), { out: console.log, progress: console.error }, controller.signal)
  } catch (error) {
    console.error(controller.signal.aborted ? '操作已取消，可重新查看当前已保存的进度。' : error instanceof Error ? error.message : String(error))
    process.exitCode = controller.signal.aborted ? 130 : 1
  } finally {
    process.removeListener('SIGINT', cancel)
  }
}

if (require.main === module) void main()

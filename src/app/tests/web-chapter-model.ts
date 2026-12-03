import assert from 'node:assert/strict'
import type { GenerateOptions, StreamChunk, ToolCallId } from '@fly-novel/llm'
import { WebNovelModel } from './web-novel-model.js'

export class WebChapterModel extends WebNovelModel {
  attempts = 0
  failOn?: number
  blockOn?: number
  private draft = { title: '', body: '' }

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const names = options.tools?.map(tool => tool.name) ?? []
    if (!names.length) {
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '{"issues":[]}' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }
    if (!names.includes('submit_chapter_styles') && !names.includes('evaluate_chapter')) {
      yield* super.stream(options)
      return
    }
    const results = options.messages.flatMap(message => message.content.filter(block => block.type === 'tool-result'))
    assert.ok(results.every(result => !result.isError), JSON.stringify(results))
    function* call(name: string, input: unknown): Generator<StreamChunk> {
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: name as ToolCallId, name, arguments: JSON.stringify(input) } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    }
    if (names.includes('submit_chapter_styles') && !results.length) {
      yield* call('submit_chapter_styles', { styles: ['克制白描', '悬疑推进'] })
      return
    }
    if (names.includes('evaluate_chapter') && !results.length) {
      this.attempts++
      if (this.attempts === this.failOn) throw new Error('固定替身使第二章失败')
      if (this.attempts === this.blockOn) {
        const signal = options.signal
        assert.ok(signal)
        await new Promise<never>((_, reject) => {
          if (signal.aborted) reject(signal.reason)
          else signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        })
      }
      this.draft = { title: `北门札记 ${this.attempts}`, body: '灯下有人翻开了登记簿。\n\n守卫记下商队的名字。' }
      yield* call('evaluate_chapter', this.draft)
      return
    }
    if (names.includes('submit_chapter') && results.length === 1) {
      yield* call('submit_chapter', this.draft)
      return
    }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: '已提交。' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

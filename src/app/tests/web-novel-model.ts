import assert from 'node:assert/strict'
import type { GenerateOptions, StreamChunk, ToolCallId } from '@fly-novel/llm'
import { WebStoryModel } from './web-story-model.js'

export class WebNovelModel extends WebStoryModel {
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const tool = options.tools?.find(item => item.name === 'submit_title' || item.name === 'submit_synopsis')
    if (!tool) {
      yield* super.stream(options)
      return
    }
    const results = options.messages.flatMap(message => message.content.filter(block => block.type === 'tool-result'))
    if (!results.length) {
      const input = tool.name === 'submit_title' ? { title: '北门新卷' } : { synopsis: '守卫与商队在北门相遇，一份旧册改变了他们的约定。' }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: tool.name as ToolCallId, name: tool.name, arguments: JSON.stringify(input) } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    assert.ok(results.every(result => !result.isError))
    yield { type: 'block-end', index: 0, block: { type: 'text', text: '素材与稿件已核对。' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

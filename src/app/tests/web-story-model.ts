import assert from 'node:assert/strict'
import { LlmAdapter, type GenerateOptions, type StreamChunk, type ToolCallId } from '@fly-novel/llm'

const report = { summary: '守卫核验了登记', changes: [], unresolved: ['等待补录'], evidence: '守卫当面回报' }

export class WebStoryModel extends LlmAdapter {
  private scenePlans = 0
  constructor(private readonly characterId: string) { super() }

  override async *stream({ tools, messages }: GenerateOptions): AsyncIterable<StreamChunk> {
    const results = messages.flatMap(message => message.content.filter(block => block.type === 'tool-result'))
    assert.ok(results.every(result => !result.isError), JSON.stringify(results))
    const user = messages.filter(message => message.role === 'user')
      .flatMap(message => message.content.flatMap(block => block.type === 'text' ? [block.text] : [])).join('\n')
    const has = (name: string) => tools?.some(tool => tool.name === name)
    function* call(name: string, args: unknown): Generator<StreamChunk> {
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: name as ToolCallId, name, arguments: JSON.stringify(args) } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    }
    if (!results.length && has('submit_story_plan')) {
      yield* call('submit_story_plan', { proposal: { kind: 'planned', events: ['北门交接'] } }); return
    }
    if (!results.length && has('submit_story_decision')) {
      yield* call('submit_story_decision', { proposal: { kind: 'direct', preparation: '核对通行簿' } }); return
    }
    if (!results.length && has('submit_story_assessment')) {
      yield* call('submit_story_assessment', { proposal: { status: 'achieved', reason: '交接完成', report } }); return
    }
    if (has('run_story_scenes')) {
      if (!results.length) { yield* call('run_story_scenes', {}); return }
      if (results.length === 1) { yield* call('submit_story_report', { proposal: report }); return }
    }
    if (!results.length && has('plan_scene_continuation')) {
      yield* call('plan_scene_continuation', this.scenePlans++ === 0
        ? { remaining: ['核对通行簿'], situation: '商队来到北门', preparation: '向守卫核对登记' } : { remaining: [] })
      return
    }
    if (!results.length && has('call_scene_character')) {
      yield* call('call_scene_character', { characterId: this.characterId, task: '请核对商队登记' }); return
    }
    const answer = user.startsWith('你是父导演。') ? '{"decision":"continue","reason":"按安排推进"}' :
      user.startsWith('你是父导演，制定') ? '{"background":"商队来到北门","goal":"核对登记","constraints":[]}' :
      user.startsWith('你是直接上级导演') ? '已收到北门回报' : '商队登记已核对'
    yield { type: 'block-end', index: 0, block: { type: 'text', text: answer } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

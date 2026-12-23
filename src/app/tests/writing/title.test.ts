import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LlmAdapter, type GenerateOptions, type StreamChunk, type ToolCallId } from '@fly-novel/llm'
import configured = require('@fly-novel/agents/model')
import { generateNovelTitle } from '../../novel-writing.js'
import type { NovelWorkspaceReader } from '@fly-novel/novel-writing'

const workspace: NovelWorkspaceReader = {
  async readNovelFile() { throw new Error('测试工作区尚无小说文件') },
  async readWorld() {
    return { id: 'delivery', worldId: 'world', artifacts: [
      { target: { kind: 'situation-start' }, content: '北城入夜后关闭城门。', digest: 'test' },
    ] }
  },
  async readSettledStories() { return [] },
}

test('题目任务通过工具读取素材，接受更正后的书名并拒绝重复提交', async t => {
  const calls = [
    { name: 'read_novel_workspace', args: { source: 'world', item: '0' } },
    { name: 'submit_title', args: { title: '  \u3000' } },
    { name: 'submit_title', args: { title: '  北城夜渡  ' } },
    { name: 'submit_title', args: { title: '另一本小说' } },
  ]
  const adapter = new class extends LlmAdapter {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      assert.deepEqual(options.tools?.map(tool => tool.name), ['read_novel_workspace', 'submit_title'])
      assert.doesNotMatch(JSON.stringify(options.messages), /你是小说章节正文写手/)
      const results = options.messages.flatMap(message => message.content.filter(block => block.type === 'tool-result'))
      const call = calls[results.length]
      if (call) {
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: `title-${results.length}` as ToolCallId,
          name: call.name, arguments: JSON.stringify(call.args) } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      assert.deepEqual(results.map(result => result.isError), [false, true, false, true])
      assert.match(JSON.stringify(results[0]), /北城入夜后关闭城门/)
      assert.match(JSON.stringify(results[1]), /书名不能为空/)
      assert.match(JSON.stringify(results[2]), /北城夜渡/)
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '已提交' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }()
  t.mock.method(configured, 'loadConfiguredAdapter', async () => ({ provider: 'deepseek', model: 'fixed', adapter }))
  assert.equal(await generateNovelTitle(workspace), '北城夜渡')
})

for (const { submitEmpty, message } of [
  { submitEmpty: true, message: /提交的书名为空/ },
  { submitEmpty: false, message: /未通过 submit_title 提交书名/ },
]) {
  test(submitEmpty ? '只提交空书名时返回明确错误' : '聊天正文中的书名不计入业务提交', async t => {
    const adapter = new class extends LlmAdapter {
      override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
        const result = options.messages.flatMap(message => message.content.filter(block => block.type === 'tool-result'))[0]
        if (submitEmpty && !result) {
          yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'empty' as ToolCallId,
            name: 'submit_title', arguments: '{"title":""}' } }
          yield { type: 'finish', reason: { kind: 'tool-calls' } }
          return
        }
        if (submitEmpty) assert.equal(result?.isError, true)
        yield { type: 'block-end', index: 0, block: { type: 'text', text: '北城夜渡' } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }()
    t.mock.method(configured, 'loadConfiguredAdapter', async () => ({ provider: 'deepseek', model: 'fixed', adapter }))
    await assert.rejects(generateNovelTitle(workspace), message)
  })
}

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CollaborationStore } from '../../story-workflow/legacy/storage/store.js'
import { openStoryEvents, readStory, readStoryScene } from '../story-workflow.js'
import { runRealStory } from '../story-run-real.js'

const [initialization, directory, ...flags] = process.argv.slice(2).filter(value => value !== '--')

test('使用真实模型完成一个子故事并核对场景、事件和回报', { timeout: 600_000 }, async t => {
  assert.ok(initialization && directory && flags.length <= 1 && flags.every(flag => flag === '--approve'),
    '用法：pnpm run test:story-run-real -- <初始化样例目录> <故事记录目录> [--approve]')
  const args = [initialization, directory]
  const log = (line: string) => t.diagnostic(line)
  const opened = await runRealStory([...args, 'inspect'], log)
  const { roots, worldId } = opened
  const { planId } = opened.state
  assert.ok(planId, '运行目录缺少已生成的规划')
  const parent = await readStory(roots, planId)
  assert.equal(parent.children.length, 1, '本测试使用只有一个初步子故事的规划')
  const expected = parent.children[0]!

  if (expected.status !== 'completed') {
    if (opened.state.status === 'awaiting-review') {
      assert.ok(flags.includes('--approve'), '先检查待审阅安排；接受原安排时给命令加 --approve')
      await runRealStory([...args, 'approve'], log)
    } else {
      assert.ok(['review-ready', 'paused', 'needs-review'].includes(opened.state.status),
        `当前运行无法继续：${opened.state.status}`)
    }
    const advanced = await runRealStory([...args, 'advance'], log)
    t.diagnostic(`推进后状态：${advanced.state.status}`)
  }

  const saved = await readStory(roots, planId, expected.id)
  assert.equal(saved.decision?.kind, 'direct', '模型未将这个子故事安排为直接演绎，请检查拆分和审阅记录')
  const result = saved.result
  assert.ok(result && result.formatVersion >= 2 && 'sceneIds' in result && result.sceneIds.length > 0,
    '子故事尚未形成带已结算场景引用的回报')
  assert.ok(result.receipt.trim(), '缺少直接上级的接收回执')

  const events = openStoryEvents(roots, { worldId, runId: planId })
  for (const sceneId of result.sceneIds) {
    const scene = await readStoryScene(roots, planId, expected.id, sceneId)
    assert.equal(scene.status, 'completed', '场景尚未正常结算')
    assert.equal(scene.result.simulation.unresolved.length, 0, '场景记录仍有未决行动，无法交接')
    const event = await events.read({ runId: planId, storyId: expected.id, sceneId })
    assert.equal(event.status, 'completed')
  }
  const store = await CollaborationStore.open(roots.collaborationRoot, roots.planRoot, roots.protectedRoots)
  const document = await store.syncSubstoryDocument(planId, expected.id)
  assert.ok(document, '缺少子故事文档')
  assert.equal(document.scenes, result.sceneIds.length)
  t.diagnostic(`子故事：${document.path}`)
})

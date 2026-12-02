import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { TestContext } from 'node:test'

export async function fixture(t: TestContext) {
  const tmp = join(await realpath('.'), 'tmp')
  await mkdir(tmp, { recursive: true })
  const root = await mkdtemp(join(tmp, 'novel-workspace-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const first = join(root, 'first')
  const second = join(root, 'second')
  const storyRunDirectory = join(root, 'story')
  const worldDeliveryPath = join(root, 'world.json')
  await Promise.all([first, second, join(storyRunDirectory, 'plans'), join(storyRunDirectory, 'stories')].map(path => mkdir(path, { recursive: true })))
  const id = randomUUID()
  const reviewId = randomUUID()
  const taskId = randomUUID()
  const createdAt = new Date().toISOString()
  const content = '城墙向北延伸。'
  const digest = createHash('sha256').update(content).digest('hex')
  const worldId = 'test-world'
  await writeFile(worldDeliveryPath, JSON.stringify({
    formatVersion: 1, id, worldId, taskId, reviewId, reviewVersion: '1', createdAt, deferredCandidateIds: [], acknowledgedUncovered: [],
    review: { formatVersion: 1, id: reviewId, worldId, taskId, judgmentId: randomUUID(), createdAt,
      requestDigest: digest, discoveryDigest: digest, discovery: {}, judgmentVersion: '1',
      artifacts: [{ target: { kind: 'situation-start' }, version: '1', content, digest }], deferred: [], reportIds: [], uncovered: [], notes: [] },
  }))
  return { first, second, storyRunDirectory, worldDeliveryPath, content }
}

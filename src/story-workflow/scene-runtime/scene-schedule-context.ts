import { AsyncLocalStorage } from 'node:async_hooks'

/** 可信排期装配在场景执行期间提供授权和角色可见经历。 */
export interface SceneCharacterPermit {
  assertCharacter(characterId: string, sceneId: string, runId: string, storyId: string): void
  experiences(characterId: string): Promise<readonly { content: string }[]>
}

const sceneExecutionScope = new AsyncLocalStorage<SceneCharacterPermit>()

export function withSceneCharacterPermit<T>(permit: SceneCharacterPermit | undefined, run: () => T): T {
  return permit ? sceneExecutionScope.run(permit, run) : run()
}

export function currentScheduledScene() {
  return sceneExecutionScope.getStore()
}

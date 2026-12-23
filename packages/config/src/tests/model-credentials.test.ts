import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { decryptSecret, encryptSecret } from '../credentials.js'
import { changeModelCredential, readModelCredentials } from '../model-credentials.js'

async function fixture(t: TestContext) {
  const home = await mkdtemp(join(tmpdir(), 'fly-novel-model-credential-'))
  t.after(async () => {
    assert.equal(dirname(resolve(home)), resolve(tmpdir()))
    await rm(home, { recursive: true, force: true })
  })
  return home
}

const deepseek = { baseURL: 'https://deepseek.example.test', model: 'deepseek-fixture', credentialRef: 'DEEPSEEK_API_KEY' }
const qwen = { baseURL: 'https://qwen.example.test/compatible-mode/v1', model: 'qwen-fixture', credentialRef: 'CUSTOM_QWEN_KEY' }

test('新增两个供应商遵循同一配置文件格式，单独更新凭据保留其他记录', async t => {
  const home = await fixture(t)
  const providers = ['deepseek', 'qwen']
  assert.deepEqual(await readModelCredentials(providers, home), providers.map(provider => ({ provider, status: 'new' })))
  await changeModelCredential('deepseek', { action: 'add', apiKey: 'fixture-deepseek', connection: deepseek }, home)
  await changeModelCredential('qwen', { action: 'add', apiKey: 'fixture-qwen-first', connection: qwen }, home)
  const settings = join(home, 'settings.json')
  assert.deepEqual(JSON.parse(await readFile(settings, 'utf8')), { deepseek, qwen })
  const credentials = join(home, '.credentials.json')
  const previous = JSON.parse(await readFile(credentials, 'utf8'))
  const qwenWithOptions = { ...qwen, responseFormat: 'json_object' }
  await writeFile(settings, JSON.stringify({ deepseek, qwen: qwenWithOptions }))
  await changeModelCredential('qwen', { action: 'edit', apiKey: 'fixture-qwen-updated', connection: qwen }, home)
  const raw = await readFile(credentials, 'utf8')
  const { refs } = JSON.parse(raw)
  assert.ok(!raw.includes('fixture-qwen'))
  assert.equal(refs.DEEPSEEK_API_KEY, previous.refs.DEEPSEEK_API_KEY)
  const key = (await readFile(join(home, '.encryption-key'), 'utf8')).trim()
  assert.equal(decryptSecret(refs.CUSTOM_QWEN_KEY, key), 'fixture-qwen-updated')
  assert.deepEqual(JSON.parse(await readFile(settings, 'utf8')), { deepseek, qwen: qwenWithOptions })
  assert.deepEqual(await readModelCredentials(providers, home), [
    { provider: 'deepseek', connection: deepseek, status: 'configured' },
    { provider: 'qwen', connection: qwen, status: 'configured' },
  ])

  const edited = { ...qwen, baseURL: 'https://new-qwen.example.test', model: 'qwen-edited', credentialRef: 'QWEN_EDITED' }
  await changeModelCredential('qwen', { action: 'edit', connection: edited }, home)
  assert.deepEqual(JSON.parse(await readFile(settings, 'utf8')), { deepseek, qwen: { ...edited, responseFormat: 'json_object' } })
  const renamed = JSON.parse(await readFile(credentials, 'utf8')).refs
  assert.equal(renamed.QWEN_EDITED, refs.CUSTOM_QWEN_KEY)
  assert.equal(renamed.CUSTOM_QWEN_KEY, undefined)
  await changeModelCredential('qwen', { action: 'delete' }, home)
  assert.deepEqual(JSON.parse(await readFile(settings, 'utf8')), { deepseek })
  assert.deepEqual(JSON.parse(await readFile(credentials, 'utf8')).refs, { DEEPSEEK_API_KEY: refs.DEEPSEEK_API_KEY })
})

test('拒绝不合法的地址、重复引用和缺失的加密密钥，保留现有凭据', async t => {
  const home = await fixture(t)
  await assert.rejects(changeModelCredential('qwen', { action: 'add', apiKey: 'fixture', connection: { ...qwen, baseURL: 'https://user:pass@example.test' } }, home), /不能包含凭据/)
  const ciphertext = encryptSecret('fixture-original', '4'.repeat(64))
  const saved = JSON.stringify({ refs: { DEEPSEEK_API_KEY: ciphertext } })
  const credentials = join(home, '.credentials.json')
  await writeFile(credentials, saved)
  await writeFile(join(home, 'settings.json'), JSON.stringify({ deepseek }))
  await assert.rejects(changeModelCredential('qwen', { action: 'add', apiKey: 'fixture-shared', connection: { ...qwen, credentialRef: deepseek.credentialRef } }, home), /其他供应商/)
  await assert.rejects(changeModelCredential('deepseek', { action: 'edit', apiKey: 'fixture-rotation', connection: deepseek }, home), /恢复/)
  assert.equal(await readFile(credentials, 'utf8'), saved)

  const shared = { ...qwen, credentialRef: deepseek.credentialRef }
  await writeFile(join(home, 'settings.json'), JSON.stringify({ deepseek, qwen: shared }))
  await changeModelCredential('qwen', { action: 'delete' }, home)
  assert.equal(await readFile(credentials, 'utf8'), saved)
})

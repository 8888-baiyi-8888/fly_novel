import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { realpath } from 'node:fs/promises'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { StorageError, type WebStorage } from '@fly-novel/workbench'

async function physical(path: string): Promise<string> {
  try { return await realpath(path) }
  catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT') || dirname(path) === path) throw error
    return join(await physical(dirname(path)), basename(path))
  }
}

// 本机进程以管道或 Unix 套接字互斥，不在用户目录创建锁文件。
async function endpoint(path: string) {
  const root = await physical(path)
  const key = process.platform === 'linux' ? root : root.toLowerCase()
  const name = 'fly-novel-' + createHash('sha256').update(key).digest('hex').slice(0, 32)
  if (process.platform === 'win32') return '\\\\.\\pipe\\' + name
  return process.platform === 'linux' ? '\0' + name : join(tmpdir(), name)
}

export async function reserveWriter(roots: WebStorage['roots'] | string[]) {
  const servers: Server[] = []
  const release = () => {
    for (const server of servers.splice(0)) server.close()
  }
  try {
    const directories = Array.isArray(roots) ? roots : [roots.worlds, roots.stories, roots.novels]
    const names = await Promise.all(directories.map(endpoint))
    for (const name of new Set(names)) {
      const server = createServer(socket => socket.destroy())
      server.listen(name)
      await once(server, 'listening')
      server.unref()
      servers.push(server)
    }
    return release
  } catch (cause) {
    release()
    throw new StorageError('无法独占数据目录，请检查路径或关闭正在使用该目录的服务。', { cause })
  }
}

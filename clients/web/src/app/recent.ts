const worldKey = 'fly-novel:recent-worlds'
const novelKey = 'fly-novel:recent-novels'

function read(view: Window, key: string): unknown[] {
  try {
    const value: unknown = JSON.parse(view.localStorage.getItem(key) ?? '[]')
    return Array.isArray(value) ? value : []
  } catch { return [] }
}

function write(view: Window, key: string, values: unknown[]) {
  try { view.localStorage.setItem(key, JSON.stringify(values.slice(0, 3))) }
  catch { /* 浏览器可能禁用本地存储。 */ }
}

export function recentWorldIds(view: Window): string[] {
  return read(view, worldKey).filter((item): item is string => typeof item === 'string').slice(0, 3)
}

export function rememberWorld(view: Window, id: string, previous = recentWorldIds(view)): string[] {
  const updated = [id, ...previous.filter(item => item !== id)].slice(0, 3)
  write(view, worldKey, updated)
  return updated
}

function isVisit(value: unknown): value is { worldId: string; id: string; title: string } {
  return typeof value === 'object' && value !== null && 'worldId' in value && typeof value.worldId === 'string' &&
    'id' in value && typeof value.id === 'string' && 'title' in value && typeof value.title === 'string'
}

export function recentNovels(view: Window) {
  return read(view, novelKey).filter(isVisit).slice(0, 3)
}

export function rememberNovel(view: Window, worldId: string, id: string, title: string) {
  write(view, novelKey, [{ worldId, id, title }, ...recentNovels(view).filter(item => item.id !== id || item.worldId !== worldId)])
}

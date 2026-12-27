export function worldHref(id: string): string {
  return `/worlds/${encodeURIComponent(id)}`
}

export function resourcesHref(id: string, options: { category?: string; resource?: string } = {}): string {
  const base = `${worldHref(id)}/resources`
  if (options.resource) return `${base}/${encodeURIComponent(options.resource)}`
  return options.category ? `${base}?category=${encodeURIComponent(options.category)}` : base
}

export function initializationHref(id: string): string { return `${worldHref(id)}/initialization` }

export function deliveriesHref(id: string, deliveryId?: string): string {
  const base = `${worldHref(id)}/deliveries`
  return deliveryId ? `${base}/${encodeURIComponent(deliveryId)}` : base
}

export function storyRunsHref(worldId: string, runId?: string): string {
  const base = `${worldHref(worldId)}/story-runs`
  return runId ? `${base}/${encodeURIComponent(runId)}` : base
}

export function createStoryRunHref(worldId: string, deliveryId?: string): string {
  const base = storyRunsHref(worldId, 'new')
  return deliveryId ? `${base}?delivery=${encodeURIComponent(deliveryId)}` : base
}

export function novelsHref(worldId: string, novelId?: string): string {
  const base = `${worldHref(worldId)}/novels`
  return novelId ? `${base}/${encodeURIComponent(novelId)}` : base
}

export function createNovelHref(worldId: string, storyRunId?: string, deliveryId?: string): string {
  const query = new URLSearchParams()
  if (storyRunId) query.set('story', storyRunId)
  if (deliveryId) query.set('delivery', deliveryId)
  return `${novelsHref(worldId, 'new')}${query.size ? '?' + query : ''}`
}

export function chaptersHref(worldId: string, novelId: string, chapterId?: string, evaluation = false): string {
  const base = `${novelsHref(worldId, novelId)}/chapters`
  if (!chapterId) return base
  return `${base}/${encodeURIComponent(chapterId)}${evaluation ? '/evaluation' : ''}`
}

export function chapterLabel(number: number, title: string): string {
  return `第${String(number).padStart(3, '0')}章 ${title}`
}

export function batchesHref(worldId: string, novelId: string, batchId?: string): string {
  const base = `${novelsHref(worldId, novelId)}/batches`
  return batchId ? `${base}/${encodeURIComponent(batchId)}` : base
}

export function writingHref(worldId: string, novelId: string): string {
  return `${novelsHref(worldId, novelId)}/writing`
}

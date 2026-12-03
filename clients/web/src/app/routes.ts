export function worldHref(id: string): string {
  return `/worlds/${encodeURIComponent(id)}`
}

export function resourcesHref(id: string, options: { category?: string; resource?: string } = {}): string {
  const base = `${worldHref(id)}/resources`
  if (options.resource) return `${base}/${encodeURIComponent(options.resource)}`
  return options.category ? `${base}?category=${encodeURIComponent(options.category)}` : base
}

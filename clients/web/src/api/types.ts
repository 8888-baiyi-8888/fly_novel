export interface WorldSummary {
  id: string
  name: string
  description?: string
  deliveryId: string
}

export interface WorldList {
  worlds: WorldSummary[]
  issues: { source: string; reason: string }[]
}

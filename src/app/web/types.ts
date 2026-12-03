export interface WorldBinding {
  deliveryPath: string
  name?: string
  description?: string
}

export interface WorldList {
  worlds: { id: string; name: string; description?: string; deliveryId: string }[]
  issues: { source: string; reason: string }[]
}

export interface WorldBinding {
  deliveryPath: string
  name?: string
  description?: string
}

export interface ManagedWorld {
  formatVersion: 1 | 2
  id: string
  name: string
  idea: string
  createdAt: string
}

export interface OperationState {
  status: 'running' | 'completed' | 'failed' | 'cancelled'
  action: string
  messages: string[]
}

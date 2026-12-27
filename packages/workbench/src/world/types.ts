import type { PlanetAppearance } from '@fly-novel/contracts'

export interface WorldBinding {
  deliveryPath: string
  name?: string
  description?: string
}

export interface ManagedWorld {
  formatVersion: 1 | 2 | 3
  appearance?: PlanetAppearance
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

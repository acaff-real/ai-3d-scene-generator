import type { ElectronApiBridge } from '@shared/types'

declare global {
  interface Window {
    api: ElectronApiBridge
  }
}

export {}

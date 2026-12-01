import { contextBridge, ipcRenderer } from 'electron'
import type { ElectronApiBridge, GeminiModelId } from '@shared/types'

const api: ElectronApiBridge = {
  apiKey: {
    getStatus: () => ipcRenderer.invoke('apiKey:getStatus'),
    save: (key: string, model: GeminiModelId) => ipcRenderer.invoke('apiKey:save', key, model),
    setModel: (model: GeminiModelId) => ipcRenderer.invoke('apiKey:setModel', model),
    clear: () => ipcRenderer.invoke('apiKey:clear')
  },
  ai: {
    runPrompt: (payload) => ipcRenderer.invoke('ai:runPrompt', payload),
    sendCritiqueFrame: (payload) => ipcRenderer.invoke('ai:sendCritiqueFrame', payload),
    abort: (requestId: string) => ipcRenderer.invoke('ai:abort', requestId)
  },
  scene: {
    saveJson: (data: string) => ipcRenderer.invoke('scene:saveJson', data),
    loadJson: () => ipcRenderer.invoke('scene:loadJson'),
    exportGlb: (buffer: ArrayBuffer, suggestedName?: string) =>
      ipcRenderer.invoke('scene:exportGlb', buffer, suggestedName),
    importGlb: () => ipcRenderer.invoke('scene:importGlb')
  }
}

contextBridge.exposeInMainWorld('api', api)

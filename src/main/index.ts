import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron'
import { readFile, writeFile } from 'fs/promises'
import { basename, join } from 'path'
import type { GeminiModelId, SceneSnapshot, ChatMessage } from '@shared/types'
import {
  clearApiKey,
  getApiKeyStatus,
  saveApiKeyAndModel,
  saveSelectedModel
} from './keyStore'
import {
  abortGeminiRequest,
  runGeminiPrompt,
  runVisionCritique,
  verifyGeminiApiKey
} from './geminiService'

// Apply WebGPU Chromium flags synchronously at top-level before app.whenReady().
// Never pass --enable-skia-graphite as it breaks Linux WebGPU/GL interop.
app.commandLine.appendSwitch('enable-unsafe-webgpu')
app.commandLine.appendSwitch('ignore-gpu-blocklist')

let mainWindow: BrowserWindow | null = null

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1100,
    minHeight: 720,
    backgroundColor: '#121417',
    title: 'Shring3d — WebGPU CAD Workstation',
    autoHideMenuBar: true,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    ...(process.platform !== 'darwin'
      ? {
          titleBarOverlay: {
            color: '#14161a',
            symbolColor: '#d4d8df',
            height: 36
          }
        }
      : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  mainWindow.setMenuBarVisibility(false)

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (
      input.type === 'keyDown' &&
      (input.key === 'F12' ||
        ((input.control || input.meta) && input.shift && input.key.toLowerCase() === 'i'))
    ) {
      mainWindow?.webContents.toggleDevTools()
      event.preventDefault()
    }
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function registerIpcHandlers(): void {
  ipcMain.handle('apiKey:getStatus', () => getApiKeyStatus())

  ipcMain.handle(
    'apiKey:save',
    async (_event, key: string, model: GeminiModelId): Promise<{ ok: boolean; error?: string }> => {
      const check = await verifyGeminiApiKey(key, model)
      if (!check.ok) {
        return { ok: false, error: check.error ?? 'API key verification failed.' }
      }
      saveApiKeyAndModel(key, model)
      return { ok: true }
    }
  )

  ipcMain.handle('apiKey:setModel', (_event, model: GeminiModelId) => {
    saveSelectedModel(model)
    return { ok: true }
  })

  ipcMain.handle('apiKey:clear', () => {
    clearApiKey()
  })

  ipcMain.handle(
    'ai:runPrompt',
    async (
      _event,
      payload: {
        requestId: string
        message: string
        sceneSnapshot: SceneSnapshot
        history: Pick<ChatMessage, 'role' | 'text'>[]
        enableVisionCritique: boolean
        mentionedObjectIds?: string[]
      }
    ) => {
      return runGeminiPrompt(payload)
    }
  )

  ipcMain.handle(
    'ai:sendCritiqueFrame',
    async (
      _event,
      payload: {
        requestId: string
        compositeImageBase64: string
        sceneSnapshot: SceneSnapshot
        passNumber: number
        maxPasses: number
      }
    ) => {
      return runVisionCritique(payload)
    }
  )

  ipcMain.handle('ai:abort', (_event, requestId: string) => {
    abortGeminiRequest(requestId)
  })

  ipcMain.handle('scene:saveJson', async (_event, data: string) => {
    const win = BrowserWindow.getFocusedWindow() ?? mainWindow
    const options: Electron.SaveDialogOptions = {
      title: 'Save Scene JSON',
      defaultPath: 'scene.Shring3d.json',
      filters: [{ name: 'Shring3d Scene JSON', extensions: ['json'] }]
    }
    const result = win
      ? await dialog.showSaveDialog(win, options)
      : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) {
      return { ok: false, canceled: true }
    }
    try {
      await writeFile(result.filePath, data, 'utf-8')
      return { ok: true, filePath: result.filePath }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.handle('scene:loadJson', async () => {
    const win = BrowserWindow.getFocusedWindow() ?? mainWindow
    const options: Electron.OpenDialogOptions = {
      title: 'Load Scene JSON',
      properties: ['openFile'],
      filters: [{ name: 'Shring3d Scene JSON', extensions: ['json'] }]
    }
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) {
      return { ok: false, canceled: true }
    }
    try {
      const filePath = result.filePaths[0]
      const data = await readFile(filePath, 'utf-8')
      return { ok: true, data, filePath }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.handle(
    'scene:exportGlb',
    async (_event, buffer: ArrayBuffer, suggestedName = 'scene.glb') => {
      const win = BrowserWindow.getFocusedWindow() ?? mainWindow
      const safeName = suggestedName.endsWith('.glb') ? suggestedName : `${suggestedName}.glb`
      const options: Electron.SaveDialogOptions = {
        title: 'Export Binary glTF (.glb)',
        defaultPath: safeName,
        filters: [{ name: 'glTF Binary (.glb)', extensions: ['glb'] }]
      }
      const result = win
        ? await dialog.showSaveDialog(win, options)
        : await dialog.showSaveDialog(options)
      if (result.canceled || !result.filePath) {
        return { ok: false, canceled: true }
      }
      try {
        await writeFile(result.filePath, Buffer.from(buffer))
        return { ok: true, filePath: result.filePath }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    }
  )

  ipcMain.handle('scene:importGlb', async () => {
    const win = BrowserWindow.getFocusedWindow() ?? mainWindow
    const options: Electron.OpenDialogOptions = {
      title: 'Import glTF / GLB Model',
      properties: ['openFile'],
      filters: [{ name: 'glTF Binary / glTF (.glb, .gltf)', extensions: ['glb', 'gltf'] }]
    }
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) {
      return { ok: false, canceled: true }
    }
    try {
      const filePath = result.filePaths[0]
      const buf = await readFile(filePath)
      const arrayBuffer = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
      return {
        ok: true,
        buffer: arrayBuffer,
        fileName: basename(filePath),
        filePath
      }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })
}

void app.whenReady().then(() => {
  Menu.setApplicationMenu(null)
  registerIpcHandlers()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

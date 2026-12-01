import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Box,
  ChevronDown,
  Download,
  FileUp,
  FolderOpen,
  KeyRound,
  Save,
  Settings
} from 'lucide-react'
import { DEFAULT_GEMINI_MODEL, type ApiKeyStatus } from '@shared/types'
import {
  exportGlbAction,
  importGlbAction,
  loadSceneJsonAction,
  saveSceneJsonAction
} from '@renderer/engine/sceneFileActions'
import { useSceneStore } from '@renderer/store/useSceneStore'
import { ApiKeyModal } from './components/ApiKeyModal'
import { ChatPanel } from './components/ChatPanel'
import { HierarchyPanel } from './components/HierarchyPanel'
import { Viewport3D } from './components/Viewport3D'

export function App() {
  const [keyStatus, setKeyStatus] = useState<ApiKeyStatus>({
    configured: false,
    model: DEFAULT_GEMINI_MODEL,
    encryptionAvailable: true
  })
  const [modalOpen, setModalOpen] = useState(false)
  const [fileMenuOpen, setFileMenuOpen] = useState(false)
  const [fileStatus, setFileStatus] = useState<string | null>(null)
  const fileMenuRef = useRef<HTMLDivElement>(null)

  const selectedId = useSceneStore((s) => s.selectedId)
  const objectCount = useSceneStore((s) => s.objects.length)

  const refreshKeyStatus = useCallback(async () => {
    const status = await window.api.apiKey.getStatus()
    setKeyStatus(status)
    return status
  }, [])

  useEffect(() => {
    void refreshKeyStatus().then((status) => {
      if (!status.configured) {
        setModalOpen(true)
      }
    })
  }, [refreshKeyStatus])

  // Close File dropdown on outside click or Escape
  useEffect(() => {
    if (!fileMenuOpen) return
    const onPointerDown = (e: MouseEvent) => {
      if (fileMenuRef.current && !fileMenuRef.current.contains(e.target as Node)) {
        setFileMenuOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFileMenuOpen(false)
    }
    window.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [fileMenuOpen])

  // Global keyboard shortcuts: G/R/S gizmo modes, Delete selected, Ctrl+Z/Ctrl+Y Undo/Redo
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const tag = target?.tagName?.toLowerCase()
      const isEditingText =
        tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        if (isEditingText) return
        e.preventDefault()
        if (e.shiftKey) useSceneStore.getState().redo()
        else useSceneStore.getState().undo()
        return
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        if (isEditingText) return
        e.preventDefault()
        useSceneStore.getState().redo()
        return
      }

      if (isEditingText) return

      const key = e.key.toLowerCase()
      if (key === 'g') {
        useSceneStore.getState().setTransformMode('translate')
      } else if (key === 'r') {
        useSceneStore.getState().setTransformMode('rotate')
      } else if (key === 's') {
        useSceneStore.getState().setTransformMode('scale')
      } else if (key === 'delete' || key === 'backspace') {
        const currentSelected = useSceneStore.getState().selectedId
        if (currentSelected) {
          useSceneStore.getState().deleteObject(currentSelected)
        }
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const runFileAction = async (fn: () => Promise<string | null>) => {
    setFileMenuOpen(false)
    const msg = await fn()
    if (msg) {
      setFileStatus(msg)
      setTimeout(() => setFileStatus((prev) => (prev === msg ? null : prev)), 3500)
    }
  }

  return (
    <div className="w-screen h-screen flex flex-col bg-zinc-950 text-zinc-100 overflow-hidden">
      {/* Top Application Header */}
      <header className="h-11 shrink-0 px-4 border-b border-zinc-800 bg-zinc-950 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-6 h-6 rounded-md bg-indigo-600 flex items-center justify-center">
              <Box className="w-3.5 h-3.5 text-white" />
            </div>
            <span className="text-sm font-semibold tracking-tight text-zinc-100">
              MathCraft 3D
            </span>
          </div>

          {/* File Dropdown */}
          <div ref={fileMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setFileMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-200 transition-colors"
            >
              <span>File</span>
              <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
            </button>

            {fileMenuOpen && (
              <div className="absolute left-0 mt-1.5 w-56 rounded-lg bg-zinc-900 border border-zinc-800 shadow-xl py-1 z-50 text-xs">
                <button
                  type="button"
                  onClick={() => void runFileAction(saveSceneJsonAction)}
                  className="w-full px-3 py-2 text-left flex items-center gap-2 text-zinc-200 hover:bg-zinc-800"
                >
                  <Save className="w-3.5 h-3.5 text-zinc-400" />
                  <span>Save Scene (.json)</span>
                </button>
                <button
                  type="button"
                  onClick={() => void runFileAction(loadSceneJsonAction)}
                  className="w-full px-3 py-2 text-left flex items-center gap-2 text-zinc-200 hover:bg-zinc-800"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-zinc-400" />
                  <span>Load Scene (.json)</span>
                </button>

                <div className="my-1 border-t border-zinc-800" />

                <button
                  type="button"
                  onClick={() => void runFileAction(importGlbAction)}
                  className="w-full px-3 py-2 text-left flex items-center gap-2 text-zinc-200 hover:bg-zinc-800"
                >
                  <FileUp className="w-3.5 h-3.5 text-indigo-400" />
                  <span>Import .glb / .gltf...</span>
                </button>

                <div className="my-1 border-t border-zinc-800" />

                <button
                  type="button"
                  disabled={!selectedId}
                  onClick={() => void runFileAction(() => exportGlbAction(true))}
                  className="w-full px-3 py-2 text-left flex items-center gap-2 text-zinc-200 hover:bg-zinc-800 disabled:opacity-40 disabled:pointer-events-none"
                >
                  <Download className="w-3.5 h-3.5 text-zinc-400" />
                  <span>Export Selected (.glb)</span>
                </button>
                <button
                  type="button"
                  disabled={objectCount === 0}
                  onClick={() => void runFileAction(() => exportGlbAction(false))}
                  className="w-full px-3 py-2 text-left flex items-center gap-2 text-zinc-200 hover:bg-zinc-800 disabled:opacity-40 disabled:pointer-events-none"
                >
                  <Download className="w-3.5 h-3.5 text-indigo-400" />
                  <span>Export Scene (.glb)</span>
                </button>
              </div>
            )}
          </div>

          {fileStatus ? (
            <span className="text-[11px] text-indigo-300 bg-indigo-950/60 border border-indigo-800/50 px-2 py-0.5 rounded">
              {fileStatus}
            </span>
          ) : (
            <span className="text-[11px] text-zinc-500 hidden md:inline">
              Procedural CSG • WebGPU • Multimodal Critique
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-300 transition-colors"
        >
          <KeyRound
            className={`w-3.5 h-3.5 ${keyStatus.configured ? 'text-emerald-400' : 'text-amber-400'}`}
          />
          <span className="font-mono text-[11px]">{keyStatus.model}</span>
          <Settings className="w-3.5 h-3.5 text-zinc-400" />
        </button>
      </header>

      {/* Main 3-Pane Studio Workspace */}
      <main className="flex-1 min-h-0 flex">
        <HierarchyPanel />
        <section className="flex-1 min-w-0 h-full relative">
          <Viewport3D />
        </section>
        <ChatPanel
          apiConfigured={keyStatus.configured}
          onOpenSettings={() => setModalOpen(true)}
        />
      </main>

      <ApiKeyModal
        key={`${modalOpen}_${keyStatus.model}_${keyStatus.configured}`}
        isOpen={modalOpen}
        status={keyStatus}
        onClose={() => setModalOpen(false)}
        onRefreshStatus={async () => {
          await refreshKeyStatus()
        }}
      />
    </div>
  )
}

export default App

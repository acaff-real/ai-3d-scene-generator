import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ChevronDown,
  Download,
  FileUp,
  FolderOpen,
  KeyRound,
  Save,
  Settings,
  TerminalSquare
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

  // Global keyboard shortcuts: G/R/S gizmo modes, Delete selected, Ctrl+D duplicate, Ctrl+Z/Ctrl+Y Undo/Redo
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

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        if (isEditingText) return
        e.preventDefault()
        const currentSelected = useSceneStore.getState().selectedId
        if (currentSelected) {
          useSceneStore.getState().duplicateObject(currentSelected)
        }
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
    <div className="w-screen h-screen flex flex-col bg-[#121417] text-[#e2e5ea] overflow-hidden">
      {/* Compact Workstation Header Bar */}
      <header className="app-drag h-9 shrink-0 pl-3 pr-[140px] border-b border-[#2b2e35] bg-[#14161a] flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="w-5 h-5 bg-[#d97706] text-[#111214] flex items-center justify-center">
              <TerminalSquare className="w-3.5 h-3.5" />
            </div>
            <span className="text-xs font-mono font-bold tracking-wider uppercase text-[#f3f4f6]">
              SHRING3D
            </span>
          </div>

          <div className="w-px h-4 bg-[#2b2e35]" />

          {/* File Dropdown */}
          <div ref={fileMenuRef} className="app-no-drag relative">
            <button
              type="button"
              onClick={() => setFileMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1 px-2 py-0.5 bg-[#1e2127] hover:bg-[#272b33] border border-[#2e333c] text-[11px] font-mono uppercase tracking-wide text-[#d4d8df] transition-colors"
            >
              <span>File</span>
              <ChevronDown className="w-3 h-3 text-[#8b93a1]" />
            </button>

            {fileMenuOpen && (
              <div className="absolute left-0 mt-1 w-56 bg-[#181a1e] border border-[#343842] shadow-xl py-1 z-50 text-xs">
                <button
                  type="button"
                  onClick={() => void runFileAction(saveSceneJsonAction)}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-[#d4d8df] hover:bg-[#23272f]"
                >
                  <Save className="w-3.5 h-3.5 text-[#8b93a1]" />
                  <span>Save Scene (.json)</span>
                </button>
                <button
                  type="button"
                  onClick={() => void runFileAction(loadSceneJsonAction)}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-[#d4d8df] hover:bg-[#23272f]"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-[#8b93a1]" />
                  <span>Load Scene (.json)</span>
                </button>

                <div className="my-1 border-t border-[#2b2e35]" />

                <button
                  type="button"
                  onClick={() => void runFileAction(importGlbAction)}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-[#d4d8df] hover:bg-[#23272f]"
                >
                  <FileUp className="w-3.5 h-3.5 text-[#f59e0b]" />
                  <span>Import .glb / .gltf...</span>
                </button>

                <div className="my-1 border-t border-[#2b2e35]" />

                <button
                  type="button"
                  disabled={!selectedId}
                  onClick={() => void runFileAction(() => exportGlbAction(true))}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-[#d4d8df] hover:bg-[#23272f] disabled:opacity-35 disabled:pointer-events-none"
                >
                  <Download className="w-3.5 h-3.5 text-[#8b93a1]" />
                  <span>Export Selected (.glb)</span>
                </button>
                <button
                  type="button"
                  disabled={objectCount === 0}
                  onClick={() => void runFileAction(() => exportGlbAction(false))}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-[#d4d8df] hover:bg-[#23272f] disabled:opacity-35 disabled:pointer-events-none"
                >
                  <Download className="w-3.5 h-3.5 text-[#f59e0b]" />
                  <span>Export Scene (.glb)</span>
                </button>
              </div>
            )}
          </div>

          {fileStatus && (
            <span className="text-[11px] font-mono text-[#fbbf24] bg-[#241b0e] border border-[#5c4318] px-2 py-0.5">
              {fileStatus}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="app-no-drag inline-flex items-center gap-2 px-2.5 py-0.5 bg-[#1e2127] hover:bg-[#272b33] border border-[#2e333c] text-[11px] font-mono text-[#d4d8df] transition-colors"
        >
          <KeyRound
            className={`w-3 h-3 ${keyStatus.configured ? 'text-[#34d399]' : 'text-[#f59e0b]'}`}
          />
          <span>{keyStatus.model}</span>
          <Settings className="w-3 h-3 text-[#8b93a1]" />
        </button>
      </header>

      {/* Main 3-Pane CAD Workstation */}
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

import { useState } from 'react'
import {
  Box,
  Download,
  Eye,
  EyeOff,
  FileUp,
  FolderOpen,
  Layers,
  Save,
  Trash2
} from 'lucide-react'
import type { Vec3 } from '@shared/types'
import {
  exportGlbAction,
  importGlbAction,
  loadSceneJsonAction,
  saveSceneJsonAction
} from '@renderer/engine/sceneFileActions'
import { useSceneStore } from '@renderer/store/useSceneStore'

const RAD_TO_DEG = 180 / Math.PI
const DEG_TO_RAD = Math.PI / 180

export function HierarchyPanel() {
  const objects = useSceneStore((s) => s.objects)
  const selectedId = useSceneStore((s) => s.selectedId)
  const boundingBoxes = useSceneStore((s) => s.boundingBoxes)
  const selectObject = useSceneStore((s) => s.selectObject)
  const toggleObjectVisibility = useSceneStore((s) => s.toggleObjectVisibility)
  const deleteObject = useSceneStore((s) => s.deleteObject)
  const clearScene = useSceneStore((s) => s.clearScene)
  const updateObjectTransform = useSceneStore((s) => s.updateObjectTransform)

  const [statusNote, setStatusNote] = useState<string | null>(null)
  const selectedObj = objects.find((o) => o.id === selectedId)
  const selectedBounds = selectedObj ? boundingBoxes[selectedObj.id] : undefined

  const flashStatus = (msg: string | null) => {
    if (!msg) return
    setStatusNote(msg)
    setTimeout(() => setStatusNote((prev) => (prev === msg ? null : prev)), 3500)
  }

  const updateVecField = (
    field: 'position' | 'rotation' | 'scale',
    axis: 0 | 1 | 2,
    rawVal: string
  ) => {
    if (!selectedObj) return
    const num = Number(rawVal)
    if (!Number.isFinite(num)) return
    const next: Vec3 = [...selectedObj[field]]
    next[axis] = field === 'rotation' ? num * DEG_TO_RAD : num
    updateObjectTransform(selectedObj.id, { [field]: next }, true)
  }

  return (
    <aside className="w-72 shrink-0 border-r border-zinc-800 bg-zinc-950 flex flex-col h-full">
      <div className="px-3.5 py-3 border-b border-zinc-800 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-indigo-400" />
          <h2 className="text-sm font-semibold text-zinc-100">Scene Hierarchy</h2>
        </div>
        {objects.length > 0 && (
          <button
            type="button"
            onClick={clearScene}
            title="Clear all objects"
            className="text-[11px] text-zinc-400 hover:text-red-400 transition-colors"
          >
            Clear
          </button>
        )}
      </div>

      {/* Object List */}
      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {objects.length === 0 ? (
          <div className="text-xs text-zinc-500 text-center py-8 px-3">
            Scene is empty. Ask the AI Architect to build something or import a .glb!
          </div>
        ) : (
          objects.map((obj) => {
            const isSelected = obj.id === selectedId
            return (
              <div
                key={obj.id}
                onClick={() => selectObject(obj.id)}
                className={`group flex items-center justify-between gap-2 px-2.5 py-2 rounded-md cursor-pointer text-xs transition-colors ${
                  isSelected
                    ? 'bg-indigo-600/20 border border-indigo-500/60 text-indigo-100'
                    : 'hover:bg-zinc-900 border border-transparent text-zinc-300'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Box className="w-3.5 h-3.5 shrink-0 text-zinc-400" />
                  <span className="truncate">{obj.name}</span>
                  {obj.importedGlb && (
                    <span className="shrink-0 px-1 py-0.2 rounded bg-zinc-800 text-[9px] font-mono text-zinc-400">
                      GLB
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1 opacity-75 group-hover:opacity-100">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      toggleObjectVisibility(obj.id)
                    }}
                    title={obj.visible ? 'Hide' : 'Show'}
                    className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100"
                  >
                    {obj.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      deleteObject(obj.id)
                    }}
                    title="Delete"
                    className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-red-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )
          })
        )}
      </div>

      {/* Selected Object Inspector */}
      {selectedObj && (
        <div className="border-t border-zinc-800 p-3 space-y-2.5 bg-zinc-900/40">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-zinc-200 truncate">
              {selectedObj.name}
            </span>
            <span className="text-[10px] font-mono text-zinc-500">{selectedObj.id}</span>
          </div>

          {selectedBounds && (
            <div className="text-[11px] text-zinc-400 font-mono">
              Size: {selectedBounds.size[0]} × {selectedBounds.size[1]} × {selectedBounds.size[2]} m
            </div>
          )}

          {(['position', 'rotation', 'scale'] as const).map((field) => (
            <div key={field} className="space-y-1">
              <div className="text-[10px] uppercase tracking-wider text-zinc-400">
                {field} {field === 'rotation' ? '(deg)' : field === 'position' ? '(m)' : ''}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(['X', 'Y', 'Z'] as const).map((axisLabel, axisIdx) => {
                  const idx = axisIdx as 0 | 1 | 2
                  const val =
                    field === 'rotation'
                      ? Number((selectedObj.rotation[idx] * RAD_TO_DEG).toFixed(1))
                      : Number(selectedObj[field][idx].toFixed(3))
                  return (
                    <label
                      key={axisLabel}
                      className="flex items-center gap-1 bg-zinc-900 border border-zinc-800 rounded px-1.5 py-1"
                    >
                      <span className="text-[10px] text-zinc-500">{axisLabel}</span>
                      <input
                        type="number"
                        step={field === 'rotation' ? 5 : 0.05}
                        value={val}
                        onChange={(e) => updateVecField(field, idx, e.target.value)}
                        className="w-full bg-transparent text-[11px] font-mono text-zinc-200 focus:outline-none"
                      />
                    </label>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Persistence & GLB Import/Export Actions */}
      <div className="border-t border-zinc-800 p-3 space-y-2 bg-zinc-950">
        {statusNote && (
          <div className="text-[11px] text-indigo-300 bg-indigo-950/50 border border-indigo-800/50 rounded px-2 py-1">
            {statusNote}
          </div>
        )}

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => void saveSceneJsonAction().then(flashStatus)}
            className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-200 transition-colors"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save JSON</span>
          </button>
          <button
            type="button"
            onClick={() => void loadSceneJsonAction().then(flashStatus)}
            className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-200 transition-colors"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>Load JSON</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => void importGlbAction().then(flashStatus)}
          className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-200 transition-colors"
        >
          <FileUp className="w-3.5 h-3.5 text-indigo-400" />
          <span>Import .glb / .gltf</span>
        </button>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={!selectedObj}
            onClick={() => void exportGlbAction(true).then(flashStatus)}
            className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] text-zinc-200 disabled:opacity-40 disabled:pointer-events-none transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Selected .glb</span>
          </button>
          <button
            type="button"
            disabled={objects.length === 0}
            onClick={() => void exportGlbAction(false).then(flashStatus)}
            className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-md bg-indigo-600/90 hover:bg-indigo-500 text-[11px] text-white font-medium disabled:opacity-40 disabled:pointer-events-none transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Scene .glb</span>
          </button>
        </div>
      </div>
    </aside>
  )
}

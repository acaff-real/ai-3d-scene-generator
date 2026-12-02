import { useState } from 'react'
import {
  Box,
  Copy,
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

const AXIS_ACCENTS: { label: 'X' | 'Y' | 'Z'; borderClass: string; textClass: string }[] = [
  { label: 'X', borderClass: 'border-l-[#ef4444]', textClass: 'text-[#ef4444]' },
  { label: 'Y', borderClass: 'border-l-[#22c55e]', textClass: 'text-[#22c55e]' },
  { label: 'Z', borderClass: 'border-l-[#38bdf8]', textClass: 'text-[#38bdf8]' }
]

export function HierarchyPanel() {
  const objects = useSceneStore((s) => s.objects)
  const selectedId = useSceneStore((s) => s.selectedId)
  const boundingBoxes = useSceneStore((s) => s.boundingBoxes)
  const selectObject = useSceneStore((s) => s.selectObject)
  const toggleObjectVisibility = useSceneStore((s) => s.toggleObjectVisibility)
  const duplicateObject = useSceneStore((s) => s.duplicateObject)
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
    <aside className="w-[268px] shrink-0 border-r border-[#2b2e35] bg-[#181a1e] flex flex-col h-full">
      <div className="px-3 py-2 border-b border-[#2b2e35] bg-[#15171b] flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Layers className="w-3.5 h-3.5 text-[#f59e0b]" />
          <h2 className="text-[11px] font-mono uppercase tracking-wider text-[#d4d8df]">
            Outliner ({objects.length})
          </h2>
        </div>
        {objects.length > 0 && (
          <button
            type="button"
            onClick={clearScene}
            title="Clear all objects"
            className="text-[10px] font-mono uppercase text-[#8a919e] hover:text-[#f87171] transition-colors"
          >
            Purge
          </button>
        )}
      </div>

      {/* Object Tree List */}
      <div className="flex-1 overflow-y-auto divide-y divide-[#22252b]">
        {objects.length === 0 ? (
          <div className="text-xs font-mono text-[#6b7280] py-8 px-3">
            [EMPTY SCENE] Issue a command or import a .glb mesh.
          </div>
        ) : (
          objects.map((obj) => {
            const isSelected = obj.id === selectedId
            const tag = obj.importedGlb ? 'GLB' : obj.rootNode?.type === 'csg' ? 'CSG' : 'GEO'
            return (
              <div
                key={obj.id}
                onClick={() => selectObject(obj.id)}
                className={`group flex items-center justify-between gap-1.5 px-2.5 py-2 cursor-pointer text-xs border-l-2 transition-colors ${
                  isSelected
                    ? 'bg-[#23272f] border-l-[#f59e0b] text-[#f3f4f6]'
                    : 'border-l-transparent hover:bg-[#1f2228] text-[#b8bec9]'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Box
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isSelected ? 'text-[#f59e0b]' : 'text-[#747c8a]'
                    }`}
                  />
                  <span className="truncate font-medium">{obj.name}</span>
                  <span className="shrink-0 px-1 py-0.5 bg-[#111316] border border-[#2b2e35] text-[9px] font-mono text-[#8b93a1]">
                    {tag}
                  </span>
                </div>
                <div className="flex items-center gap-0.5 opacity-70 group-hover:opacity-100">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      duplicateObject(obj.id)
                    }}
                    title="Duplicate (Ctrl+D)"
                    className="p-1 hover:bg-[#2d323c] text-[#9aa1ad] hover:text-[#f59e0b]"
                  >
                    <Copy className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      toggleObjectVisibility(obj.id)
                    }}
                    title={obj.visible ? 'Hide' : 'Show'}
                    className="p-1 hover:bg-[#2d323c] text-[#9aa1ad] hover:text-[#f3f4f6]"
                  >
                    {obj.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      deleteObject(obj.id)
                    }}
                    title="Delete"
                    className="p-1 hover:bg-[#2d323c] text-[#9aa1ad] hover:text-[#f87171]"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            )
          })
        )}
      </div>

      {/* Selected Object CAD Inspector */}
      {selectedObj && (
        <div className="border-t border-[#2b2e35] p-3 space-y-2.5 bg-[#15171b]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#eef0f3] truncate">
              {selectedObj.name}
            </span>
            <span className="text-[10px] font-mono text-[#7c8390]">{selectedObj.id}</span>
          </div>

          {selectedBounds && (
            <div className="px-2 py-1 bg-[#101215] border border-[#282b32] text-[10px] font-mono text-[#9ba3b0] flex justify-between">
              <span>BOUNDS (M)</span>
              <span>
                {selectedBounds.size[0]} × {selectedBounds.size[1]} × {selectedBounds.size[2]}
              </span>
            </div>
          )}

          {(['position', 'rotation', 'scale'] as const).map((field) => (
            <div key={field} className="space-y-1">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#88909e]">
                {field} {field === 'rotation' ? '[DEG]' : field === 'position' ? '[M]' : '[X]'}
              </div>
              <div className="grid grid-cols-3 gap-1">
                {AXIS_ACCENTS.map((axis, axisIdx) => {
                  const idx = axisIdx as 0 | 1 | 2
                  const val =
                    field === 'rotation'
                      ? Number((selectedObj.rotation[idx] * RAD_TO_DEG).toFixed(1))
                      : Number(selectedObj[field][idx].toFixed(3))
                  return (
                    <label
                      key={axis.label}
                      className={`flex items-center gap-1 bg-[#101215] border border-[#2a2d35] border-l-2 ${axis.borderClass} px-1.5 py-1`}
                    >
                      <span className={`text-[10px] font-mono font-semibold ${axis.textClass}`}>
                        {axis.label}
                      </span>
                      <input
                        type="number"
                        step={field === 'rotation' ? 5 : 0.05}
                        value={val}
                        onChange={(e) => updateVecField(field, idx, e.target.value)}
                        className="w-full bg-transparent text-[11px] font-mono text-[#e2e5ea] focus:outline-none"
                      />
                    </label>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Scene I/O Utility Dock */}
      <div className="border-t border-[#2b2e35] p-2.5 space-y-1.5 bg-[#14161a]">
        {statusNote && (
          <div className="text-[10px] font-mono text-[#fbbf24] bg-[#241b0e] border border-[#5c4318] px-2 py-1">
            {statusNote}
          </div>
        )}

        <div className="grid grid-cols-3 gap-1">
          <button
            type="button"
            onClick={() => void saveSceneJsonAction().then(flashStatus)}
            className="inline-flex items-center justify-center gap-1 px-2 py-1.5 bg-[#1f2228] hover:bg-[#292d35] border border-[#2e333c] text-[10px] font-mono text-[#d4d8df] transition-colors"
          >
            <Save className="w-3 h-3" />
            <span>SAVE</span>
          </button>
          <button
            type="button"
            onClick={() => void loadSceneJsonAction().then(flashStatus)}
            className="inline-flex items-center justify-center gap-1 px-2 py-1.5 bg-[#1f2228] hover:bg-[#292d35] border border-[#2e333c] text-[10px] font-mono text-[#d4d8df] transition-colors"
          >
            <FolderOpen className="w-3 h-3" />
            <span>LOAD</span>
          </button>
          <button
            type="button"
            onClick={() => void importGlbAction().then(flashStatus)}
            className="inline-flex items-center justify-center gap-1 px-2 py-1.5 bg-[#1f2228] hover:bg-[#292d35] border border-[#2e333c] text-[10px] font-mono text-[#f59e0b] transition-colors"
          >
            <FileUp className="w-3 h-3" />
            <span>GLB+</span>
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1">
          <button
            type="button"
            disabled={!selectedObj}
            onClick={() => void exportGlbAction(true).then(flashStatus)}
            className="inline-flex items-center justify-center gap-1 px-2 py-1.5 bg-[#1f2228] hover:bg-[#292d35] border border-[#2e333c] text-[10px] font-mono text-[#d4d8df] disabled:opacity-35 disabled:pointer-events-none transition-colors"
          >
            <Download className="w-3 h-3" />
            <span>EXP SEL .GLB</span>
          </button>
          <button
            type="button"
            disabled={objects.length === 0}
            onClick={() => void exportGlbAction(false).then(flashStatus)}
            className="inline-flex items-center justify-center gap-1 px-2 py-1.5 bg-[#d97706] hover:bg-[#f59e0b] text-[10px] font-mono font-semibold text-[#111214] disabled:opacity-35 disabled:pointer-events-none transition-colors"
          >
            <Download className="w-3 h-3" />
            <span>EXP SCENE .GLB</span>
          </button>
        </div>
      </div>
    </aside>
  )
}

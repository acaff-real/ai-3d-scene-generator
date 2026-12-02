import { create } from 'zustand'
import type {
  ChatMessage,
  EnvironmentPreset,
  EnvironmentState,
  GeometryNode,
  SceneDocument,
  SceneMutation,
  SceneObject,
  SceneSnapshot,
  Vec3,
  VisionCritiquePasses
} from '@shared/types'

export type TransformMode = 'translate' | 'rotate' | 'scale'
export type GpuBackendStatus = 'initializing' | 'webgpu' | 'webgl2' | 'error'

export interface BoundingBoxSummary {
  min: Vec3
  max: Vec3
  size: Vec3
}

export interface HistorySnapshot {
  objects: SceneObject[]
  environment: EnvironmentState
  selectedId: string | null
}

const ENVIRONMENT_PRESETS: Record<EnvironmentPreset, EnvironmentState> = {
  studio: {
    preset: 'studio',
    backgroundColor: '#24272d',
    ambientIntensity: 0.75,
    sunPosition: [5, 9, 6],
    sunColor: '#fff7ed',
    sunIntensity: 2.5,
    lights: [],
    fog: { enabled: false, color: '#24272d', near: 14, far: 50 }
  },
  daylight: {
    preset: 'daylight',
    backgroundColor: '#87b7e5',
    ambientIntensity: 0.9,
    sunPosition: [8, 14, 7],
    sunColor: '#fffbeb',
    sunIntensity: 3.0,
    lights: [],
    fog: { enabled: true, color: '#a5ccf0', near: 18, far: 65 }
  },
  dusk: {
    preset: 'dusk',
    backgroundColor: '#231f3a',
    ambientIntensity: 0.45,
    sunPosition: [-10, 2.5, -8],
    sunColor: '#fb923c',
    sunIntensity: 2.0,
    lights: [],
    fog: { enabled: true, color: '#2b2442', near: 10, far: 42 }
  },
  night: {
    preset: 'night',
    backgroundColor: '#070a12',
    ambientIntensity: 0.25,
    sunPosition: [-6, 10, 4],
    sunColor: '#93c5fd',
    sunIntensity: 1.1,
    lights: [],
    fog: { enabled: true, color: '#090d18', near: 10, far: 38 }
  },
  sunset: {
    preset: 'sunset',
    backgroundColor: '#3b1d2a',
    ambientIntensity: 0.5,
    sunPosition: [12, 2.0, -6],
    sunColor: '#f97316',
    sunIntensity: 2.6,
    lights: [],
    fog: { enabled: true, color: '#452230', near: 12, far: 48 }
  }
}

function createId(prefix = 'obj'): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}`
}

function cloneHistorySnapshot(state: {
  objects: SceneObject[]
  environment: EnvironmentState
  selectedId: string | null
}): HistorySnapshot {
  return structuredClone({
    objects: state.objects,
    environment: state.environment,
    selectedId: state.selectedId
  })
}

const STARTER_OBJECTS: SceneObject[] = [
  {
    id: 'obj_starter_table',
    name: 'Carved Oak Coffee Table',
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    visible: true,
    rootNode: {
      type: 'group',
      name: 'table_assembly',
      children: [
        {
          type: 'csg',
          name: 'hollowed_tabletop',
          position: [0, 0.41, 0],
          material: {
            color: '#9c6b3f',
            roughness: 0.48,
            metalness: 0.04,
            pattern: {
              type: 'wood',
              primaryColor: '#8d5b32',
              secondaryColor: '#5c381c',
              scale: 1.4
            }
          },
          csg: {
            op: 'subtract',
            base: {
              type: 'box',
              params: [1.3, 0.08, 0.75]
            },
            target: {
              type: 'box',
              position: [0, 0.025, 0],
              params: [0.98, 0.05, 0.5]
            }
          }
        },
        {
          type: 'cylinder',
          name: 'leg_fl',
          position: [-0.54, 0.195, 0.28],
          params: [0.026, 0.018, 0.39, 20],
          material: { color: '#3b2414', roughness: 0.45, metalness: 0.08 }
        },
        {
          type: 'cylinder',
          name: 'leg_fr',
          position: [0.54, 0.195, 0.28],
          params: [0.026, 0.018, 0.39, 20],
          material: { color: '#3b2414', roughness: 0.45, metalness: 0.08 }
        },
        {
          type: 'cylinder',
          name: 'leg_bl',
          position: [-0.54, 0.195, -0.28],
          params: [0.026, 0.018, 0.39, 20],
          material: { color: '#3b2414', roughness: 0.45, metalness: 0.08 }
        },
        {
          type: 'cylinder',
          name: 'leg_br',
          position: [0.54, 0.195, -0.28],
          params: [0.026, 0.018, 0.39, 20],
          material: { color: '#3b2414', roughness: 0.45, metalness: 0.08 }
        }
      ]
    }
  },
  {
    id: 'obj_starter_vase',
    name: 'Lathe Glass Vase',
    position: [0.22, 0.415, 0.02],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    visible: true,
    rootNode: {
      type: 'lathe',
      name: 'vase_profile',
      lathe: {
        segments: 40,
        points: [
          [0.0, 0.0],
          [0.065, 0.0],
          [0.095, 0.07],
          [0.09, 0.15],
          [0.045, 0.24],
          [0.058, 0.3],
          [0.05, 0.3],
          [0.038, 0.24],
          [0.078, 0.15],
          [0.082, 0.07],
          [0.055, 0.015],
          [0.0, 0.015]
        ]
      },
      material: {
        color: '#bae6fd',
        roughness: 0.08,
        metalness: 0.0,
        transmission: 0.86,
        ior: 1.52
      }
    }
  }
]

const MAX_HISTORY = 40

interface SceneStore {
  objects: SceneObject[]
  environment: EnvironmentState
  selectedId: string | null
  transformMode: TransformMode
  past: HistorySnapshot[]
  future: HistorySnapshot[]
  boundingBoxes: Record<string, BoundingBoxSummary>

  backendStatus: GpuBackendStatus
  backendError?: string
  visionCritiquePasses: VisionCritiquePasses
  chatMessages: ChatMessage[]
  isGenerating: boolean
  activeRequestId: string | null
  rateLimitSeconds: number

  setBackendStatus: (status: GpuBackendStatus, error?: string) => void
  setVisionCritiquePasses: (passes: VisionCritiquePasses) => void
  selectObject: (id: string | null) => void
  setTransformMode: (mode: TransformMode) => void
  setObjectBoundingBox: (id: string, box: BoundingBoxSummary) => void

  pushHistorySnapshot: (snapshot?: HistorySnapshot) => void
  captureSnapshot: () => HistorySnapshot
  commitTransaction: (before: HistorySnapshot) => void
  undo: () => void
  redo: () => void

  updateObjectTransform: (
    id: string,
    patch: Partial<Pick<SceneObject, 'name' | 'position' | 'rotation' | 'scale' | 'visible'>>,
    recordHistory?: boolean
  ) => void
  toggleObjectVisibility: (id: string) => void
  duplicateObject: (id: string) => void
  deleteObject: (id: string) => void
  importGlbObject: (name: string, fileName: string, dataBase64: string) => void
  clearScene: () => void
  loadSceneDocument: (doc: SceneDocument) => void
  exportSceneDocument: () => SceneDocument

  applyMutations: (mutations: SceneMutation[], recordHistory?: boolean) => string[]
  getSceneSnapshot: (mentionedObjectIds?: string[]) => SceneSnapshot

  addChatMessage: (msg: ChatMessage) => void
  updateChatMessage: (id: string, patch: Partial<ChatMessage>) => void
  setGenerating: (generating: boolean, requestId?: string | null) => void
  setRateLimitSeconds: (seconds: number) => void
}

export const useSceneStore = create<SceneStore>((set, get) => ({
  objects: STARTER_OBJECTS,
  environment: structuredClone(ENVIRONMENT_PRESETS.studio),
  selectedId: null,
  transformMode: 'translate',
  past: [],
  future: [],
  boundingBoxes: {},

  backendStatus: 'initializing',
  backendError: undefined,
  visionCritiquePasses: 1,
  chatMessages: [],
  isGenerating: false,
  activeRequestId: null,
  rateLimitSeconds: 0,

  setBackendStatus: (status, error) => set({ backendStatus: status, backendError: error }),
  setVisionCritiquePasses: (passes) => set({ visionCritiquePasses: passes }),
  selectObject: (id) => set({ selectedId: id }),
  setTransformMode: (mode) => set({ transformMode: mode }),

  setObjectBoundingBox: (id, box) =>
    set((state) => ({
      boundingBoxes: { ...state.boundingBoxes, [id]: box }
    })),

  captureSnapshot: () => cloneHistorySnapshot(get()),

  pushHistorySnapshot: (snapshot) =>
    set((state) => {
      const snap = snapshot ?? cloneHistorySnapshot(state)
      const nextPast = [...state.past, snap].slice(-MAX_HISTORY)
      return { past: nextPast, future: [] }
    }),

  commitTransaction: (before) =>
    set((state) => {
      const current = cloneHistorySnapshot(state)
      if (JSON.stringify(before) === JSON.stringify(current)) {
        return state
      }
      const nextPast = [...state.past, before].slice(-MAX_HISTORY)
      return { past: nextPast, future: [] }
    }),

  undo: () =>
    set((state) => {
      if (state.past.length === 0) return state
      const previous = state.past[state.past.length - 1]
      const current = cloneHistorySnapshot(state)
      return {
        objects: previous.objects,
        environment: previous.environment,
        selectedId: previous.selectedId,
        past: state.past.slice(0, -1),
        future: [current, ...state.future].slice(0, MAX_HISTORY)
      }
    }),

  redo: () =>
    set((state) => {
      if (state.future.length === 0) return state
      const next = state.future[0]
      const current = cloneHistorySnapshot(state)
      return {
        objects: next.objects,
        environment: next.environment,
        selectedId: next.selectedId,
        past: [...state.past, current].slice(-MAX_HISTORY),
        future: state.future.slice(1)
      }
    }),

  updateObjectTransform: (id, patch, recordHistory = true) => {
    if (recordHistory) get().pushHistorySnapshot()
    set((state) => ({
      objects: state.objects.map((obj) => (obj.id === id ? { ...obj, ...patch } : obj))
    }))
  },

  toggleObjectVisibility: (id) => {
    get().pushHistorySnapshot()
    set((state) => ({
      objects: state.objects.map((obj) =>
        obj.id === id ? { ...obj, visible: !obj.visible } : obj
      )
    }))
  },

  duplicateObject: (id) => {
    const state = get()
    const source = state.objects.find((obj) => obj.id === id)
    if (!source) return

    get().pushHistorySnapshot()

    const baseName = source.name.replace(/\s+\(\d+\)$/, '')
    const existingNames = new Set(state.objects.map((o) => o.name))
    let suffix = 2
    let candidateName = `${baseName} (${suffix})`
    while (existingNames.has(candidateName)) {
      suffix += 1
      candidateName = `${baseName} (${suffix})`
    }

    const cloned = structuredClone(source)
    const duplicate: SceneObject = {
      ...cloned,
      id: createId(source.importedGlb ? 'glb' : 'obj'),
      name: candidateName,
      position: [
        Number((source.position[0] + 0.25).toFixed(3)),
        source.position[1],
        source.position[2]
      ]
    }

    set((prev) => ({
      objects: [...prev.objects, duplicate],
      selectedId: duplicate.id
    }))
  },

  deleteObject: (id) => {
    get().pushHistorySnapshot()
    set((state) => {
      const nextBoxes = { ...state.boundingBoxes }
      delete nextBoxes[id]
      return {
        objects: state.objects.filter((obj) => obj.id !== id),
        selectedId: state.selectedId === id ? null : state.selectedId,
        boundingBoxes: nextBoxes
      }
    })
  },

  importGlbObject: (name, fileName, dataBase64) => {
    get().pushHistorySnapshot()
    const newObj: SceneObject = {
      id: createId('glb'),
      name,
      importedGlb: { fileName, dataBase64 },
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      visible: true
    }
    set((state) => ({
      objects: [...state.objects, newObj],
      selectedId: newObj.id
    }))
  },

  clearScene: () => {
    get().pushHistorySnapshot()
    set({
      objects: [],
      selectedId: null,
      boundingBoxes: {}
    })
  },

  loadSceneDocument: (doc) => {
    get().pushHistorySnapshot()
    set({
      objects: structuredClone(doc.objects),
      environment: structuredClone(doc.environment),
      selectedId: null,
      boundingBoxes: {}
    })
  },

  exportSceneDocument: () => {
    const state = get()
    return {
      version: 1,
      objects: structuredClone(state.objects),
      environment: structuredClone(state.environment)
    }
  },

  applyMutations: (mutations, recordHistory = false) => {
    if (mutations.length === 0) return []
    if (recordHistory) get().pushHistorySnapshot()

    const summaries: string[] = []
    set((state) => {
      let nextObjects = [...state.objects]
      let nextEnv = structuredClone(state.environment)
      let nextSelected = state.selectedId
      const nextBoxes = { ...state.boundingBoxes }

      for (const m of mutations) {
        switch (m.type) {
          case 'create_math_object': {
            const newObj: SceneObject = {
              id: createId('obj'),
              name: m.args.name,
              rootNode: m.args.rootNode as GeometryNode,
              position: m.args.position,
              rotation: m.args.rotation ?? [0, 0, 0],
              scale: m.args.scale ?? [1, 1, 1],
              visible: true
            }
            nextObjects.push(newObj)
            nextSelected = newObj.id
            summaries.push(`+ ${newObj.name}`)
            break
          }
          case 'update_object': {
            const target = nextObjects.find((o) => o.id === m.args.id)
            if (target) {
              nextObjects = nextObjects.map((o) =>
                o.id === m.args.id
                  ? {
                      ...o,
                      name: m.args.name ?? o.name,
                      position: m.args.position ?? o.position,
                      rotation: m.args.rotation ?? o.rotation,
                      scale: m.args.scale ?? o.scale,
                      rootNode: m.args.replaceRootNode
                        ? (m.args.replaceRootNode as GeometryNode)
                        : o.rootNode
                    }
                  : o
              )
              summaries.push(`~ ${m.args.name ?? target.name}`)
            }
            break
          }
          case 'delete_object': {
            const target = nextObjects.find((o) => o.id === m.args.id)
            nextObjects = nextObjects.filter((o) => o.id !== m.args.id)
            delete nextBoxes[m.args.id]
            if (nextSelected === m.args.id) nextSelected = null
            summaries.push(`- ${target?.name ?? m.args.id}`)
            break
          }
          case 'set_environment': {
            if (m.args.preset) {
              nextEnv = structuredClone(ENVIRONMENT_PRESETS[m.args.preset])
            }
            if (m.args.backgroundColor !== undefined) nextEnv.backgroundColor = m.args.backgroundColor
            if (m.args.ambientIntensity !== undefined) nextEnv.ambientIntensity = m.args.ambientIntensity
            if (m.args.sunPosition !== undefined) nextEnv.sunPosition = m.args.sunPosition
            if (m.args.sunColor !== undefined) nextEnv.sunColor = m.args.sunColor
            if (m.args.sunIntensity !== undefined) nextEnv.sunIntensity = m.args.sunIntensity
            if (m.args.lights !== undefined) nextEnv.lights = structuredClone(m.args.lights)
            if (m.args.fog !== undefined) {
              nextEnv.fog = {
                enabled: m.args.fog.enabled,
                color: m.args.fog.color ?? nextEnv.fog.color,
                near: m.args.fog.near ?? nextEnv.fog.near,
                far: m.args.fog.far ?? nextEnv.fog.far
              }
            }
            summaries.push(`env: ${nextEnv.preset}`)
            break
          }
          case 'clear_scene': {
            nextObjects = []
            nextSelected = null
            for (const key of Object.keys(nextBoxes)) delete nextBoxes[key]
            summaries.push('cleared scene')
            break
          }
        }
      }

      return {
        objects: nextObjects,
        environment: nextEnv,
        selectedId: nextSelected,
        boundingBoxes: nextBoxes
      }
    })

    return summaries
  },

  getSceneSnapshot: (mentionedObjectIds) => {
    const state = get()
    const mentionedSet = new Set(mentionedObjectIds ?? [])
    return {
      objects: state.objects.map((o) => ({
        id: o.id,
        name: o.name,
        position: o.position,
        rotation: o.rotation,
        scale: o.scale,
        boundingBox: state.boundingBoxes[o.id],
        ...(o.importedGlb ? { isImportedGlb: true } : {}),
        ...(mentionedSet.has(o.id) && o.rootNode ? { rootNode: o.rootNode } : {})
      })),
      environment: state.environment
    }
  },

  addChatMessage: (msg) =>
    set((state) => ({ chatMessages: [...state.chatMessages, msg] })),

  updateChatMessage: (id, patch) =>
    set((state) => ({
      chatMessages: state.chatMessages.map((m) => (m.id === id ? { ...m, ...patch } : m))
    })),

  setGenerating: (generating, requestId = null) =>
    set({ isGenerating: generating, activeRequestId: requestId }),

  setRateLimitSeconds: (seconds) => set({ rateLimitSeconds: Math.max(0, seconds) })
}))

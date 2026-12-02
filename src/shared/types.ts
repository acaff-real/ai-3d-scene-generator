export type Vec2 = [number, number]
export type Vec3 = [number, number, number]

export type MaterialPatternType =
  | 'wood'
  | 'marble'
  | 'concrete'
  | 'checker'
  | 'brushed_metal'
  | 'fabric'

export interface MaterialPattern {
  type: MaterialPatternType
  primaryColor: string
  secondaryColor: string
  scale?: number
}

export interface MaterialSpec {
  color: string
  roughness: number
  metalness: number
  transmission?: number
  ior?: number
  emissive?: string
  emissiveIntensity?: number
  pattern?: MaterialPattern
}

export type CsgOperation = 'union' | 'subtract' | 'intersect'

export interface LatheSpec {
  points: Vec2[]
  segments?: number
  phiLength?: number
}

export interface ExtrudeSpec {
  contour: Vec2[]
  holes?: Vec2[][]
  depth: number
  bevelEnabled?: boolean
  bevelThickness?: number
  bevelSize?: number
}

export interface TubeSpec {
  curvePoints: Vec3[]
  tubularSegments?: number
  radius: number
  radialSegments?: number
  closed?: boolean
}

export interface HeightfieldSpec {
  width: number
  depth: number
  segments: number
  amplitude: number
  frequency: number
  seed: number
}

export interface GeometryNodeBase {
  name?: string
  position?: Vec3
  rotation?: Vec3
  scale?: Vec3
  material?: MaterialSpec
}

export interface BoxNode extends GeometryNodeBase {
  type: 'box'
  /** [width, height, depth, widthSegments?, heightSegments?, depthSegments?] */
  params: number[]
}

export interface SphereNode extends GeometryNodeBase {
  type: 'sphere'
  /** [radius, widthSegments?, heightSegments?, phiStart?, phiLength?, thetaStart?, thetaLength?] */
  params: number[]
}

export interface CylinderNode extends GeometryNodeBase {
  type: 'cylinder'
  /** [radiusTop, radiusBottom, height, radialSegments?, heightSegments?] */
  params: number[]
}

export interface ConeNode extends GeometryNodeBase {
  type: 'cone'
  /** [radius, height, radialSegments?, heightSegments?] */
  params: number[]
}

export interface TorusNode extends GeometryNodeBase {
  type: 'torus'
  /** [radius, tube, radialSegments?, tubularSegments?, arc?] */
  params: number[]
}

export interface CapsuleNode extends GeometryNodeBase {
  type: 'capsule'
  /** [radius, length, capSegments?, radialSegments?] */
  params: number[]
}

export interface LatheNode extends GeometryNodeBase {
  type: 'lathe'
  lathe: LatheSpec
}

export interface ExtrudeNode extends GeometryNodeBase {
  type: 'extrude'
  extrude: ExtrudeSpec
}

export interface TubeNode extends GeometryNodeBase {
  type: 'tube'
  tube: TubeSpec
}

export interface HeightfieldNode extends GeometryNodeBase {
  type: 'heightfield'
  heightfield: HeightfieldSpec
}

export interface CsgNode extends GeometryNodeBase {
  type: 'csg'
  csg: {
    op: CsgOperation
    base: GeometryNode
    target: GeometryNode
  }
}

export interface GroupNode extends GeometryNodeBase {
  type: 'group'
  children: GeometryNode[]
}

export type GeometryNode =
  | BoxNode
  | SphereNode
  | CylinderNode
  | ConeNode
  | TorusNode
  | CapsuleNode
  | LatheNode
  | ExtrudeNode
  | TubeNode
  | HeightfieldNode
  | CsgNode
  | GroupNode

export interface ImportedGlbData {
  fileName: string
  dataBase64: string
}

export interface SceneObject {
  id: string
  name: string
  rootNode?: GeometryNode
  importedGlb?: ImportedGlbData
  position: Vec3
  rotation: Vec3
  scale: Vec3
  visible: boolean
}

export type EnvironmentPreset = 'studio' | 'daylight' | 'dusk' | 'night' | 'sunset'

export interface SceneLight {
  id?: string
  type: 'point' | 'spot'
  position: Vec3
  target?: Vec3
  color: string
  /** Physically-based intensity in candela/lumens (use ~15-80 for room point/spot lights with decay=2). */
  intensity: number
  distance?: number
  angle?: number
  penumbra?: number
  castShadow?: boolean
}

export interface EnvironmentState {
  preset: EnvironmentPreset
  backgroundColor: string
  ambientIntensity: number
  sunPosition: Vec3
  sunColor: string
  sunIntensity: number
  lights: SceneLight[]
  fog: {
    enabled: boolean
    color: string
    near: number
    far: number
  }
}

export interface SceneDocument {
  version: 1
  objects: SceneObject[]
  environment: EnvironmentState
}

export interface SceneObjectSnapshot {
  id: string
  name: string
  position: Vec3
  rotation: Vec3
  scale: Vec3
  boundingBox?: {
    min: Vec3
    max: Vec3
    size: Vec3
  }
  isImportedGlb?: boolean
  /** Populated only for explicitly @mentioned objects so Gemini can inspect/modify their geometry cleanly. */
  rootNode?: GeometryNode
}

export interface SceneSnapshot {
  objects: SceneObjectSnapshot[]
  environment: EnvironmentState
}

export type GeminiModelId =
  | 'gemini-3.5-flash-lite'
  | 'gemini-3.8-flash'
  | 'gemini-3.1-pro-preview'
  | 'gemini-4-argon'

export const AVAILABLE_MODELS: { id: GeminiModelId; label: string; description: string }[] = [
  {
    id: 'gemini-3.8-flash',
    label: 'Gemini 3.8 Flash (Default)',
    description: 'Fast multimodal reasoning, free-tier compatible'
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash Lite',
    description: 'Lowest latency & quota usage for simple edits'
  },
  {
    id: 'gemini-3.1-pro-preview',
    label: 'Gemini 3.1 Pro Preview',
    description: 'Strong spatial & multi-part CSG reasoning'
  },
  {
    id: 'gemini-4-argon',
    label: 'Gemini 4 Argon',
    description: 'Highest precision geometry & critique reasoning'
  }
]

export const DEFAULT_GEMINI_MODEL: GeminiModelId = 'gemini-3.8-flash'

export type VisionCritiquePasses = 0 | 1 | 2

export type SceneMutation =
  | {
      type: 'create_math_object'
      args: {
        name: string
        rootNode: GeometryNode
        position: Vec3
        rotation?: Vec3
        scale?: Vec3
      }
    }
  | {
      type: 'update_object'
      args: {
        id: string
        name?: string
        position?: Vec3
        rotation?: Vec3
        scale?: Vec3
        replaceRootNode?: GeometryNode
      }
    }
  | {
      type: 'delete_object'
      args: {
        id: string
      }
    }
  | {
      type: 'set_environment'
      args: {
        preset?: EnvironmentPreset
        backgroundColor?: string
        ambientIntensity?: number
        sunPosition?: Vec3
        sunColor?: string
        sunIntensity?: number
        lights?: SceneLight[]
        fog?: {
          enabled: boolean
          color?: string
          near?: number
          far?: number
        }
      }
    }
  | {
      type: 'clear_scene'
      args: Record<string, never>
    }

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'system'
  text: string
  timestamp: number
  mutationsSummary?: string[]
  critiqueThumbnail?: string
  critiquePassCount?: number
  error?: string
  rateLimitRetrySeconds?: number
}

export interface AiTurnResponse {
  ok: boolean
  requestId: string
  text: string
  mutations: SceneMutation[]
  affectedObjectNames: string[]
  needsCritique?: boolean
  error?: string
  aborted?: boolean
  rateLimitRetrySeconds?: number
}

export interface ApiKeyStatus {
  configured: boolean
  model: GeminiModelId
  encryptionAvailable: boolean
  warning?: string
}

export interface ElectronApiBridge {
  apiKey: {
    getStatus: () => Promise<ApiKeyStatus>
    save: (key: string, model: GeminiModelId) => Promise<{ ok: boolean; error?: string }>
    setModel: (model: GeminiModelId) => Promise<{ ok: boolean; error?: string }>
    clear: () => Promise<void>
  }
  ai: {
    runPrompt: (payload: {
      requestId: string
      message: string
      sceneSnapshot: SceneSnapshot
      history: Pick<ChatMessage, 'role' | 'text'>[]
      enableVisionCritique: boolean
      mentionedObjectIds?: string[]
    }) => Promise<AiTurnResponse>
    sendCritiqueFrame: (payload: {
      requestId: string
      compositeImageBase64: string
      sceneSnapshot: SceneSnapshot
      passNumber: number
      maxPasses: number
    }) => Promise<AiTurnResponse>
    abort: (requestId: string) => Promise<void>
  }
  scene: {
    saveJson: (data: string) => Promise<{
      ok: boolean
      filePath?: string
      canceled?: boolean
      error?: string
    }>
    loadJson: () => Promise<{
      ok: boolean
      data?: string
      filePath?: string
      canceled?: boolean
      error?: string
    }>
    exportGlb: (
      buffer: ArrayBuffer,
      suggestedName?: string
    ) => Promise<{
      ok: boolean
      filePath?: string
      canceled?: boolean
      error?: string
    }>
    importGlb: () => Promise<{
      ok: boolean
      buffer?: ArrayBuffer
      fileName?: string
      filePath?: string
      canceled?: boolean
      error?: string
    }>
  }
}

import type { Group, Scene, WebGPURenderer } from 'three/webgpu'

/**
 * Runtime registry connecting Zustand SceneObject IDs and the active WebGPURenderer/Scene
 * to ProceduralMesh, CaptureRig, TransformControls, and GLBExporter.
 */
class SceneRuntimeRegistry {
  private objectGroups = new Map<string, Group>()
  private renderer: WebGPURenderer | null = null
  private scene: Scene | null = null

  registerObjectGroup(id: string, group: Group): void {
    this.objectGroups.set(id, group)
  }

  unregisterObjectGroup(id: string): void {
    this.objectGroups.delete(id)
  }

  getObjectGroup(id: string): Group | undefined {
    return this.objectGroups.get(id)
  }

  getAllObjectGroups(): Group[] {
    return Array.from(this.objectGroups.values())
  }

  setRendererContext(renderer: WebGPURenderer, scene: Scene): void {
    this.renderer = renderer
    this.scene = scene
  }

  getRendererContext(): { renderer: WebGPURenderer; scene: Scene } | null {
    if (!this.renderer || !this.scene) return null
    return { renderer: this.renderer, scene: this.scene }
  }
}

export const sceneRegistry = new SceneRuntimeRegistry()

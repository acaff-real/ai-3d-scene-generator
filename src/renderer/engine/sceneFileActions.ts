import { Group } from 'three/webgpu'
import { sceneDocumentSchema } from '@shared/schemas'
import { exportObjectToGlbBuffer } from './glbExporter'
import { arrayBufferToBase64 } from './glbImporter'
import { sceneRegistry } from './sceneRegistry'
import { useSceneStore } from '@renderer/store/useSceneStore'

export async function saveSceneJsonAction(): Promise<string | null> {
  const doc = useSceneStore.getState().exportSceneDocument()
  const res = await window.api.scene.saveJson(JSON.stringify(doc, null, 2))
  if (res.ok) return 'Scene JSON saved.'
  if (!res.canceled && res.error) return `Save failed: ${res.error}`
  return null
}

export async function loadSceneJsonAction(): Promise<string | null> {
  const res = await window.api.scene.loadJson()
  if (!res.ok || !res.data) {
    if (!res.canceled && res.error) return `Load failed: ${res.error}`
    return null
  }
  try {
    const parsed = sceneDocumentSchema.safeParse(JSON.parse(res.data))
    if (!parsed.success) return 'Invalid scene JSON format.'
    useSceneStore.getState().loadSceneDocument(parsed.data)
    return 'Scene JSON loaded.'
  } catch {
    return 'Could not parse JSON file.'
  }
}

export async function importGlbAction(): Promise<string | null> {
  const res = await window.api.scene.importGlb()
  if (!res.ok || !res.buffer || !res.fileName) {
    if (!res.canceled && res.error) return `Import failed: ${res.error}`
    return null
  }
  try {
    const dataBase64 = arrayBufferToBase64(res.buffer)
    const displayName = res.fileName.replace(/\.(glb|gltf)$/i, '') || 'Imported Model'
    useSceneStore.getState().importGlbObject(displayName, res.fileName, dataBase64)
    return `Imported ${res.fileName}`
  } catch (err) {
    return `Import error: ${err instanceof Error ? err.message : String(err)}`
  }
}

export async function exportGlbAction(selectedOnly: boolean): Promise<string | null> {
  const state = useSceneStore.getState()
  const selectedObj = state.objects.find((o) => o.id === state.selectedId)

  try {
    let targetName = 'mathcraft-scene.glb'
    const exportGroup = new Group()

    if (selectedOnly) {
      if (!selectedObj) return 'Select an object to export.'
      const grp = sceneRegistry.getObjectGroup(selectedObj.id)
      if (!grp) return 'Selected object is not ready for export.'
      exportGroup.add(grp.clone(true))
      targetName = `${selectedObj.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.glb`
    } else {
      const allGroups = sceneRegistry.getAllObjectGroups()
      if (allGroups.length === 0) return 'Scene has no geometry to export.'
      for (const grp of allGroups) {
        if (grp.visible) exportGroup.add(grp.clone(true))
      }
    }

    const buffer = await exportObjectToGlbBuffer(exportGroup)
    const res = await window.api.scene.exportGlb(buffer, targetName)
    if (res.ok) return `Exported ${targetName}`
    if (!res.canceled && res.error) return `Export failed: ${res.error}`
    return null
  } catch (err) {
    return `Export error: ${err instanceof Error ? err.message : String(err)}`
  }
}

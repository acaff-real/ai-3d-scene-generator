import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type { ThreeEvent } from '@react-three/fiber'
import type { Group } from 'three/webgpu'
import type { SceneObject } from '@shared/types'
import {
  buildProceduralObject,
  disposeObjectResources,
  type BuiltProceduralObject
} from '@renderer/engine/geometryBuilder'
import {
  buildImportedGlbObject,
  disposeImportedGlbResources
} from '@renderer/engine/glbImporter'
import { sceneRegistry } from '@renderer/engine/sceneRegistry'
import { useSceneStore } from '@renderer/store/useSceneStore'

interface ProceduralMeshProps {
  object: SceneObject
}

export const ProceduralMesh = memo(function ProceduralMesh({ object }: ProceduralMeshProps) {
  const groupRef = useRef<Group>(null)
  const selectObject = useSceneStore((s) => s.selectObject)
  const setObjectBoundingBox = useSceneStore((s) => s.setObjectBoundingBox)

  const proceduralBuilt = useMemo(
    () => (object.rootNode ? buildProceduralObject(object.rootNode) : null),
    [object.rootNode]
  )

  const [importedBuilt, setImportedBuilt] = useState<BuiltProceduralObject | null>(null)

  useEffect(() => {
    if (!object.importedGlb) {
      setImportedBuilt(null)
      return
    }

    let cancelled = false
    let loaded: BuiltProceduralObject | null = null

    void buildImportedGlbObject(object.importedGlb.dataBase64)
      .then((res) => {
        if (cancelled) {
          disposeImportedGlbResources(res.root)
          return
        }
        loaded = res
        setImportedBuilt(res)
      })
      .catch((err) => {
        console.error('Failed to parse imported GLB:', err)
      })

    return () => {
      cancelled = true
      if (loaded) {
        disposeImportedGlbResources(loaded.root)
      }
    }
  }, [object.importedGlb])

  const activeBuilt = proceduralBuilt ?? importedBuilt

  useEffect(() => {
    if (activeBuilt) {
      setObjectBoundingBox(object.id, activeBuilt.boundingBox)
    }
  }, [object.id, activeBuilt, setObjectBoundingBox])

  useEffect(() => {
    const grp = groupRef.current
    if (grp && activeBuilt) {
      grp.userData.isSceneObjectRoot = true
      grp.userData.objectId = object.id
      grp.userData.objectName = object.name
      sceneRegistry.registerObjectGroup(object.id, grp)
    }
    return () => {
      sceneRegistry.unregisterObjectGroup(object.id)
      if (proceduralBuilt) {
        disposeObjectResources(proceduralBuilt.root)
      }
    }
  }, [object.id, object.name, activeBuilt, proceduralBuilt])

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation()
    selectObject(object.id)
  }

  if (!activeBuilt) return null

  return (
    <group
      ref={groupRef}
      name={object.name}
      position={object.position}
      rotation={object.rotation}
      scale={object.scale}
      visible={object.visible}
      onClick={handleClick}
    >
      <primitive object={activeBuilt.root} />
    </group>
  )
})

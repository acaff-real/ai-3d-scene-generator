import {
  Group,
  Material,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D
} from 'three/webgpu'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import type { BuiltNodeMaterial } from './materialBuilder'

/**
 * Converts a WebGPU NodeMaterial into a glTF-exportable standard/physical material
 * because GLTFExporter checks isMeshStandardMaterial / isMeshPhysicalMaterial.
 */
function cloneMaterialForGltf(src: BuiltNodeMaterial): Material {
  const anySrc = src as unknown as {
    color?: MeshStandardMaterial['color']
    roughness?: number
    metalness?: number
    emissive?: MeshStandardMaterial['emissive']
    emissiveIntensity?: number
    map?: MeshStandardMaterial['map']
    normalMap?: MeshStandardMaterial['normalMap']
    roughnessMap?: MeshStandardMaterial['roughnessMap']
    metalnessMap?: MeshStandardMaterial['metalnessMap']
    emissiveMap?: MeshStandardMaterial['emissiveMap']
    aoMap?: MeshStandardMaterial['aoMap']
    bumpMap?: MeshStandardMaterial['bumpMap']
    bumpScale?: number
    alphaMap?: MeshStandardMaterial['alphaMap']
    alphaTest?: number
    side?: MeshStandardMaterial['side']
    transmission?: number
    ior?: number
    transparent?: boolean
    opacity?: number
  }

  const hasTransmission = (anySrc.transmission ?? 0) > 0
  const baseProps = {
    color: anySrc.color,
    roughness: anySrc.roughness ?? 0.5,
    metalness: anySrc.metalness ?? 0,
    emissive: anySrc.emissive,
    emissiveIntensity: anySrc.emissiveIntensity ?? 0,
    map: anySrc.map ?? null,
    normalMap: anySrc.normalMap ?? null,
    roughnessMap: anySrc.roughnessMap ?? null,
    metalnessMap: anySrc.metalnessMap ?? null,
    emissiveMap: anySrc.emissiveMap ?? null,
    aoMap: anySrc.aoMap ?? null,
    bumpMap: anySrc.bumpMap ?? null,
    bumpScale: anySrc.bumpScale ?? 0,
    alphaMap: anySrc.alphaMap ?? null,
    alphaTest: anySrc.alphaTest ?? 0,
    opacity: anySrc.opacity ?? 1,
    side: anySrc.side
  }

  if (hasTransmission) {
    return new MeshPhysicalMaterial({
      ...baseProps,
      transmission: anySrc.transmission ?? 0,
      ior: anySrc.ior ?? 1.5,
      transparent: anySrc.transparent ?? true
    })
  }

  return new MeshStandardMaterial({
    ...baseProps,
    transparent: anySrc.transparent ?? false
  })
}

export async function exportObjectToGlbBuffer(target: Object3D): Promise<ArrayBuffer> {
  const exportRoot = new Group()
  exportRoot.name = target.name || 'MathCraftScene'
  const tempMaterials: Material[] = []

  const cloneTree = target.clone(true)
  cloneTree.traverse((obj) => {
    if (obj instanceof Mesh) {
      if (Array.isArray(obj.material)) {
        obj.material = obj.material.map((m) => {
          const converted = cloneMaterialForGltf(m as BuiltNodeMaterial)
          tempMaterials.push(converted)
          return converted
        })
      } else if (obj.material) {
        const converted = cloneMaterialForGltf(obj.material as BuiltNodeMaterial)
        tempMaterials.push(converted)
        obj.material = converted
      }
    }
  })

  exportRoot.add(cloneTree)
  exportRoot.updateMatrixWorld(true)

  try {
    const exporter = new GLTFExporter()
    const result = await exporter.parseAsync(exportRoot, {
      binary: true,
      onlyVisible: true
    })
    if (result instanceof ArrayBuffer) {
      return result
    }
    const json = JSON.stringify(result)
    return new TextEncoder().encode(json).buffer
  } finally {
    for (const m of tempMaterials) {
      m.dispose()
    }
  }
}

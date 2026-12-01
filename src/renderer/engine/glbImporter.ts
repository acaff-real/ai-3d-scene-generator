import {
  Box3,
  Group,
  Material,
  Mesh,
  MeshPhysicalMaterial,
  MeshPhysicalNodeMaterial,
  MeshStandardMaterial,
  MeshStandardNodeMaterial,
  Texture,
  Vector3
} from 'three/webgpu'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import type { BuiltProceduralObject } from './geometryBuilder'

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  const chunkSize = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize)
    binary += String.fromCharCode(...slice)
  }
  return btoa(binary)
}

export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes.buffer
}

function toWebGPUNodeMaterial(src: Material): Material {
  const std = src as MeshStandardMaterial & Partial<MeshPhysicalMaterial>
  const isPhysical = (std as { isMeshPhysicalMaterial?: boolean }).isMeshPhysicalMaterial

  const common = {
    name: src.name,
    color: std.color ? std.color.clone() : undefined,
    roughness: std.roughness ?? 0.6,
    metalness: std.metalness ?? 0.0,
    emissive: std.emissive ? std.emissive.clone() : undefined,
    emissiveIntensity: std.emissiveIntensity ?? 1,
    map: std.map ?? null,
    normalMap: std.normalMap ?? null,
    normalScale: std.normalScale ? std.normalScale.clone() : undefined,
    roughnessMap: std.roughnessMap ?? null,
    metalnessMap: std.metalnessMap ?? null,
    emissiveMap: std.emissiveMap ?? null,
    aoMap: std.aoMap ?? null,
    aoMapIntensity: std.aoMapIntensity ?? 1,
    bumpMap: std.bumpMap ?? null,
    bumpScale: std.bumpScale ?? 1,
    alphaMap: std.alphaMap ?? null,
    alphaTest: std.alphaTest ?? 0,
    transparent: std.transparent ?? false,
    opacity: std.opacity ?? 1,
    side: std.side
  }

  const nodeMat = isPhysical
    ? new MeshPhysicalNodeMaterial({
        ...common,
        transmission: std.transmission ?? 0,
        ior: std.ior ?? 1.5,
        thickness: std.thickness ?? 0,
        clearcoat: std.clearcoat ?? 0,
        clearcoatRoughness: std.clearcoatRoughness ?? 0
      })
    : new MeshStandardNodeMaterial(common)

  src.dispose()
  return nodeMat
}

function disposeMaterialAndTextures(mat: Material): void {
  const record = mat as unknown as Record<string, unknown>
  const texKeys = [
    'map',
    'normalMap',
    'roughnessMap',
    'metalnessMap',
    'emissiveMap',
    'aoMap',
    'bumpMap',
    'alphaMap'
  ]
  for (const k of texKeys) {
    const val = record[k]
    if (val instanceof Texture) {
      val.dispose()
    }
  }
  mat.dispose()
}

export async function buildImportedGlbObject(dataBase64: string): Promise<BuiltProceduralObject> {
  const loader = new GLTFLoader()
  loader.setMeshoptDecoder(MeshoptDecoder)

  const buffer = base64ToArrayBuffer(dataBase64)
  const gltf = await loader.parseAsync(buffer, '')

  const outer = new Group()
  const inner = new Group()
  const loadedScene = gltf.scene

  loadedScene.traverse((child) => {
    if (child instanceof Mesh) {
      child.castShadow = true
      child.receiveShadow = true
      if (Array.isArray(child.material)) {
        child.material = child.material.map((m) => toWebGPUNodeMaterial(m))
      } else if (child.material) {
        child.material = toWebGPUNodeMaterial(child.material)
      }
    }
  })

  inner.add(loadedScene)
  outer.add(inner)

  outer.updateMatrixWorld(true)
  const box = new Box3().setFromObject(inner)

  let localMinY = 0
  if (!box.isEmpty() && Number.isFinite(box.min.y)) {
    localMinY = box.min.y
    inner.position.y -= box.min.y
  }

  outer.updateMatrixWorld(true)
  const groundedBox = new Box3().setFromObject(outer)
  const size = new Vector3()
  if (!groundedBox.isEmpty()) {
    groundedBox.getSize(size)
  }

  return {
    root: outer,
    localMinY,
    boundingBox: {
      min: [
        Number(groundedBox.min.x.toFixed(3)),
        Number(groundedBox.min.y.toFixed(3)),
        Number(groundedBox.min.z.toFixed(3))
      ],
      max: [
        Number(groundedBox.max.x.toFixed(3)),
        Number(groundedBox.max.y.toFixed(3)),
        Number(groundedBox.max.z.toFixed(3))
      ],
      size: [
        Number(size.x.toFixed(3)),
        Number(size.y.toFixed(3)),
        Number(size.z.toFixed(3))
      ]
    }
  }
}

export function disposeImportedGlbResources(root: Group): void {
  root.traverse((child) => {
    if (child instanceof Mesh) {
      if (child.geometry) {
        child.geometry.dispose()
      }
      if (Array.isArray(child.material)) {
        for (const m of child.material) {
          disposeMaterialAndTextures(m)
        }
      } else if (child.material) {
        disposeMaterialAndTextures(child.material)
      }
    }
  })
}

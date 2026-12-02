import {
  Box3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CapsuleGeometry,
  CatmullRomCurve3,
  ConeGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  LatheGeometry,
  Matrix4,
  Mesh,
  PlaneGeometry,
  PointLight,
  Shape,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3
} from 'three/webgpu'
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { ADDITION, Brush, Evaluator, INTERSECTION, SUBTRACTION } from 'three-bvh-csg'
import type { CsgOperation, GeometryNode, MaterialSpec, Vec3 } from '@shared/types'
import {
  createNodeMaterial,
  releaseNodeMaterial,
  type BuiltNodeMaterial
} from './materialBuilder'

const csgEvaluator = new Evaluator()
csgEvaluator.useGroups = false

function seededNoise2D(x: number, y: number, seed: number): number {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const xf = x - xi
  const yf = y - yi

  const hash2 = (ix: number, iy: number): number => {
    let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)
    n = (n ^ (n >>> 13)) * 1274126177
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295
  }

  const u = xf * xf * (3 - 2 * xf)
  const v = yf * yf * (3 - 2 * yf)
  const a = hash2(xi, yi)
  const b = hash2(xi + 1, yi)
  const c = hash2(xi, yi + 1)
  const d = hash2(xi + 1, yi + 1)

  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

function clampSeg(val: number | undefined, fallback: number, min: number, max: number): number {
  if (val === undefined || !Number.isFinite(val)) return fallback
  return Math.max(min, Math.min(max, Math.round(val)))
}

function buildLeafBufferGeometry(node: GeometryNode): BufferGeometry {
  switch (node.type) {
    case 'box': {
      const [w, h, d, wSegRaw, hSegRaw, dSegRaw] = node.params
      const wSeg = clampSeg(wSegRaw, 1, 1, 64)
      const hSeg = clampSeg(hSegRaw ?? wSegRaw, 1, 1, 64)
      const dSeg = clampSeg(dSegRaw ?? wSegRaw, 1, 1, 64)
      return new BoxGeometry(w, h, d, wSeg, hSeg, dSeg)
    }
    case 'sphere': {
      const [r, wSegRaw, hSegRaw, phiStart = 0, phiLength = Math.PI * 2, thetaStart = 0, thetaLength = Math.PI] =
        node.params
      return new SphereGeometry(
        r,
        clampSeg(wSegRaw, 48, 8, 128),
        clampSeg(hSegRaw, 32, 6, 64),
        phiStart,
        phiLength,
        thetaStart,
        thetaLength
      )
    }
    case 'cylinder': {
      if (node.params.length === 2) {
        const [r, h] = node.params
        return new CylinderGeometry(r, r, h, 40, 1)
      }
      const [rawTop, rawBot, rawH, radialSegRaw, heightSegRaw] = node.params
      let rTop = rawTop
      let rBot = rawBot
      let h = rawH
      // Guard against LLM swapping height into params[1] (box-style [r, height, r] or leg disc)
      const looksLikeBoxOrder = Math.abs(rawTop - rawH) < 1e-5 && rawBot > rawTop * 3.5
      const looksLikeLegDisc =
        /(?:^|[_\s-])(leg|post|pole|pillar|stem|rod)(?:$|[_\s-\d])/i.test(node.name ?? '') &&
        rawBot > rawH * 3
      if (looksLikeBoxOrder || looksLikeLegDisc) {
        rTop = rawTop
        rBot = rawTop
        h = rawBot
      }
      return new CylinderGeometry(
        rTop,
        rBot,
        h,
        clampSeg(radialSegRaw, 40, 3, 128),
        clampSeg(heightSegRaw, 1, 1, 64)
      )
    }
    case 'cone': {
      const [r, h, radialSegRaw, heightSegRaw] = node.params
      return new ConeGeometry(
        r,
        h,
        clampSeg(radialSegRaw, 40, 3, 128),
        clampSeg(heightSegRaw, 1, 1, 64)
      )
    }
    case 'torus': {
      const [r, tube, radialSegRaw, tubularSegRaw, arc = Math.PI * 2] = node.params
      return new TorusGeometry(
        r,
        tube,
        clampSeg(radialSegRaw, 28, 6, 64),
        clampSeg(tubularSegRaw, 64, 8, 128),
        arc
      )
    }
    case 'capsule': {
      const [r, length, capSegRaw, radialSegRaw] = node.params
      return new CapsuleGeometry(
        r,
        length,
        clampSeg(capSegRaw, 12, 2, 32),
        clampSeg(radialSegRaw, 32, 6, 64)
      )
    }
    case 'lathe': {
      const { points, segments, phiLength = Math.PI * 2 } = node.lathe
      const vecs = points.map(([x, y]) => new Vector2(Math.max(0, x), y))
      const geom = new LatheGeometry(vecs, clampSeg(segments, 48, 8, 128), 0, phiLength)
      geom.computeVertexNormals()
      return geom
    }
    case 'extrude': {
      const {
        contour,
        holes,
        depth,
        bevelEnabled = false,
        bevelThickness = 0.01,
        bevelSize = 0.01
      } = node.extrude
      const shape = new Shape(contour.map(([x, y]) => new Vector2(x, y)))
      if (holes) {
        for (const holePts of holes) {
          const hole = new Shape(holePts.map(([x, y]) => new Vector2(x, y)))
          shape.holes.push(hole)
        }
      }
      const geom = new ExtrudeGeometry(shape, {
        depth,
        curveSegments: 24,
        bevelEnabled,
        bevelThickness,
        bevelSize,
        bevelSegments: 4
      })
      geom.computeVertexNormals()
      return geom
    }
    case 'tube': {
      const {
        curvePoints,
        tubularSegments,
        radius,
        radialSegments,
        closed = false
      } = node.tube
      const rawVectors = curvePoints.map(([x, y, z]) => new Vector3(x, y, z))
      const vectors: Vector3[] = []
      for (const v of rawVectors) {
        if (vectors.length === 0 || vectors[vectors.length - 1].distanceToSquared(v) > 1e-8) {
          vectors.push(v)
        }
      }
      if (vectors.length < 2) {
        return new CylinderGeometry(radius, radius, Math.max(0.02, radius * 2), 24)
      }
      const curve = new CatmullRomCurve3(vectors, closed)
      return new TubeGeometry(
        curve,
        clampSeg(tubularSegments, 64, 8, 256),
        radius,
        clampSeg(radialSegments, 20, 6, 64),
        closed
      )
    }
    case 'heightfield': {
      const { width, depth, segments, amplitude, frequency, seed } = node.heightfield
      const geom = new PlaneGeometry(width, depth, segments, segments)
      geom.rotateX(-Math.PI / 2)
      const pos = geom.attributes.position
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i)
        const vz = pos.getZ(i)
        const n1 = seededNoise2D(vx * frequency, vz * frequency, seed)
        const n2 = seededNoise2D(vx * frequency * 2.1, vz * frequency * 2.1, seed + 101) * 0.5
        const h = ((n1 + n2) / 1.5 - 0.5) * 2 * amplitude
        pos.setY(i, h)
      }
      pos.needsUpdate = true
      geom.computeVertexNormals()
      return geom
    }
    default:
      return new BoxGeometry(0.1, 0.1, 0.1)
  }
}

function ensureCsgCompatibleAttributes(geom: BufferGeometry): BufferGeometry {
  if (!geom.attributes.normal) {
    geom.computeVertexNormals()
  }
  if (!geom.attributes.uv) {
    const count = geom.attributes.position.count
    const uvs = new Float32Array(count * 2)
    geom.setAttribute('uv', new BufferAttribute(uvs, 2))
  }
  // Keep only position, normal, uv so mergeGeometries and three-bvh-csg match attributes cleanly
  for (const attrName of Object.keys(geom.attributes)) {
    if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
      geom.deleteAttribute(attrName)
    }
  }
  return geom
}

function getNodeLocalMatrix(node: GeometryNode): Matrix4 {
  const m = new Matrix4()
  const pos = node.position ? new Vector3(...node.position) : new Vector3(0, 0, 0)
  const rot = node.rotation ?? [0, 0, 0]
  const scl = node.scale ? new Vector3(...node.scale) : new Vector3(1, 1, 1)
  const tmpGroup = new Group()
  tmpGroup.position.copy(pos)
  tmpGroup.rotation.set(rot[0], rot[1], rot[2])
  tmpGroup.scale.copy(scl)
  tmpGroup.updateMatrix()
  m.copy(tmpGroup.matrix)
  return m
}

function mapCsgOp(op: CsgOperation) {
  switch (op) {
    case 'union':
      return ADDITION
    case 'subtract':
      return SUBTRACTION
    case 'intersect':
      return INTERSECTION
  }
}

/**
 * Evaluates a GeometryNode (including nested CSG or Group) into a single BufferGeometry
 * in local space, used when a node appears as an operand inside a parent CSG operation.
 */
function buildGeometryForCsgOperand(node: GeometryNode): BufferGeometry {
  let geom: BufferGeometry

  if (node.type === 'csg') {
    geom = evaluateCsgGeometry(node.csg.op, node.csg.base, node.csg.target)
  } else if (node.type === 'group') {
    const childGeoms = node.children.map((child) => {
      const cg = buildGeometryForCsgOperand(child)
      const childMat = getNodeLocalMatrix(child)
      cg.applyMatrix4(childMat)
      return ensureCsgCompatibleAttributes(cg.index ? cg.toNonIndexed() : cg)
    })
    const merged = mergeGeometries(childGeoms, false)
    for (const cg of childGeoms) cg.dispose()
    geom = merged ?? new BoxGeometry(0.1, 0.1, 0.1)
  } else {
    geom = ensureCsgCompatibleAttributes(buildLeafBufferGeometry(node))
  }

  return geom
}

function evaluateCsgGeometry(
  op: CsgOperation,
  baseNode: GeometryNode,
  targetNode: GeometryNode
): BufferGeometry {
  const baseGeom = ensureCsgCompatibleAttributes(buildGeometryForCsgOperand(baseNode))
  const targetGeom = ensureCsgCompatibleAttributes(buildGeometryForCsgOperand(targetNode))

  const brushA = new Brush(baseGeom)
  if (baseNode.position) brushA.position.set(...baseNode.position)
  if (baseNode.rotation) brushA.rotation.set(...baseNode.rotation)
  if (baseNode.scale) brushA.scale.set(...baseNode.scale)
  brushA.updateMatrixWorld(true)

  const brushB = new Brush(targetGeom)
  if (targetNode.position) brushB.position.set(...targetNode.position)
  if (targetNode.rotation) brushB.rotation.set(...targetNode.rotation)
  if (targetNode.scale) brushB.scale.set(...targetNode.scale)
  brushB.updateMatrixWorld(true)

  const resultBrush = csgEvaluator.evaluate(brushA, brushB, mapCsgOp(op))
  const rawResultGeom = resultBrush.geometry
  const resultGeom = toCreasedNormals(rawResultGeom, Math.PI / 4)
  if (resultGeom !== rawResultGeom) {
    rawResultGeom.dispose()
  }

  // Dispose intermediate operand geometries and BVH caches
  baseGeom.dispose()
  targetGeom.dispose()
  brushA.disposeCacheData()
  brushB.disposeCacheData()
  resultBrush.disposeCacheData()

  return resultGeom
}

function applyTransform(obj: Group | Mesh, node: GeometryNode): void {
  if (node.position) obj.position.set(...node.position)
  if (node.rotation) obj.rotation.set(...node.rotation)
  if (node.scale) obj.scale.set(...node.scale)
}

function buildNodeRecursive(
  node: GeometryNode,
  inheritedMaterial?: MaterialSpec
): Group | Mesh {
  const effectiveMaterial = node.material ?? inheritedMaterial

  if (node.type === 'group') {
    const group = new Group()
    group.name = node.name ?? 'group'
    applyTransform(group, node)
    for (const child of node.children) {
      group.add(buildNodeRecursive(child, effectiveMaterial))
    }
    return group
  }

  if (node.type === 'csg') {
    const csgGeom = evaluateCsgGeometry(node.csg.op, node.csg.base, node.csg.target)
    const matSpec = effectiveMaterial ?? node.csg.base.material
    const material = createNodeMaterial(matSpec)
    const mesh = new Mesh(csgGeom, material)
    mesh.name = node.name ?? `csg_${node.csg.op}`
    mesh.castShadow = true
    mesh.receiveShadow = true
    applyTransform(mesh, node)
    return mesh
  }

  const geom = buildLeafBufferGeometry(node)
  const doubleSided = node.type === 'lathe' || node.type === 'heightfield'
  const material = createNodeMaterial(effectiveMaterial, { doubleSided })
  const mesh = new Mesh(geom, material)
  mesh.name = node.name ?? node.type
  mesh.castShadow = true
  mesh.receiveShadow = true
  applyTransform(mesh, node)

  if (
    effectiveMaterial?.emissive &&
    (effectiveMaterial.emissiveIntensity ?? 0) >= 1.2
  ) {
    const light = new PointLight(
      effectiveMaterial.emissive,
      Math.min(45, (effectiveMaterial.emissiveIntensity ?? 1.5) * 8),
      12,
      2
    )
    mesh.add(light)
  }

  return mesh
}

export interface BuiltProceduralObject {
  root: Group
  localMinY: number
  boundingBox: {
    min: Vec3
    max: Vec3
    size: Vec3
  }
}

/**
 * Builds a complete Three.js Group for a SceneObject's rootNode, automatically
 * grounding its local minimum Y bounding box at y = 0.
 */
export function buildProceduralObject(rootNode: GeometryNode): BuiltProceduralObject {
  const outer = new Group()
  const inner = new Group()
  const built = buildNodeRecursive(rootNode)
  inner.add(built)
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

export function disposeObjectResources(root: Group | Mesh): void {
  root.traverse((child) => {
    if (child instanceof Mesh) {
      if (child.geometry) {
        child.geometry.dispose()
      }
      if (Array.isArray(child.material)) {
        for (const m of child.material) {
          releaseNodeMaterial(m as BuiltNodeMaterial)
        }
      } else if (child.material) {
        releaseNodeMaterial(child.material as BuiltNodeMaterial)
      }
    }
  })
}

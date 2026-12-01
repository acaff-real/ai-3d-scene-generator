import { useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, extend, useThree, type Renderer as R3FRenderer } from '@react-three/fiber'
import { OrbitControls, TransformControls } from '@react-three/drei'
import * as THREE from 'three/webgpu'
import {
  Cpu,
  Move,
  Redo2,
  RotateCw,
  Scale,
  Undo2
} from 'lucide-react'
import type { Group } from 'three/webgpu'
import { sceneRegistry } from '@renderer/engine/sceneRegistry'
import { useSceneStore, type HistorySnapshot, type TransformMode } from '@renderer/store/useSceneStore'
import { ProceduralMesh } from './ProceduralMesh'

// Register Three.js WebGPU classes with R3F JSX reconciler
extend(THREE as unknown as Parameters<typeof extend>[0])

function SceneContextRegistrar() {
  const { gl, scene } = useThree()

  useEffect(() => {
    sceneRegistry.setRendererContext(
      gl as unknown as THREE.WebGPURenderer,
      scene as unknown as THREE.Scene
    )
  }, [gl, scene])

  return null
}

function ActiveTransformGizmo() {
  const selectedId = useSceneStore((s) => s.selectedId)
  const objects = useSceneStore((s) => s.objects)
  const transformMode = useSceneStore((s) => s.transformMode)
  const captureSnapshot = useSceneStore((s) => s.captureSnapshot)
  const commitTransaction = useSceneStore((s) => s.commitTransaction)
  const updateObjectTransform = useSceneStore((s) => s.updateObjectTransform)

  const [targetGroup, setTargetGroup] = useState<Group | undefined>(undefined)
  const dragStartSnapshotRef = useRef<HistorySnapshot | null>(null)

  const selectedObj = objects.find((o) => o.id === selectedId && o.visible)

  useEffect(() => {
    if (!selectedObj) {
      setTargetGroup(undefined)
      return
    }
    const raf = requestAnimationFrame(() => {
      setTargetGroup(sceneRegistry.getObjectGroup(selectedObj.id))
    })
    return () => cancelAnimationFrame(raf)
  }, [selectedObj])

  if (!selectedObj || !targetGroup) return null

  const syncGroupTransformToStore = () => {
    updateObjectTransform(
      selectedObj.id,
      {
        position: [
          Number(targetGroup.position.x.toFixed(3)),
          Number(targetGroup.position.y.toFixed(3)),
          Number(targetGroup.position.z.toFixed(3))
        ],
        rotation: [
          Number(targetGroup.rotation.x.toFixed(4)),
          Number(targetGroup.rotation.y.toFixed(4)),
          Number(targetGroup.rotation.z.toFixed(4))
        ],
        scale: [
          Number(targetGroup.scale.x.toFixed(3)),
          Number(targetGroup.scale.y.toFixed(3)),
          Number(targetGroup.scale.z.toFixed(3))
        ]
      },
      false
    )
  }

  return (
    <TransformControls
      object={targetGroup}
      mode={transformMode}
      onMouseDown={() => {
        dragStartSnapshotRef.current = captureSnapshot()
      }}
      onObjectChange={syncGroupTransformToStore}
      onMouseUp={() => {
        syncGroupTransformToStore()
        if (dragStartSnapshotRef.current) {
          commitTransaction(dragStartSnapshotRef.current)
          dragStartSnapshotRef.current = null
        }
      }}
    />
  )
}

function SceneStage() {
  const objects = useSceneStore((s) => s.objects)
  const environment = useSceneStore((s) => s.environment)

  const floorMaterial = useMemo(
    () =>
      new THREE.MeshStandardNodeMaterial({
        color: '#111318',
        roughness: 0.92,
        metalness: 0.0
      }),
    []
  )

  useEffect(() => {
    return () => {
      floorMaterial.dispose()
    }
  }, [floorMaterial])

  return (
    <>
      <SceneContextRegistrar />
      <color attach="background" args={[environment.backgroundColor]} />
      {environment.fog.enabled && (
        <fog
          attach="fog"
          args={[environment.fog.color, environment.fog.near, environment.fog.far]}
        />
      )}

      <ambientLight intensity={environment.ambientIntensity} />
      <hemisphereLight args={['#e2e8f0', '#27272a', 0.45]} />
      <directionalLight
        position={environment.sunPosition}
        color={environment.sunColor}
        intensity={environment.sunIntensity}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-near={0.5}
        shadow-camera-far={40}
        shadow-camera-left={-8}
        shadow-camera-right={8}
        shadow-camera-top={8}
        shadow-camera-bottom={-8}
      />

      <gridHelper args={[24, 24, '#3f3f46', '#1f1f24']} position={[0, 0.001, 0]} />
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, -0.002, 0]}
        receiveShadow
        material={floorMaterial}
      >
        <planeGeometry args={[60, 60]} />
      </mesh>

      {objects.map((obj) => (
        <ProceduralMesh key={obj.id} object={obj} />
      ))}

      <ActiveTransformGizmo />
      <OrbitControls makeDefault enableDamping dampingFactor={0.08} maxPolarAngle={Math.PI / 2 - 0.02} />
    </>
  )
}

export function Viewport3D() {
  const backendStatus = useSceneStore((s) => s.backendStatus)
  const backendError = useSceneStore((s) => s.backendError)
  const setBackendStatus = useSceneStore((s) => s.setBackendStatus)
  const selectObject = useSceneStore((s) => s.selectObject)
  const transformMode = useSceneStore((s) => s.transformMode)
  const setTransformMode = useSceneStore((s) => s.setTransformMode)
  const undo = useSceneStore((s) => s.undo)
  const redo = useSceneStore((s) => s.redo)
  const canUndo = useSceneStore((s) => s.past.length > 0)
  const canRedo = useSceneStore((s) => s.future.length > 0)

  const badgeConfig = {
    initializing: {
      label: 'Initializing Renderer...',
      classes: 'bg-zinc-800/90 text-zinc-300 border-zinc-700'
    },
    webgpu: {
      label: 'WebGPU Active',
      classes: 'bg-emerald-950/85 text-emerald-300 border-emerald-700/70'
    },
    webgl2: {
      label: 'WebGL 2 Fallback',
      classes: 'bg-amber-950/85 text-amber-300 border-amber-700/70'
    },
    error: {
      label: 'Renderer Error',
      classes: 'bg-red-950/90 text-red-300 border-red-700/70'
    }
  }[backendStatus]

  const modeButtons: { mode: TransformMode; label: string; keyHint: string; icon: typeof Move }[] = [
    { mode: 'translate', label: 'Move', keyHint: 'G', icon: Move },
    { mode: 'rotate', label: 'Rotate', keyHint: 'R', icon: RotateCw },
    { mode: 'scale', label: 'Scale', keyHint: 'S', icon: Scale }
  ]

  return (
    <div className="relative w-full h-full bg-zinc-950">
      <Canvas
        shadows
        dpr={[1, 2]}
        camera={{ position: [2.6, 1.9, 3.1], fov: 45, near: 0.05, far: 250 }}
        onPointerMissed={() => selectObject(null)}
        gl={async (defaultProps) => {
          try {
            const renderer = new THREE.WebGPURenderer({
              canvas: defaultProps.canvas as HTMLCanvasElement,
              antialias: true
            })
            await renderer.init()
            const isWebGPU = Boolean(
              (renderer.backend as unknown as { isWebGPUBackend?: boolean })?.isWebGPUBackend
            )
            setBackendStatus(isWebGPU ? 'webgpu' : 'webgl2')
            // R3F's GLProps expects WebGLRenderer-typed Renderer; WebGPURenderer implements the runtime contract.
            return renderer as unknown as R3FRenderer
          } catch (err) {
            setBackendStatus('error', err instanceof Error ? err.message : String(err))
            throw err
          }
        }}
      >
        <SceneStage />
      </Canvas>

      {/* Viewport HUD: Backend Badge + Transform Tools */}
      <div className="pointer-events-none absolute top-3 left-3 right-3 flex items-center justify-between gap-2">
        <div
          className={`pointer-events-auto inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-medium backdrop-blur-md ${badgeConfig.classes}`}
          title={backendError ?? 'Active Three.js GPU backend'}
        >
          <Cpu className="w-3.5 h-3.5" />
          <span>{badgeConfig.label}</span>
        </div>

        <div className="pointer-events-auto flex items-center gap-1 bg-zinc-900/85 border border-zinc-800 rounded-lg p-1 backdrop-blur-md">
          {modeButtons.map(({ mode, label, keyHint, icon: Icon }) => (
            <button
              key={mode}
              type="button"
              onClick={() => setTransformMode(mode)}
              title={`${label} (${keyHint})`}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                transformMode === mode
                  ? 'bg-indigo-600 text-white'
                  : 'text-zinc-300 hover:bg-zinc-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </button>
          ))}

          <div className="w-px h-4 bg-zinc-700 mx-1" />

          <button
            type="button"
            onClick={undo}
            disabled={!canUndo}
            title="Undo (Ctrl+Z)"
            className="p-1.5 rounded text-zinc-300 hover:bg-zinc-800 disabled:opacity-35 disabled:pointer-events-none"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={redo}
            disabled={!canRedo}
            title="Redo (Ctrl+Y)"
            className="p-1.5 rounded text-zinc-300 hover:bg-zinc-800 disabled:opacity-35 disabled:pointer-events-none"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Bottom Viewport Hint */}
      <div className="pointer-events-none absolute bottom-3 left-3 text-[11px] text-zinc-400 bg-zinc-950/70 border border-zinc-800/80 px-2.5 py-1 rounded-md backdrop-blur-sm">
        Click object to select • Drag: Orbit • Scroll: Zoom • G/R/S: Gizmo • Del: Remove
      </div>
    </div>
  )
}

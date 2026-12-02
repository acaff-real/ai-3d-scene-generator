import { useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, extend, useThree, type Renderer as R3FRenderer } from '@react-three/fiber'
import { OrbitControls, TransformControls } from '@react-three/drei'
import * as THREE from 'three/webgpu'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import {
  Cpu,
  Move,
  Redo2,
  RotateCw,
  Scale,
  Undo2
} from 'lucide-react'
import type { Group, Object3D, SpotLight } from 'three/webgpu'
import type { SceneLight } from '@shared/types'
import { sceneRegistry } from '@renderer/engine/sceneRegistry'
import { useSceneStore, type HistorySnapshot, type TransformMode } from '@renderer/store/useSceneStore'
import { ProceduralMesh } from './ProceduralMesh'

// Register Three.js WebGPU classes with R3F JSX reconciler
extend(THREE as unknown as Parameters<typeof extend>[0])

function SceneContextRegistrar() {
  const { gl, scene } = useThree()
  const ambientIntensity = useSceneStore((s) => s.environment.ambientIntensity)

  useEffect(() => {
    const renderer = gl as unknown as THREE.WebGPURenderer
    const threeScene = scene as unknown as THREE.Scene
    sceneRegistry.setRendererContext(renderer, threeScene)

    // Generate studio IBL environment map so metallic and curved PBR materials have realistic reflections
    let pmrem: THREE.PMREMGenerator | null = null
    let envTarget: THREE.RenderTarget | null = null
    let roomEnv: RoomEnvironment | null = null
    try {
      pmrem = new THREE.PMREMGenerator(renderer)
      roomEnv = new RoomEnvironment()
      envTarget = pmrem.fromScene(roomEnv as unknown as THREE.Scene, 0.04)
      threeScene.environment = envTarget.texture
    } catch (err) {
      console.warn('PMREM environment generation skipped:', err)
    } finally {
      roomEnv?.dispose()
    }

    return () => {
      threeScene.environment = null
      envTarget?.dispose()
      pmrem?.dispose()
    }
  }, [gl, scene])

  useEffect(() => {
    const threeScene = scene as unknown as THREE.Scene
    threeScene.environmentIntensity = Math.max(0.25, Math.min(1.15, ambientIntensity))
  }, [scene, ambientIntensity])

  return null
}

function SceneSpotLight({ light }: { light: SceneLight }) {
  const spotRef = useRef<SpotLight>(null)
  const targetObj = useMemo<Object3D>(() => new THREE.Object3D(), [])

  useEffect(() => {
    const [tx, ty, tz] = light.target ?? [0, 0, 0]
    targetObj.position.set(tx, ty, tz)
    targetObj.updateMatrixWorld()
    if (spotRef.current) {
      spotRef.current.target = targetObj
    }
  }, [light.target, targetObj])

  return (
    <>
      <primitive object={targetObj} />
      <spotLight
        ref={spotRef}
        position={light.position}
        color={light.color}
        intensity={light.intensity}
        distance={light.distance ?? 20}
        angle={light.angle ?? Math.PI / 5}
        penumbra={light.penumbra ?? 0.45}
        decay={2}
        castShadow={light.castShadow ?? false}
        shadow-bias={-0.0004}
        shadow-normalBias={0.02}
      />
    </>
  )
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
        color: '#1e2127',
        roughness: 0.94,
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
        shadow-bias={-0.0004}
        shadow-normalBias={0.02}
      />

      {environment.lights.map((light, idx) =>
        light.type === 'spot' ? (
          <SceneSpotLight key={light.id ?? `spot_${idx}`} light={light} />
        ) : (
          <pointLight
            key={light.id ?? `point_${idx}`}
            position={light.position}
            color={light.color}
            intensity={light.intensity}
            distance={light.distance ?? 16}
            decay={2}
            castShadow={light.castShadow ?? false}
            shadow-bias={-0.0004}
            shadow-normalBias={0.02}
          />
        )
      )}

      <gridHelper args={[24, 24, '#3d424d', '#2b2f37']} position={[0, 0.001, 0]} />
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
      label: 'GPU: INIT',
      classes: 'bg-[#181a1e] text-[#9aa1ad] border-[#2e333c]'
    },
    webgpu: {
      label: 'GPU: WEBGPU',
      classes: 'bg-[#181a1e] text-[#34d399] border-[#2e333c]'
    },
    webgl2: {
      label: 'GPU: WEBGL2',
      classes: 'bg-[#181a1e] text-[#fbbf24] border-[#2e333c]'
    },
    error: {
      label: 'GPU: FAULT',
      classes: 'bg-[#2a1517] text-[#fca5a5] border-[#7f1d1d]'
    }
  }[backendStatus]

  const modeButtons: { mode: TransformMode; label: string; keyHint: string; icon: typeof Move }[] = [
    { mode: 'translate', label: 'MOVE', keyHint: 'G', icon: Move },
    { mode: 'rotate', label: 'ROT', keyHint: 'R', icon: RotateCw },
    { mode: 'scale', label: 'SCL', keyHint: 'S', icon: Scale }
  ]

  return (
    <div className="relative w-full h-full bg-[#181a1e]">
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
            renderer.toneMapping = THREE.ACESFilmicToneMapping
            renderer.toneMappingExposure = 1.0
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

      {/* Top-Left Machined CAD Tool Strip */}
      <div className="pointer-events-none absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2">
        <div className="pointer-events-auto flex items-center bg-[#181a1e] border border-[#2e333c] rounded-[2px]">
          {modeButtons.map(({ mode, label, keyHint, icon: Icon }) => (
            <button
              key={mode}
              type="button"
              onClick={() => setTransformMode(mode)}
              title={`${label} (${keyHint})`}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono tracking-wide border-r border-[#2e333c] transition-colors ${
                transformMode === mode
                  ? 'bg-[#d97706] text-[#111214] font-semibold'
                  : 'text-[#b5bcc7] hover:bg-[#23272e]'
              }`}
            >
              <Icon className="w-3 h-3" />
              <span>{label}</span>
              <span className="opacity-65 text-[10px]">{keyHint}</span>
            </button>
          ))}

          <button
            type="button"
            onClick={undo}
            disabled={!canUndo}
            title="Undo (Ctrl+Z)"
            className="px-2 py-1 text-[#b5bcc7] hover:bg-[#23272e] border-r border-[#2e333c] disabled:opacity-30 disabled:pointer-events-none"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={redo}
            disabled={!canRedo}
            title="Redo (Ctrl+Y)"
            className="px-2 py-1 text-[#b5bcc7] hover:bg-[#23272e] disabled:opacity-30 disabled:pointer-events-none"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>

        <div
          className={`pointer-events-auto inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[2px] border text-[10px] font-mono tracking-wider ${badgeConfig.classes}`}
          title={backendError ?? 'Active Three.js GPU backend'}
        >
          <Cpu className="w-3 h-3" />
          <span>{badgeConfig.label}</span>
        </div>
      </div>

      {/* Bottom Technical Telemetry Strip */}
      <div className="pointer-events-none absolute bottom-0 left-0 right-0 h-6 px-3 bg-[#14161a]/90 border-t border-[#282c34] flex items-center justify-between text-[10px] font-mono text-[#8b929e]">
        <div className="flex items-center gap-3">
          <span>Y-UP · 1U = 1M</span>
          <span className="text-[#ef4444]">+X</span>
          <span className="text-[#22c55e]">+Y</span>
          <span className="text-[#38bdf8]">+Z</span>
        </div>
        <span>LMB SELECT/ORBIT · WHEEL ZOOM · G/R/S GIZMO · CTRL+D DUP · DEL REMOVE</span>
      </div>
    </div>
  )
}

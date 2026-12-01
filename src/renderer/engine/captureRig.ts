import { Box3, PerspectiveCamera, Scene, Vector2, Vector3, type WebGPURenderer } from 'three/webgpu'

export interface CaptureDualAngleParams {
  renderer: WebGPURenderer
  scene: Scene
  affectedObjectNames?: string[]
}

/**
 * Captures a compact 768x384 dual-angle JPEG contact sheet (left: front-isometric,
 * right: elevated opposite 3/4 view) synchronously right after renderer.render()
 * before the WebGPU swapchain clears.
 */
export function captureDualAngleContactSheet({
  renderer,
  scene,
  affectedObjectNames
}: CaptureDualAngleParams): string {
  const domCanvas = renderer.domElement as HTMLCanvasElement
  const prevSize = new Vector2()
  renderer.getSize(prevSize)
  const prevPixelRatio = renderer.getPixelRatio()

  // Compute framing bounding box for affected objects, or fall back to all scene meshes
  const focusBox = new Box3()
  const targetNames = new Set(affectedObjectNames ?? [])

  scene.updateMatrixWorld(true)
  scene.traverse((obj) => {
    if (obj.userData?.isSceneObjectRoot) {
      const objName = String(obj.userData.objectName ?? '')
      if (targetNames.size === 0 || targetNames.has(objName)) {
        focusBox.expandByObject(obj)
      }
    }
  })

  if (focusBox.isEmpty()) {
    scene.traverse((obj) => {
      if (obj.userData?.isSceneObjectRoot) {
        focusBox.expandByObject(obj)
      }
    })
  }

  const center = new Vector3(0, 0.5, 0)
  let radius = 2.0
  if (!focusBox.isEmpty()) {
    focusBox.getCenter(center)
    const size = new Vector3()
    focusBox.getSize(size)
    radius = Math.max(0.6, size.length() * 0.65)
  }

  const halfW = 384
  const halfH = 384
  const compositeCanvas = document.createElement('canvas')
  compositeCanvas.width = halfW * 2
  compositeCanvas.height = halfH
  const ctx = compositeCanvas.getContext('2d')!

  const captureCam = new PerspectiveCamera(42, 1, 0.05, 500)

  const dist = radius / Math.sin((42 * Math.PI) / 360)
  const views: { label: string; offset: Vector3; xOffset: number }[] = [
    {
      label: 'Front 3/4',
      offset: new Vector3(0.75, 0.52, 0.95).normalize().multiplyScalar(dist * 0.95),
      xOffset: 0
    },
    {
      label: 'Opposite Elevated 3/4',
      offset: new Vector3(-0.85, 0.85, -0.78).normalize().multiplyScalar(dist * 1.05),
      xOffset: halfW
    }
  ]

  try {
    renderer.setPixelRatio(1)
    renderer.setSize(halfW, halfH, false)

    for (const view of views) {
      captureCam.position.copy(center).add(view.offset)
      captureCam.lookAt(center)
      captureCam.updateMatrixWorld(true)

      // Synchronous render + readback in the same frame before swapchain clears
      renderer.render(scene, captureCam)
      ctx.drawImage(domCanvas, 0, 0, domCanvas.width, domCanvas.height, view.xOffset, 0, halfW, halfH)

      // Subtle corner label so Gemini knows which angle is which
      ctx.fillStyle = 'rgba(9, 9, 11, 0.72)'
      ctx.fillRect(view.xOffset + 8, 8, 152, 22)
      ctx.fillStyle = '#e4e4e7'
      ctx.font = '12px sans-serif'
      ctx.fillText(view.label, view.xOffset + 14, 23)
    }

    // Divider line
    ctx.fillStyle = 'rgba(255, 255, 255, 0.18)'
    ctx.fillRect(halfW - 1, 0, 2, halfH)

    return compositeCanvas.toDataURL('image/jpeg', 0.82)
  } finally {
    renderer.setPixelRatio(prevPixelRatio)
    renderer.setSize(prevSize.x, prevSize.y, false)
  }
}

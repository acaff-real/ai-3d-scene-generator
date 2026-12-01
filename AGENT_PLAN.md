# Project Specification: Math-Driven 3D Scene Builder (Electron + WebGPU + Gemini)

## 1. Objective
Build a cross-platform desktop 3D creation app using Electron, React, TypeScript, and Three.js WebGPU where users supply a Gemini API key and construct, refine, and export 3D objects and environments using natural language. Models are built purely through procedural math, constructive solid geometry (CSG), and procedural PBR materials, paired with a Gemini multimodal vision-critique loop that inspects rendered screenshots to catch and fix spatial errors automatically.

## 2. Tech Stack & Version Guardrails
- **Desktop Shell:** Electron + `electron-vite` (TypeScript, strict mode)
- **Frontend UI:** React 19, Tailwind CSS v4, Lucide icons
- **3D Engine:** Three.js (`three` >= r186) using `three/webgpu` (`WebGPURenderer`) and `three/tsl` (Three Shading Language), mounted via `@react-three/fiber` v9 (stable) + `@react-three/drei`
- **CSG Boolean Engine:** `three-bvh-csg` (`Brush`, `Evaluator`, `ADDITION`, `SUBTRACTION`, `INTERSECTION`) operating on Three.js `BufferGeometry`
- **Export:** Three.js `GLTFExporter` to export any generated object or the entire scene to `.glb`
- **State Management:** Zustand with atomic Undo/Redo history snapshots
- **AI SDK:** `@google/genai` (official SDK — do NOT use deprecated `@google/generative-ai`)
  - Default model: `gemini-3.8-flash` (free-tier compatible, multimodal)
  - Configurable in Settings: `gemini-3.5-flash-lite`, `gemini-3.8-flash`, `gemini-3.1-pro-preview`, `gemini-4-argon`
- **Validation:** Zod (strictly validate all Gemini tool payloads before touching the 3D scene)

## 3. Critical WebGPU & Electron Implementation Rules
- **Renderer Initialization:** Configure R3F `<Canvas>` with an async `gl` factory that instantiates `new WebGPURenderer({ canvas, antialias: true })`, awaits `renderer.init()`, and returns the renderer. Call `extend(THREE)` using `three/webgpu` so Node Materials work cleanly.
- **Automatic Fallback & Detection:** `WebGPURenderer` falls back to WebGL 2 automatically if no WebGPU adapter is available. Display a live status badge in the viewport header by checking `renderer.backend.isWebGPUBackend` after initialization (do NOT check `renderer.isWebGPURenderer`, which is `true` on both backends).
- **No Legacy WebGL APIs:** Do NOT use `ShaderMaterial`, `RawShaderMaterial`, `onBeforeCompile`, `EffectComposer`, `pmndrs/postprocessing`, `renderAsync()`, or `computeAsync()`. Use `MeshStandardNodeMaterial` / `MeshPhysicalNodeMaterial`, `three/tsl` nodes, and `RenderPipeline` (with `three/addons/tsl/display/` if post-processing is enabled).
- **Electron GPU Flags (Main Process):** Apply Chromium GPU switches **synchronously at module top-level before `app.whenReady()`** (never after an `await`). On Linux, expose an opt-in or default safe switch setup (`--enable-unsafe-webgpu`, `--ignore-gpu-blocklist`) and do NOT pass `--enable-skia-graphite`, which breaks WebGPU↔GL interop on many Linux setups.
- **Reliable WebGPU Screenshot Capture:** For the vision-critique loop, capture screenshots immediately after an explicit `renderer.render(scene, camera)` call inside an animation frame (or dedicated offscreen camera pass) before the WebGPU swapchain clears, encoding to compact JPEG (`canvas.toDataURL('image/jpeg', 0.82)`) at `768x384` (two side-by-side views: front-isometric + elevated opposite 3/4 view) to minimize API tokens.

## 4. Security & IPC Architecture
- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`.
- **API Key Storage:** Prompt for the Gemini API key on first launch and allow editing/clearing in Settings. Encrypt and store it in the Electron Main process via Electron `safeStorage` inside `app.getPath('userData')` (with a clear user warning if Linux keyring encryption is unavailable). Never expose the raw key to the Renderer or store it in `localStorage`.
- **Safe Procedural Execution (No `eval`):** Do NOT execute arbitrary JavaScript returned by Gemini. All geometry, CSG trees, and materials must be expressed via a strict declarative Zod-validated JSON specification evaluated by a deterministic Three.js builder in the Renderer.
- **Typed Preload Bridge (`window.api`):**
  - `apiKey.getStatus(): Promise<{ configured: boolean; model: string }>`
  - `apiKey.save(key: string, model: string): Promise<{ ok: boolean; error?: string }>`
  - `apiKey.clear(): Promise<void>`
  - `ai.runPrompt(payload: { message: string; sceneSnapshot: SceneSnapshot; history: ChatMessage[]; enableVisionCritique: boolean }): Promise<AiTurnResponse>`
  - `ai.sendCritiqueFrame(payload: { requestId: string; compositeImageBase64: string; sceneSnapshot: SceneSnapshot }): Promise<AiTurnResponse>`
  - `scene.saveJson(data: string)` / `scene.loadJson()` / `scene.exportGlb(buffer: ArrayBuffer)`

## 5. Declarative Math, CSG & Procedural Material Schema (`shared/schemas.ts`)
Coordinate system: Right-handed Y-up (`1 unit = 1 meter`), floor at `y = 0`. Every object's local root is auto-grounded so its minimum Y bounding box sits cleanly on `y = 0` when placed at `position: [x, 0, z]`.

Support a recursive `GeometryNode` tree per object:
1. **Parametric Primitives:**
   - `box`: `[width, height, depth, segments?]`
   - `sphere`: `[radius, widthSegments?, heightSegments?]`
   - `cylinder`: `[radiusTop, radiusBottom, height, radialSegments?]`
   - `cone`: `[radius, height, radialSegments?]`
   - `torus`: `[radius, tube, radialSegments?, tubularSegments?]`
   - `capsule`: `[radius, length]`
2. **Advanced Math Geometries:**
   - `lathe`: `{ points: [x, y][], segments?: number, phiLength?: number }` (vases, lampshades, bowls, bottles, turned legs)
   - `extrude`: `{ contour: [x, y][], holes?: [x, y][][], depth: number, bevelEnabled?: boolean, bevelThickness?: number, bevelSize?: number }` (arches, walls with windows, beveled furniture profiles)
   - `tube`: `{ curvePoints: [x, y, z][], tubularSegments?: number, radius: number, radialSegments?: number, closed?: boolean }` (curved frames, handles, pipes, cables, branches)
   - `heightfield`: `{ width: number, depth: number, segments: number, amplitude: number, frequency: number, seed: number }` (Simplex/value-noise terrain, cushions, organic surfaces)
3. **CSG Boolean Node (`three-bvh-csg`):**
   - `csg`: `{ op: 'union' | 'subtract' | 'intersect', base: GeometryNode, target: GeometryNode }`
   - Evaluator automatically computes `updateMatrixWorld()` on both `Brush`es before running `evaluator.evaluate()`, ensuring watertight results and disposing intermediate geometries.
4. **Procedural Materials (Zero External Textures):**
   - `material`: `{ color: string, roughness: number, metalness: number, transmission?: number, ior?: number, emissive?: string, emissiveIntensity?: number, pattern?: { type: 'wood' | 'marble' | 'concrete' | 'checker' | 'brushed_metal' | 'fabric', primaryColor: string, secondaryColor: string, scale?: number } }`
   - Patterns generate procedural `CanvasTexture`s (albedo + bump/roughness maps) or `three/tsl` node graphs on the fly and cache them by hash.

## 6. Gemini Tool-Calling & Vision-Critique Loop
Register the following tools with Gemini (`@google/genai`):
1. `create_math_object({ name, rootNode, position, rotation?, scale? })` — Spawns a procedural/CSG object.
2. `update_object({ id, position?, rotation?, scale?, replaceRootNode? })` — Moves, transforms, or repairs an object's geometry tree.
3. `delete_object({ id })` — Deletes an object by ID.
4. `set_environment({ preset?, backgroundColor?, ambientIntensity?, sunPosition?, sunColor?, fog? })` — Controls atmosphere and lighting.
5. `clear_scene()` — Empties the scene.

**Visual Self-Correction Flow (Toggleable in UI, default ON, max 1–2 critique passes):**
1. User submits a prompt (e.g., *"Build a wooden coffee table with a carved hollow glass vase and a warm brass floor lamp beside it"*).
2. Main process sends prompt + compact `SceneSnapshot` (object IDs, names, positions, bounding boxes, environment) to Gemini.
3. Gemini returns initial tool calls -> Zod validates them (if invalid, return Zod error text to Gemini for 1 silent schema retry) -> Renderer applies mutations as a pending transaction.
4. If `enableVisionCritique` is enabled and geometry was created/modified, Renderer frames the affected objects from two opposite 3/4 angles, stitches them into a single `768x384` JPEG contact sheet, and sends it via `ai.sendCritiqueFrame`.
5. Gemini inspects the rendered image alongside the `SceneSnapshot` with a strict critique prompt: *"Check for floating parts, detached legs, reversed orientations, overlapping geometry, or bad proportions. If everything looks grounded and accurate, make no tool calls and summarize. Otherwise, issue `update_object` calls to fix the defects."*
6. Renderer applies any refinement patches inside the same atomic undo step, so one `Ctrl+Z` reverts the entire prompt cleanly.

## 7. Target Directory Structure
```
/
├── electron.vite.config.ts
├── src/
│   ├── main/
│   │   ├── index.ts                # Sync GPU switches, window lifecycle, IPC handlers
│   │   ├── keyStore.ts             # safeStorage encryption for API key + model pref
│   │   └── geminiService.ts        # @google/genai client, tool loop, vision critique
│   ├── preload/
│   │   └── index.ts                # Typed contextBridge API
│   ├── shared/
│   │   ├── types.ts                # SceneState, GeometryNode, IPC contracts
│   │   └── schemas.ts              # Zod schemas + Gemini FunctionDeclarations
│   └── renderer/
│       ├── engine/
│       │   ├── geometryBuilder.ts  # Recursive GeometryNode + three-bvh-csg evaluator
│       │   ├── materialBuilder.ts  # NodeMaterials + procedural Canvas/TSL textures
│       │   ├── captureRig.ts       # 2-angle WebGPU contact-sheet screenshot utility
│       │   └── glbExporter.ts      # GLTFExporter wrapper
│       ├── store/useSceneStore.ts  # Zustand scene state + atomic undo/redo
│       ├── components/
│       │   ├── Viewport3D.tsx      # WebGPURenderer R3F Canvas, Orbit/TransformControls
│       │   ├── ProceduralMesh.tsx  # Memoized builder + WebGPU resource disposal
│       │   ├── ChatPanel.tsx       # Prompt input, vision-critique toggle, render preview chip
│       │   ├── HierarchyPanel.tsx  # Scene graph, transform inspector, .glb export button
│       │   └── ApiKeyModal.tsx     # Onboarding + model selector + key test
│       └── App.tsx
```
## 8. Phased Execution Plan (Complete & Verify Sequentially)

### Phase 1: Electron + WebGPU Viewport & Math Engine
- Scaffold with `electron-vite` (React 19, TypeScript, Tailwind CSS v4).
- Wire `WebGPURenderer` in `Viewport3D.tsx` with automatic WebGL 2 fallback and a live `WebGPU` / `WebGL 2` backend badge.
- Implement `geometryBuilder.ts` (primitives, `LatheGeometry`, `ExtrudeGeometry`, `TubeGeometry`, `heightfield`, and `three-bvh-csg` boolean operations) and `materialBuilder.ts` (procedural wood, concrete, marble, metal textures).
- **Verification Gate:** App launches cleanly, reports active GPU backend, renders a hardcoded test CSG object (e.g., a hollowed wood table + lathe vase) at 60fps, supports click-to-select `TransformControls`, and disposes geometries cleanly on delete with zero console/TS errors.

### Phase 2: Secure API Key & Gemini IPC Bridge
- Implement `keyStore.ts` with `safeStorage` and `ApiKeyModal.tsx` with model selector (`gemini-3.8-flash` default) and live API verification call.
- **Verification Gate:** Invalid key is rejected cleanly; valid key persists across restart and is completely inaccessible from Renderer devtools/`localStorage`.

### Phase 3: Natural Language Tool-Calling Loop
- Implement Zod schemas and Gemini function declarations in `shared/schemas.ts` and `main/geminiService.ts`.
- Add 1-retry automatic self-healing if Gemini emits a schema validation error.
- Wire Zustand atomic transactions so multi-object prompts undo in a single `Ctrl+Z`.
- **Verification Gate:** Prompts like *"Create a minimalist oak desk with a curved brass lamp on top and set the lighting to dusk"* and *"Move the lamp to the right edge of the desk"* render accurately with grounded `y = 0` placement.

### Phase 4: Multimodal Vision-Critique Loop
- Implement `captureRig.ts` to capture a dual-angle `768x384` JPEG contact sheet from the WebGPU canvas after mutations.
- Connect the critique pass in `geminiService.ts`, showing the captured thumbnail and any refinement chips in `ChatPanel.tsx` plus an `Off / 1 Pass / 2 Passes` selector in the chat bar.
- **Verification Gate:** Deliberately complex multi-part prompts (e.g., *"Build a modern armchair with armrests and a cushion"*) trigger the screenshot capture, Gemini inspects the image without blank-frame bugs, and any spatial misalignment gets patched cleanly.

### Phase 5: Persistence, `.glb` Export & Polish
- Add Save/Load Scene (`.json`), Export Selected / Export Scene (`.glb` via `GLTFExporter`), keyboard shortcuts (`G`/`R`/`S`/`Delete`/`Ctrl+Z`), request abort button, and clear HTTP 429 rate-limit countdown handling.
- **Verification Gate:** Full end-to-end test: set key -> generate multi-object scene with vision critique -> tweak via gizmo -> export `.glb` and verify it opens cleanly in an external viewer -> save & reload `.json` identically.

### Once built: 
- Add a tiny toggle in the chat bar to switch **Vision Critique** between **Off / 1 Pass / 2 Passes**—that way when you're on a free API key you can run quick single-call experiments without burning 2x your RPM quota, and flip critique on for hero objects like furniture or architecture.
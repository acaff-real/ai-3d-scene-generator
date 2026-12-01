# AGENTS.md

Operating rules and architectural invariants for coding agents working on this repository. Read `AGENT_PLAN.md` for the phased build roadmap and feature specification.

## Project Summary
Cross-platform Electron desktop app for prompt-driven 3D scene construction using **Three.js WebGPU**, **procedural math + CSG (`three-bvh-csg`)**, **procedural PBR materials**, and a **Gemini (`@google/genai`) multimodal tool-calling + vision-critique loop**.

## Tech Stack
- **Shell & Build:** Electron, `electron-vite`, TypeScript (`strict: true`)
- **UI:** React 19, Tailwind CSS v4, Lucide icons, Zustand
- **3D & Rendering:** `three` (>= r186, `three/webgpu`, `three/tsl`), `@react-three/fiber` v9, `@react-three/drei`, `three-bvh-csg`
- **AI & Validation:** `@google/genai` (default model: `gemini-3.8-flash`), Zod

## Common Commands
Use `pnpm` (or match the repo lockfile once initialized):
- `pnpm dev` — Run Electron + Vite dev server
- `pnpm typecheck` — Run TypeScript checks across `main`, `preload`, and `renderer`
- `pnpm build` — Production bundle via `electron-vite build`
- `pnpm lint` — Lint check (if configured)

Run `pnpm typecheck` after every non-trivial change and fix all errors before moving on.

## Architecture Boundaries
- `src/main/` — Electron lifecycle, Chromium GPU switches, `safeStorage` API key store, `@google/genai` orchestration, native file dialogs. **Node APIs allowed here only.**
- `src/preload/` — Minimal typed `contextBridge.exposeInMainWorld('api', ...)` bridge. No business logic.
- `src/shared/` — Pure TypeScript types, Zod schemas, and Gemini `FunctionDeclaration` definitions shared across processes. Zero Node or DOM imports.
- `src/renderer/` — React UI, Zustand store, Three.js WebGPU engine (`engine/`), and scene components. **Zero Node/Electron imports.**

## Non-Negotiable Technical Rules

### 1. Electron & Security
- Keep `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true` on every `BrowserWindow`.
- Store the Gemini API key **only** in `src/main/keyStore.ts` using Electron's `safeStorage` inside `app.getPath('userData')`. Never send the raw key to the renderer, log it, or touch `localStorage`.
- All `@google/genai` API calls must execute in `src/main/geminiService.ts`.
- **Never `eval()` or `new Function()` AI-generated code.** All 3D geometry and materials must be parsed from strict Zod-validated declarative JSON (`GeometryNode`).
- Apply Electron GPU flags (`--enable-unsafe-webgpu`, `--ignore-gpu-blocklist`) **synchronously at top-level in `src/main/index.ts` before `app.whenReady()`**. Never add `--enable-skia-graphite` (breaks Linux WebGPU/GL interop).

### 2. Three.js WebGPU & TSL
- Import WebGPU renderer and node materials from `three/webgpu` and shading nodes from `three/tsl`.
- Initialize `WebGPURenderer` asynchronously inside R3F `<Canvas gl={async (props) => { ... await renderer.init(); return renderer; }}>`.
- Detect the active backend using `renderer.backend.isWebGPUBackend` (never `renderer.isWebGPURenderer`, which is `true` even on WebGL 2 fallback).
- **Forbidden legacy APIs:** Do NOT use `ShaderMaterial`, `RawShaderMaterial`, `onBeforeCompile`, `EffectComposer`, `pmndrs/postprocessing`, `renderAsync()`, or `computeAsync()`. Use `MeshStandardNodeMaterial` / `MeshPhysicalNodeMaterial`, `three/tsl`, and `RenderPipeline`.
- Always call `.dispose()` on dynamically created `BufferGeometry`, `Material`, and `CanvasTexture` instances on unmount or replacement to prevent GPU memory leaks.

### 3. 3D Math, Coordinates & CSG
- Coordinate system is right-handed **Y-up**, `1 unit = 1 meter`, ground plane at `y = 0`.
- Auto-normalize every spawned object's local geometry group so its minimum bounding-box Y rests cleanly at `y = 0` when placed at `position: [x, 0, z]`.
- Before calling `evaluator.evaluate(brushA, brushB, op)` in `three-bvh-csg`, always call `updateMatrixWorld(true)` on both `Brush` operands and dispose of intermediate geometries afterward.
- Cache procedural `CanvasTexture`s by deterministic parameter hash so repeated edits do not regenerate textures every render.

### 4. Gemini SDK & Vision-Critique Loop
- Use `@google/genai` exclusively. Never install or import `@google/generative-ai`.
- Validate every Gemini tool call with Zod in `src/main/` before returning mutations to the renderer. On schema error, feed the Zod error back to Gemini for **at most 1 automatic retry** before surfacing an error to the user.
- Apply all mutations from a single user prompt (including any vision-critique patches) as **one atomic Zustand history entry** so a single `Ctrl+Z` reverts the whole prompt.
- For WebGPU screenshot capture (`captureRig.ts`), call `renderer.render(scene, camera)` and read pixels/`toDataURL('image/jpeg', 0.82)` synchronously in the same frame before the swapchain clears. Keep contact sheets compact (`768x384`, 2 angles).
- Support aborting in-flight AI requests (`AbortController`) and handle HTTP `429` rate limits gracefully with clear user messaging (do not spin in silent retry loops).

## Coding Conventions
- Prefer small, focused modules over monolithic files.
- Do not suppress TypeScript errors with `@ts-ignore`, `@ts-expect-error`, or untyped `any` casts unless wrapping an untyped third-party boundary (and document why).
- Never hardcode API keys, dead CDN asset URLs, or external image textures—the app must render 100% offline, using the network only for Gemini API calls.
- When modifying shared IPC types or Zod schemas in `src/shared/`, update `main`, `preload`, and `renderer` consumers in the same change.

## Verification Checklist (Before Marking Any Phase Done)
1. `pnpm typecheck` passes with 0 errors.
2. `pnpm build` succeeds cleanly.
3. App launches via `pnpm dev` with zero uncaught renderer or main-process console errors.
4. Confirm the active phase's Verification Gate in `AGENT_PLAN.md` passes manually or via script.
# Shring3d 3D

Shring3d 3D is an Electron desktop application for generating and editing 3D scenes from natural language prompts. Geometry is constructed procedurally with Three.js WebGPU, `three-bvh-csg`, and procedural Canvas PBR materials, then checked by Gemini against rendered dual-angle screenshots to catch floating or misaligned parts.



https://github.com/user-attachments/assets/d90ac608-5a09-4f80-8bb5-9c4c77e1eed3



## Features

- **WebGPU viewport with WebGL 2 fallback:** Renders with `WebGPURenderer` and `MeshStandardNodeMaterial` / `MeshPhysicalNodeMaterial`, displaying the active GPU backend in the viewport header.
- **Procedural math and CSG geometry:** Supports boxes, spheres, cylinders, cones, tori, capsules, lathe profiles, extruded shapes, spline tubes, noise heightfields, nested groups, and CSG boolean operations (`union`, `subtract`, `intersect`).
- **Procedural materials:** Generates cached `CanvasTexture` maps (albedo, roughness, bump) for `wood`, `marble`, `concrete`, `checker`, `brushed_metal`, and `fabric` surfaces, plus physical transmission/IOR glass and local emissive `PointLight` illumination.
- **Vision critique loop:** Captures a `768x384` dual-angle JPEG contact sheet (`Front 3/4` and `Opposite Elevated 3/4`) after geometry edits and lets Gemini inspect the rendered result for spatial issues. Configurable between `Off`, `1 Pass`, and `2 Passes` in the chat bar.
- **Encrypted API key storage:** Prompts for a Gemini API key on startup, verifies it in the Electron main process, and stores it with Electron `safeStorage` (never written to `localStorage` or sent back to the renderer).
- **Atomic undo/redo and gizmos:** Prompt mutations and vision critique patches commit as one history step so `Ctrl+Z` reverts the entire turn. Objects can be clicked and adjusted directly with translate, rotate, and scale gizmos.
- **Import and export:** Save and load scenes as `.json`, import custom `.glb` or `.gltf` models from the **File** menu, and export either the selected object or the whole scene to `.glb`.

## Supported Gemini Models

You can switch models anytime from the header settings modal:

- `gemini-3.8-flash` (default)
- `gemini-3.5-flash-lite`
- `gemini-3.1-pro-preview`
- `gemini-4-argon`

## Getting Started

### Prerequisites

- Node.js 22+
- `pnpm`

### Installation

```bash
pnpm install
```

### Running in Development

```bash
pnpm dev
```

On first launch, enter your Gemini API key in the settings modal. You can also test the starter scene (a CSG oak coffee table with a lathe glass vase) right away in the viewport.

### Typechecking and Building

```bash
pnpm typecheck
pnpm build
```

## Keyboard Shortcuts

- `G`: Translate gizmo
- `R`: Rotate gizmo
- `S`: Scale gizmo
- `Delete` / `Backspace`: Delete selected object
- `Ctrl+Z` (`Cmd+Z`): Undo
- `Ctrl+Y` / `Ctrl+Shift+Z`: Redo

## Project Layout

```text
src/
├── main/
│   ├── index.ts              # GPU flags, BrowserWindow setup, IPC & file dialogs
│   ├── keyStore.ts           # safeStorage API key and model persistence
│   └── geminiService.ts      # @google/genai tool loop, retry, and vision critique
├── preload/
│   └── index.ts              # Typed contextBridge API (window.api)
├── shared/
│   ├── types.ts              # Shared scene, geometry, and IPC types
│   └── schemas.ts            # Zod validators and Gemini function declarations
└── renderer/
    ├── engine/
    │   ├── geometryBuilder.ts
    │   ├── materialBuilder.ts
    │   ├── captureRig.ts
    │   ├── glbImporter.ts
    │   ├── glbExporter.ts
    │   ├── sceneFileActions.ts
    │   └── sceneRegistry.ts
    ├── store/
    │   └── useSceneStore.ts
    └── components/
        ├── Viewport3D.tsx
        ├── ProceduralMesh.tsx
        ├── HierarchyPanel.tsx
        ├── ChatPanel.tsx
        └── ApiKeyModal.tsx
```

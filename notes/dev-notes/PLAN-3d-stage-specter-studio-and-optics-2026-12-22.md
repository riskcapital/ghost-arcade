# 3D Stage Studio, 3D Specter Creator & Next-Gen Optics Blueprint

**Date:** 2026-12-22
**Branch:** `feat/apparition-visual-v3`
**Target:** Pro-tier flagship 3D authoring suite (payment-gated Stage 3D Studio + 3D Specter Creator) + 2025–2026 bleeding-edge rendering roadmap.

---

## 1. Universal Entry Points & Pro Entitlement Gate

All creation and 3D stage entry points funnel through two single-source helpers (`openSpecterCreator()` in `src/lib/apparition/actions.ts` and `openStageEditor()` in `src/lib/apparition/stageSelection.ts`) so payment gating Pro Studio requires one central check.

1. **Apparition Node Studio (`ApparitionStudio.svelte`)**: Top-bar `[ Nodes | 3D Creator ]` toggle + Template Chooser card. Guarantees only one private `Monitor` session polls at a time.
2. **Media Library → Specters Tab (`MediaTraySpecters.svelte`)**: `+ Create 3D Specter` action in the tray header.
3. **Apparition 3D Layer Inspector (`ApparitionPanel.svelte`)**: `3D Specter Creator` button + `Edit in 3D Creator` button whenever the selected custom Specter carries persisted `creatorScene` data inside `graph.json`.
4. **Apparition Stage (`StageObjects.svelte` / `StageEditorWorkspace.svelte`)**: `Edit Stage ⤢` (`[ Stage 3D | Build Specter 3D ]`) + quick `+ Build 3D` shortcut beside `+ Optical Lens`.
5. **Top Toolbar & `+ Add Layer` (`App.svelte`, `LayerPanel.svelte`)**: Top-bar `3D Studio` launcher + `3D Specter Creator…` in `+ Add Layer`, with `Save Specter`, `Save & New Layer`, and `Save & Add to Stage`.

---

## 2. Per-Parameter Publish Checkboxes (`[✓]` Live Control Deck)

- Leverages Apparition's native `GraphNode.layerControls[paramKey] = { mode: 'pin' | 'hide', label }` compiler pipeline (up to `PARAM_SLOTS = 64` stable FNV-1a IDs bound to Layer Inspector, Signal Bus, MIDI, and Keyframe Timeline).
- Upgrade `crownLens` and `mediaForm` transform parameters from compile-time literals (`c.v()` / `c.s()`) to `c.m()` with `schema.ts` + `scene.ts` `Ref<number>` resolution so **any** lens/model/form/light/camera slider or color can be published onto the final Specter with one checkbox.
- Live `Published Controls (N / 64)` summary pill lets artists review and rename their curated control deck before saving.

---

## 3. Direct 3D Model & Gaussian Splat Loading (No Dummy Project Layers)

- **Standalone 3D Asset Registry (`src/lib/apparition/creatorAssets.ts`)**:
  - `.glb`, `.gltf`, `.obj`, `.fbx`: loaded directly via file dialog or existing project layers, parsed through `loadModel3DNativeMesh()`, and uploaded straight into native `forge_models::STORE` via `upload_forge_model` (shared by both `layer.rs` and `preview.rs`).
  - `.ply`, `.splat`: passed directly by filesystem path into Forge's native `splat` producer (with `relight`, `roughness`, and beat-reactive splat FX).
  - Unlocks full 3D material/Visual v3 finish overrides on imported `.glb` models and lifts the 80-char `mediaForm.source` limit to 512 chars with `asset:<id>` and `file:<path>` URI resolution in `mediaSources.ts`.
  - *(Future)*: `.spz` gzip+SPZ decoder in `native-renderer/src/ghost_forge/splat_4d.rs`.

---

## 4. Expanded 3D Creative Palette & Real Item-to-Item Physics Interactions

### Creative Blocks Surfaced in 3D Creator
- **Optical Lenses (Multi-Instance)**: 7 volumetric crown-glass cuts (`biconvex`, `concave`, `toric`, `prism`, `droplet`, `pill`, `eye`) + 4D curl warp, hammered relief, thickness, spin, IOR, dispersion, frost, tint.
- **24+ Procedural 3D Forms**: Gimbal Rings, Petals, Helix, Ribbon Array, Mirror Orbs, Peel Foils, Whorl, Cathedral Strings, Torus Knot, Strange Attractors (Lorenz/Aizawa/Thomas/Halvorsen), Monolith Field, Block Grid, Block Passage, Catenary, Needles, Fracture Slabs, Split Lattice, Shard Ring, Phase Pod, Phase Cells, Phase City, Orbit Fold, Ember Stream.
- **Boolean SDF Sculptor**: `sdfShape` (sphere/torus/box/pillars/gyroid) + `sdfWarp` (twist/kaleido/curl/ripple/mirror) → `sdfSurface` solid mesher or `sdfScatter` crystallization.
- **Matter, Goo & Cloth**: Refractive `glassCore`, **MLS-MPM Liquid Pours** (`gold-pour`, `viscous-ink`, `water`, `lava`, `mercury` w/ `stageCollision`), **Zero-G Goo** (256 ray-traced blobs, 6 finishes, 10 center cores), **XPBD GPU Cloth Sheets** (48×48 wind, pins, sphere colliders).
- **4M-Particle GPU Field (`particleField`)**: Emitters (`pointSet`, `ball`, `ring`, `text`), Forces (`pFlow`, `pSwirl`, `pNuclei`, `pFlock` 400k boids, `pFluid` SPH-lite, `pGravity` bounce, `pShock`), Renderers (`pGrains`, `pSpheres`, `pWires`, `pConnectors` plexus, `pPuffs`).
- **Stage Surfaces, Mirror Room, Worlds & Post FX**: Mirror floor / plinths / mirror orbs, Mirror Room water/ceiling reflections, 6 IBL rooms, Physical Atmospheric Sky, 64³ Volumetric Fluid Smoke, 33 PBR finishes, Exotic Material Layer (glitter, diffraction, Marschner hair, POM, frost/kintsugi/patina), GPU Strand Hair / Shell Fur, 9 depth-aware 3D Art Mediums, 2D Post FX (`feedback` trails, `warp` kaleido/liquid/glitch).

### Item-to-Item Physics Interactions
- **Tier 1 (Graph Synthesis + Existing GPU Colliders — Wave 2A)**:
  - `Pass Through`: unconstrained layering.
  - `Repel / Bend Around`: synthesizes matching SDF at target item's position/radius and wires `fieldRepel` so forms physically deflect around lenses/orbs/sculptures.
  - `Lock to Surface / Grow On`: wires `anchor` onto target item's synthesized SDF surface.
  - `Collide (Cloth / Goo / Liquid)`: auto-feeds up to 4 Creator Lenses/Orbs into `ClothDecl.spheres`, up to 3 into `Goo` sphere colliders, and enables `matterSystem.stageCollision`.
  - `Attract / Swirl (Particles)`: feeds target item 3D positions into `particleField` `pNuclei` attractors.
- **Tier 2 (Rust/WGSL GPU Solvers — Wave 2B)**:
  - Analytic sphere/SDF elastic bounce & repulsors inside `particle_field_sim.wgsl`.
  - GPU item-to-item rigid/soft elastic bounce solver (velocity, mass, restitution, audio kick impulses) in `ghost_forge`.

---

## 5. Bleeding-Edge Rendering Roadmap (2025–2026 Whitepaper Synthesis)

### Near-Term High-Impact Wins (Ghost Arcade Pro `wgpu`/Metal/Vulkan)
1. **GimmBO-Style Visual Breed & Steer (Random Mode v2)**: 4-tile live candidate grid; user clicks 1–2 favorites and the Creator performs guided Bayesian/interpolated mutation in parameter space instead of manual slider hunting.
2. **Tight-Bounded 6-Band Spectral Caustics (Bernstein Bounds inspiration)**: Clamp `caustics.rs` photon frustums per Optical Lens AABB/cap cone for 4–8× faster rainbow caustics at 60 FPS.
3. **Ray-Wave Iridescent Cloth & Multi-Band Lens Dispersion**: Twisted-ply grazing sheen on `clothMaterial` + 4–6 wavelength dispersion on `Optical Lens`.
4. **3DGUT Distorted-Lens Gaussian Splatting (`splat_4d.rs`)**: Unscented Transform projection for wide-angle, fisheye, and projection-mapped warps plus clean depth mixing with meshes & Optical Lenses.
5. **Ghost ReSTIR Volumetric Beam Resampling**: Null-scattering spatiotemporal resampling in `volumetrics.rs` / `smoke_volume.rs` for noise-free concert gobo shafts at 60 FPS.
6. **Mixwell Sharp Analytical 2D Fluid Mixing**: Grid-free, zero-dissipation fluid brushes for razor-sharp 4K/8K projection-mapped fluid layers.

### 2027–2028 Engine v4 Strategic Bets
- **Slang** single-source differentiable shader language (SPIR-V, DXIL, Metal, CUDA, WGSL) + MaterialX codegen.
- **Metal 4 Inline Tensors & Vulkan Cooperative Vectors / DX12 SM 6.10** for hardware-accelerated Neural Radiance Caching (NRC), Neural Materials, and 7–8× VRAM savings via Neural Texture Compression (NTC).
- **InstantGS** subsecond venue capture paired with **3DGUT** calibration for iPad Pro / iPhone scan-to-stage auto-mapping.
- **MetalFX / FSR 4 Vulkan SDK / DLSS 4.5** decoupled temporal reconstruction for locked 60–120 FPS across 4K/8K/10:1 multi-projector canvases.

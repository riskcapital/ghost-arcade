# Apparition

Apparition is Ghost Arcade's real-time 3D engine: lit, shadowed, fogged scenes rendered by the native core and finished through a physical lens. Its systems (Molting Mill, Cathedral Loom, Obsidian Flora, Fracture Engine, Chrono Orrery, Glass & Liquid, Data Sculpture, Data Room) sit under their own **Apparition 3D** tab in the GPU shader browser and in **+ Add layer → Apparition 3D**. A Splat layer can also be rendered through Apparition (Splat panel → Apparition → Relight and shatter).

## Saved names stay the same

The engine was called Ghost Forge. Only the words changed; every saved project opens unchanged:

| What | Saved as | Notes |
| --- | --- | --- |
| Engine code | `native-renderer/src/ghost_forge/` | internal module name |
| GPU layer shader ids | `forge-mill`, `forge-loom`, `forge-bloom`, `forge-tectonic`, `forge-orrery`, `forge-matter`, `forge-sculpture`, `forge-room` | listed in `src/lib/forge/apparition.ts` |
| Native graph kind | `forge` (also `ghost-forge`) | `apparition` is accepted too |
| Scene key in graph params | `params.forge` | `params.apparition` is accepted too |
| Splat layer fields | `forgeMode`, `forgeRelight`, … | shown under the Apparition group |

`src/lib/forge/apparition.test.ts`, the Apparition case in `src/lib/stores/layerPersistence.test.ts` and `saved_forge_projects_and_the_apparition_key_read_the_same_scene` in `ghost_forge/layer.rs` guard this.

## Apparition Stage

Several systems in one layer and one 3D space, sharing one camera, one depth buffer, the shadow maps, the haze and the shared fluid. A stage is a GPU layer of its own, `apparition-stage` (`src/lib/forge/apparitionStage.ts`), so every saved single-system layer opens exactly as before.

A stage is a list of systems (`systems: [{ system, params, place }]`, or the four slot controls). Each system has its own params and a `place`: position, turn and scale. The builder runs each system's own scene description, then:
- places its lights and merges them (up to 16);
- tags its kinetic producers with `place` and `heroLight`, so the core moves their meshes and drives their own lamp (`stage.rs`; a single system's lamp is light 0, as before);
- takes one camera rig for the whole stage.

**Studio hook:** Apparition Studio can author a stage by writing `systems` directly, with each `system` a built-in id now. `.apparition` bundles (`apparition:<id>`) go through the same producer path, and the builder only needs their scene function added to `BUILT_INS`.

Limits:
- one of each built-in kind per stage;
- up to four glass cores. The first matter producer defines the render frame. Secondary gyroid-glass producers use their own local voxel fields and the same placement as their meshes. They share opaque depth, shadows, lighting and a single scene copy. Overlapping glass has nearest-surface visibility without recursive refraction. Only the primary producer supports liquid simulation.

### Camera rigs

`camera.rig` on any scene (the stage sets it):
- `angles`: up to four saved views. `angle` 0..3 cuts between them, and a fraction blends with an ease (drive **Camera angle** from MIDI or the Timeline).
- `kind`: `dolly` (a closed Catmull-Rom spline through `points`, once per `period`), `look` (aim at light `lookAtLight`, a moving practical), `handheld` (`handheld` 0..1 of slow cinema sway) or `orbit`.
- `rackFocus`: focus eases to the subject's distance (about a third of a second).

## Frame

Shadows → G-buffer (lit HDR color, normal/roughness, velocity, depth) → froxel fog → temporal antialiasing → depth of field → motion blur → bloom and streak → composite (dispersion, exposure, vignette, AgX, dither).

### Temporal antialiasing

The shared kinetic systems enable temporal antialiasing except Molting Mill, which keeps it off by default. A 16-step Halton jitter shifts the projection. The previous projection remains unshifted. The resolve in `taa.rs` clips Catmull-Rom history in tonemapped YCoCg and blends in linear light. Cuts, seeks and enabling TAA reset the history.

The TAA history stores linear camera depth in alpha. For each pixel, the resolve predicts previous camera depth and rejects history progressively from 1.5% to 6.5% disagreement. Across a depth edge it uses the center velocity to avoid borrowing a foreground strand's motion. This estimate assumes a stationary world point along the depth axis, so fast objects approaching the lens can lose smoothing. Lens passes reconstruct the circle of confusion from the resolved depth. With TAA disabled the original circle of confusion passes through unchanged.

Rapid changes in bright highlights favor the current frame. Animated glass has a separate roughness marker. When a visible Stage system requests reactive glass the whole stage uses that response for marked glass. Recheck Mill brightness against a matched TAA-off capture after any resolve changes.

### Screen-space reflections

`optics.ssr` (0..1, or `true`/`false`; off unless a scene asks; the kinetic systems do except Molting Mill, whose chrome would mirror its glass sparkle without TAA). The engine shades forward, so the reflection is traced where the surface is lit: for glossy metal (`roughness < 0.45`, `metallic > 0.3`) and lacquer (`clearcoat > 0.1`) the mesh shader marches the reflected ray through last frame's settled picture and a 6-level min-depth Hi-Z pyramid (`ssr.rs`), reprojected with the previous camera. A hit replaces the studio environment it would have reflected, under the same split-sum Fresnel; misses, screen edges, rays toward the camera and rougher surfaces fade back to the environment. The pyramid is built after each frame from that frame's depth, and dropped on a cut or seek. A hardware ray-query path for off-screen reflections is not built yet.

### Live gobos

Any spot light can carry a layer's picture: `goboSource: "layer-frame:<id>"` and `goboAmount` (0..1) on the light. Up to four spots per scene share one texture array (`gobo.rs`, 4 × 512²) at binding 7 of the lit frame, so every 3D pipeline takes one binding. Each frame the core blits each picked layer's current frame into its slot. `gobo()` in the shared light functions multiplies the spot's light by the picture over the square its cone projects, so the picture lands on lit surfaces and in the volumetric haze alike. A layer cannot light itself. The kinetic systems offer a picker per spot (**Lighting → Gobo · <spot>**, and **Gobo strength**). They move to a stage light editor with Apparition Stage.

### Caustics

`optics.caustics`: `"full"`, `"floor"`, `"off"` (default), or `"auto"`, which follows the app's quality tier (`qualityTier`, added by the app): full on High and Ultra, floor only on Balanced, off on Low. `optics.causticStrength` sets the strength (default 1).

Per shadowed spot whose cone holds a glass or liquid volume that is in view (a CPU test on the volume's box), `caustics.rs` traces 128² photons from the lamp. Each refracts into and out of the volume's field, red, green and blue at their own index, so the light splits. It then lands:
- in full mode, on last frame's depth along its new path (glass counts as clear: it marks itself reactive), else on the stage floor;
- in floor mode, on the floor only.

Landings splat into a 128² light-space map per shadow layer (binding 8 of the lit frame), as photon density with the nearest landing's depth in alpha. `spot_radiance` adds it on surfaces within a few centimeters of that depth, where the glass's shadow has taken the direct light away.

Kinetic systems: **Lighting → Caustics** (Auto, Every surface, Floor only, Off; default Off) and **Caustic strength**.

### Shared fluid and cloth

The stage smoke's field is the engine's shared fluid (`fluid.rs`, `plume.wgsl`): 64³ cells over a 3.2 m tank, with semi-Lagrangian advection, a Jacobi pressure projection and decay. It already flows around visible moving surfaces through the depth buffer. Up to 16 impulses a frame stir it (centre, radius, velocity, smoke added):
- a scene's `smoke.impulses`;
- every lamp that moved since last frame (the Loom's pendulum, the Orrery's beacon);
- every mesh whose origin moved.

It runs while the stage smoke is on (`smoke.density` > 0). That adds 0.11-0.17 ms at 1080p on an RTX 4070 Laptop GPU.

`cloth` producers (`xpbd.rs`) hang GPU cloth from their top edge, their corners or nothing (`pin`). Distance constraints run along rows, columns and diagonals, bending constraints two apart, with XPBD compliance (`stretch`, `bend`). Four substeps of six Jacobi iterations per frame, with gravity, the shared fluid's velocity as wind plus `wind`, drag, and collisions with the floor and up to four `spheres`. The sheet writes straight into a G-buffer mesh (48 × 48: 0.12 ms).

`.apparition` bundles opt in through `capabilities: ["fluid", "cloth"]` in the manifest, with `stage.smoke` (density, swirl, lift) and `stage.cloth` (sheets). With `fluid`, the bundle's Conduct fingers (iPad or mouse) stir the field. Studio's cloth and 3D fluid nodes compile to these keys.

### Textile panels

Open **Felt Current**, **Wool Oracle**, **Pleat Fault**, **Sugar Press**, **Selvedge** or **Empty Dojo** from Specters, or connect the matching form node to Output. A form supplies its own fabric when used alone. Use **Dress** with a PBR material to override it. On Empty Dojo the three surfaces in order are coat and hood, leather wrap, and ties. Use the layer's **Weave size** to enlarge or shrink the grain independently on each surface. Set **Audio response** to zero to isolate the programmed movement.

These are procedurally posed sheets. For gravity, collision and pin constraints use the XPBD cloth producer above. Each panel uses a strip's existing index grid. The Studio compiler emits `hasPanel(meshIndex)` and `panelPoint(strip, t, v)` alongside the usual `weave` entry. The native kernel evaluates the shape and any attached strand deformers at each grid point. It recovers normals from both directions of the deformed grid. A tube in the same graph keeps its original cross-section.

For a new panel node, define `panelMaterial` and `strand`. Use `panelV` across the sheet and `t` along it. Set `s.p` in stage space, `s.glow` to linear dye RGB and `clothUV` to coordinates on the unbent pattern. The material controls actual emission. Use a transverse UV range of 0 to 1 for double topstitching on leather and denim. The material pass filters fine weave using the projected pixel footprint. Meshes without UVs use a world projection and can show slipping as they move.

### Surface finishes

Materials take an optional finish over the base PBR surface (`material` keys on a producer, or a scene-level `finish` that covers every metal surface without its own):

| Key | Range | Effect |
| --- | --- | --- |
| `iridescence`, `filmThicknessNm`, `filmIor` | 0..1, 50..1200, 1..3 | thin-film interference tint on the Fresnel term (oil slick, beetle chrome) |
| `anisotropy`, `anisotropyRotation` | -1..1, degrees | anisotropic GGX highlights along the uv tangent, and a bent reflection normal for the environment |
| `sss`, `sssColor` | 0..1, linear RGB | wrapped diffuse plus back light attenuated by the thickness the spot's shadow map sees |
| `microPattern`, `microScale`, `microStrength` | brushed, hammered, concrete, stone, weave, frost, liquid, felt, corduroy, leather, denim, plain, satin | Detail density and strength (0–1). Textile patterns use surface UVs when available. |
| `cloth`, `sheenColor`, `sheenRoughness` | 0..1, linear RGB, 0.07..1 | the cloth model (on above 0): fibre sheen at grazing angles and along fold rims, layered over the base so it moves light to the rim instead of adding it. Without `sheenColor` the fibres take a lighter tone of the base color |
| `translucency`, `translucencyColor` | 0..1, linear RGB | cloth only: light through a thin sheet from a lamp behind it, spread through the weave and forward toward the eye |
| `wrap`, `fuzz`, `clothRoughness` | 0..1 | cloth only: how far light wraps past the shadow edge, loose fibres along the silhouette, and a specular roughness of its own (0 keeps the material's). `anisotropy` stretches the highlight along the thread |

Choose **Surface → Surface finish**. Polished preserves the authored surface. Brushed metal, Turned, Hammered, Iridescent and Frosted keep their previous controls. Four additional options blend away the metal with **Finish amount** and tint the coating with **Coating color**. Zero amount restores the original material. Explicit mesh finishes take precedence.

- **Porcelain** has an ivory base, a sharp clear glaze and shallow warm transmission.
- **Wax** uses a softer amber base and deeper red transmission.
- **Opal** combines a cool translucent body with thin-film interference.
- **Velvet** uses a microfibre sheen lobe and grazing environment light.

The **Cloth** finishes (felt, wool, velvet, silk, satin, denim, cotton, linen) switch a surface to the cloth model over its own base color. Each surface gets **Sheen**, **Sheen softness**, **Light through**, **Fuzz** and **Sheen color** below its Finish menu; 1 leaves the fabric as made and a white sheen color takes the fabric's own tone. In Studio use the **Cloth** material node, or pick a Cloth finish on **GPU Cloth Sheet**, which can now also start **Lying flat** to drop over its spheres. When the yarns get smaller than a pixel the weave keeps reading as fabric through mottled dye, extra roughness and a stronger, slightly grained sheen. A surface without the cloth model renders exactly as before: the model is compiled into its own mesh pipeline.

For the first three, raise **Light penetration** to reduce attenuation. For a clear comparison set Finish amount to 1 and put a shadow-casting lamp behind a thin section of the object. Thickness comes from the lamp's shadow map, so nearby occluders affect the estimate. Unshadowed lights use a fixed thickness. These are real-time approximations.


### Scene performance

Expand **Scene performance** in an Apparition 3D layer. The FPS counter reflects native output. Frame intervals measure time between native render starts, including scheduling, across the last 300 intervals. An interval above the configured budget can reflect small timing jitter and does not prove a dropped presentation. P95 is the interval at or below which 95% of observations fell.

Launch the core with `GA_CORE_PASS_TIMING=1` on timestamp-capable hardware for Forge GPU percentiles and the five most expensive measured Forge/Matter passes. The GPU row sums Forge layers within each sampled frame. Sampling waits for an idle GPU and available readback, so sustained overload can leave gaps. The pass list shows average milliseconds per sampled frame since the previous poll, including repeated runs. The inclusive layer span is excluded from this ranking.

In Apparition Stage, **Performance → Secondary glass resolution** controls local voxel dimensions. Full is the default. At 75% and 50%, the grid uses about 42% and 12.5% of its original voxel count. These ratios do not predict total GPU time. Auto lowers one tier after 45 fresh consecutive samples above 103% of budget and restores one after 300 below 70%. Without timing samples it starts at full. Primary glass and mesh detail stay fixed. Use a fixed tier for reproducible renders and to avoid grid reallocation during a live cue.

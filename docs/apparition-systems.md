# Apparition systems (`.apparition`)

User-made 3D systems for the native render core: a manifest and a small
WGSL kernel, loaded at run time with no Rust build. They appear in the GPU
shader picker under **Apparition 3D** and play on a GPU layer with shader
id `apparition:<id>`.

## Where things are

| Part | Code |
|---|---|
| Bundle contract, manifest checks | `src/lib/apparition/schema.ts` |
| Bundle + control values → Forge description | `src/lib/apparition/scene.ts` |
| Installed systems, picker entries, reload | `src/lib/apparition/registry.ts` |
| Files on disk, zip import/export, folder watch | `electron/apparition-store.cjs`, `electron/ipc/apparition.cjs` |
| WGSL prelude, validator, runtime, test render | `native-renderer/src/ghost_forge/apparition/` |
| AI generator and its starter kit | `src/lib/apparition/generator.ts`, `starterKit.ts` |
| Apparition Studio (nodes, compiler, copilot) | `src/lib/apparition/studio/`, `compiler.ts`, `copilot.ts` |

Bundles live in `userData/apparition-systems/<id>/`: `manifest.json`,
`mesh.wgsl`, optional `field.wgsl`, optional `graph.json` (the Studio graph
it was compiled from) and `thumbnail.jpg`. A `.apparition` file is a zip of
that folder. Editing a file in any editor reloads the system within about
150 ms.

The authoring contract (what a kernel may write, the uniforms, helpers,
limits) is `APPARITION_CONTRACT` in `starterKit.ts`; the app copies it with
two reference bundles from **Copy starter kit**. The shipped references are
in `src/lib/apparition/samples/`.

## Safety

- The core's validator (`validate.rs`) rejects bindings, entry points,
  workgroup memory, `while`/`loop`, and `for` loops without a literal bound
  (at most 256, nested at most 4096 iterations per point), then runs naga.
  Errors come back as `file:line:column` in the bundle's own files.
- Meshes are capped at 400,000 vertices in total, two meshes per bundle.
- A kernel is compiled inside a validation error scope. When a new version
  fails, the layer keeps drawing the last good kernels and the error is
  reported once (the GPU panel shows it).
- `apparition_validate` with `test: true` runs the kernels on the GPU and
  reads the vertices back; the generator, the copilot and Studio's Play
  only save a bundle that passes it.

## Studio

Nodes come in four families (forms, deformers, looks, signals) plus one
output. Every number or color setting is also an input pin. The compiler
writes a chain of readable per-node steps into `mesh.wgsl`; signals wired
into settings become inline expressions, so a graph runs as one kernel.
`compiler.test.ts` keeps the WGSL of the templates and of graphs that use
every node as fixtures, and the Rust tests compile those with naga.

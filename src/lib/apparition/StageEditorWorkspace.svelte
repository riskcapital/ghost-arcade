<!--
  Full-screen 3D Stage Editor workspace:
  - Left rail: Scene Outliner (Specters with thumbnails + Stage Lights & Packages)
  - Center: Full-viewport live native Metal preview (via nativePreviewHostEl) +
    3D wireframe overlays (floor grid, clickable object handles, spotlight cones,
    softbox/tube frames) + 3D Transform Gizmo + direct camera orbit/zoom
  - Right rail: Contextual Inspector (Specter transform/params, Light rig/shaping,
    Environment/Sky/Atmosphere, and Stage Camera & Lens)
-->
<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { get } from 'svelte/store';
  import { invoke, isDesktopApp, isElectron } from '../bridge';
  import { NATIVE_ENGINE_ONLY, settings } from '../stores/settings';
  import { getNativeRendererCapabilities } from '$lib/api/native-renderer';
  import { nativePreviewClaim, nativePreviewHostEl } from '../stores/nativePreviewHost';
  import { project, recordDiscreteAction, scheduleHistorySnapshot } from '../stores/layers';
  import Object3DTransformGizmo from '../components/Object3DTransformGizmo.svelte';
  import StageObjects from './StageObjects.svelte';
  import StageLighting from './StageLighting.svelte';
  import StageViewportOverlay from './StageViewportOverlay.svelte';
  import SpecterCreatorWorkspace from './SpecterCreatorWorkspace.svelte';
  import { openStudio } from './actions';
  import { STAGE_SHADER_ID, cannotAdd, stageInstances, writeInstances, type StageInstance } from '../forge/apparitionStage';
  import { freeSpot } from './stageEdit';
  import { getShaderDef } from '../renderer/gpuShaderCatalog';
  import {
    STAGE_CAMERA_PRESETS,
    STAGE_SENSOR_OPTIONS,
    focusDistanceToStageObject,
    stageCameraModeOf,
    type StageCameraPreset,
  } from '../forge/stageLighting';
  import { stageWorldCamera } from './stageProjection';
  import { isStageExactLoop, stageNonExactSystems } from '../recording/loopCapability';
  import { requestPerfectLoopExport } from '../recording/perfectLoop';
  import {
    DEFAULT_STAGE_CAMERA_RESET,
    closeStageEditor,
    selectStageInstance,
    stageEditorInitialMode,
    stageGizmoKind,
  } from './stageSelection';

  interface Props {
    layerId: string;
  }
  let { layerId }: Props = $props();

  const layer = $derived($project.layers.find((l) => l.id === layerId) ?? null);
  const isStillStage = $derived(!!layer && layer.gpuLayerContent?.shaderId === STAGE_SHADER_ID);
  const params = $derived(((layer?.gpuLayerContent?.params ?? {}) as Record<string, any>));
  const activeKind = $derived($stageGizmoKind[layerId] ?? 'object');
  const cameraMode = $derived(stageCameraModeOf(params));
  const activeCamPreset = $derived(typeof params.stageCameraPreset === 'string' ? params.stageCameraPreset : '');
  const exactLoopReady = $derived(isStageExactLoop(params));
  const nonExactNames = $derived(stageNonExactSystems(params));
  const stageObjects = $derived(stageInstances(params).filter((s) => !s.broken));
  const worldCam = $derived(stageWorldCamera(params));
  const autoFocusOn = $derived(params.rackFocus !== false);
  const manualFocusDist = $derived(Number(params.focusDistance ?? params.distance ?? 7.5));
  const objLabel = (s: StageInstance) => s.label || getShaderDef(s.system)?.label || s.system;
  const outputAspect = $derived(
    Math.max(0.25, Number($settings.output?.width || 1920) / Math.max(1, Number($settings.output?.height || 1080))),
  );

  let workspaceMode = $state<'stage' | 'creator'>(get(stageEditorInitialMode));
  let showGrid = $state(true);
  let showHandles = $state(true);
  let showGizmo = $state(true);
  let inspectorTab = $state<'auto' | 'camera'>('auto');

  // Auto-open the Camera & Lens inspector tab whenever the user picks Camera in the 3D gizmo.
  $effect(() => {
    if (activeKind === 'camera') inspectorTab = 'camera';
  });

  // Keep the selected layer synced so Object3DTransformGizmo drives this Stage.
  $effect(() => {
    if (!isStillStage) {
      closeStageEditor();
      return;
    }
    if ($project.selectedLayerId !== layerId) {
      project.selectLayer(layerId);
    }
  });

  // ── Native Metal preview host claim (zero-copy direct IOSurface in the center viewport) ──
  let nativePreview = $state(false);
  let hole: HTMLDivElement | undefined = $state();
  let vpWidth = $state(1280);
  let vpHeight = $state(720);
  let previousHost: HTMLElement | null = null;

  onMount(() => {
    document.body.classList.add('stage-editor-open');
    if (isElectron) {
      void invoke('window_buttons_visible', { visible: false }).catch(() => {});
    }
    if (!(isDesktopApp && NATIVE_ENGINE_ONLY)) return;
    let cancelled = false;
    void (async () => {
      while (!cancelled) {
        try {
          const caps = (await getNativeRendererCapabilities()) as { output_shared_texture_export?: { platform?: string } } | null;
          const platform = caps?.output_shared_texture_export?.platform;
          if (platform) {
            nativePreview = platform !== 'unsupported';
            return;
          }
        } catch {
          /* core starting */
        }
        await new Promise((r) => setTimeout(r, 800));
      }
    })();
    return () => { cancelled = true; };
  });

  $effect(() => {
    if (!hole) return;
    const el = hole;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      vpWidth = Math.max(1, Math.round(r.width));
      vpHeight = Math.max(1, Math.round(r.height));
    });
    ro.observe(el);
    const r = el.getBoundingClientRect();
    vpWidth = Math.max(1, Math.round(r.width));
    vpHeight = Math.max(1, Math.round(r.height));
    return () => ro.disconnect();
  });

  onMount(() => {
    previousHost = get(nativePreviewHostEl);
    return () => {
      nativePreviewClaim.set(null);
      if (previousHost) nativePreviewHostEl.set(previousHost);
    };
  });

  $effect(() => {
    if (!nativePreview) return;
    nativePreviewClaim.set('stage-editor');
    if (workspaceMode === 'stage' && hole) {
      nativePreviewHostEl.set(hole);
    } else {
      // In Build Specter 3D mode, hide the Stage's native Metal subview so Monitor renders cleanly.
      nativePreviewHostEl.set(null);
    }
  });

  onDestroy(() => {
    document.body.classList.remove('stage-editor-open');
    if (isElectron) {
      void invoke('window_buttons_visible', { visible: true }).catch(() => {});
    }
  });

  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }

  function setStageParam(key: string, value: unknown, continuous = false) {
    project.updateGPULayerParams(layerId, { [key]: value });
    if (continuous) scheduleHistorySnapshot(`stage-cam:${layerId}:${key}`);
    else recordDiscreteAction();
  }

  function applyCameraPreset(preset: StageCameraPreset) {
    project.updateGPULayerParams(layerId, { ...preset.params });
    recordDiscreteAction();
  }

  function focusOnObject(inst: StageInstance) {
    const d = focusDistanceToStageObject(worldCam.position, inst.place.position);
    project.updateGPULayerParams(layerId, {
      rackFocus: false,
      focusDistance: d,
      rackTime: Math.max(0.4, Number(params.rackTime ?? 0.75)),
    });
    recordDiscreteAction();
  }

  function addCreatedSpecterToStage(shaderId: string, label: string) {
    const existing = stageInstances(params);
    if (!cannotAdd(existing, shaderId)) {
      const id = `obj-${Date.now().toString(36)}`;
      const next: StageInstance[] = [
        ...existing,
        {
          id,
          system: shaderId,
          label,
          params: {},
          place: { position: freeSpot(existing), turn: 0, scale: 1 },
        },
      ];
      project.updateGPULayerParams(layerId, writeInstances(next));
      selectStageInstance(layerId, id);
      recordDiscreteAction();
    }
    workspaceMode = 'stage';
  }

  function onKeydown(e: KeyboardEvent) {
    const target = e.target as HTMLElement | null;
    if (target?.matches('input, textarea, select, [contenteditable="true"]')) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closeStageEditor();
    }
  }

  const CAM_ANGLES = [
    { value: 0, label: '1 · Front' },
    { value: 1, label: '2 · Focus 1' },
    { value: 2, label: '3 · Focus 2' },
    { value: 3, label: '4 · High' },
  ];
</script>

<svelte:window onkeydown={onKeydown} />

{#if isStillStage && layer}
  <div class="stage-editor-app" use:portal role="dialog" aria-label="Apparition Stage 3D Editor">
    <header class="top-bar">
      <div class="brand">
        <span class="badge">{workspaceMode === 'creator' ? 'CREATOR 3D' : 'STAGE 3D'}</span>
        <strong>{layer.name}</strong>
      </div>

      <div class="bar-group" aria-label="3D editor mode">
        <button
          class:on={workspaceMode === 'stage'}
          onclick={() => (workspaceMode = 'stage')}
          title="Arrange Specters, Optical Lenses, Cinema Lights, and Camera in Stage 3D"
        >Stage 3D</button>
        <button
          class:on={workspaceMode === 'creator'}
          onclick={() => (workspaceMode = 'creator')}
          title="Build new 3D Specters visually with Optical Lenses, Forms, Swarms, and Random Mode"
        >Build Specter 3D</button>
      </div>

      {#if workspaceMode === 'stage'}
      <div class="bar-group" aria-label="Stage camera mode">
        <button
          class:on={cameraMode === 'single'}
          onclick={() => setStageParam('stageCameraMode', 'single')}
          title="Single unified Stage camera with presets"
        >Single Cam</button>
        <button
          class:on={cameraMode === 'switcher'}
          onclick={() => setStageParam('stageCameraMode', 'switcher')}
          title="4-angle camera switcher for live cuts"
        >4-Cam</button>
      </div>

      {#if cameraMode === 'single'}
        <select
          class="cam-preset-select"
          aria-label="Camera preset"
          value={activeCamPreset}
          onchange={(e) => {
            const p = STAGE_CAMERA_PRESETS.find((x) => x.id === e.currentTarget.value);
            if (p) applyCameraPreset(p);
          }}
        >
          <option value="" disabled>Camera preset…</option>
          {#each STAGE_CAMERA_PRESETS as p (p.id)}
            <option value={p.id}>{p.label}</option>
          {/each}
        </select>
      {:else}
        <div class="bar-group" aria-label="Camera angles">
          {#each CAM_ANGLES as a (a.value)}
            <button
              class:on={Math.round(Number(params.cameraAngle ?? 0)) === a.value}
              onclick={() => setStageParam('cameraAngle', a.value)}
              title="Cut to camera angle {a.label}"
            >{a.label}</button>
          {/each}
        </div>
      {/if}

      <div class="bar-group" aria-label="Viewport overlays">
        <button class:on={showGrid} onclick={() => (showGrid = !showGrid)} title="Toggle 3D floor reference grid">Grid</button>
        <button class:on={showHandles} onclick={() => (showHandles = !showHandles)} title="Toggle 3D light cones and object handles">Lights &amp; Handles</button>
        <button class:on={showGizmo} onclick={() => (showGizmo = !showGizmo)} title="Toggle 3D transform gizmo">Gizmo</button>
      </div>
      {/if}

      <span class="spacer"></span>

      {#if workspaceMode === 'stage' && isDesktopApp}
        <button
          class="studio-btn loop-btn"
          disabled={!exactLoopReady}
          onclick={() => { closeStageEditor(); requestPerfectLoopExport(layerId); }}
          title={exactLoopReady
            ? 'Export this Stage as a mathematically seamless Perfect Loop video'
            : nonExactNames.length > 0
              ? `Perfect Loop unavailable while non-looping Specters are active: ${nonExactNames.join(', ')}`
              : 'Add at least one Perfect Loop Specter to export an exact loop'}
        >Perfect Loop…</button>
      {/if}
      <button
        class="studio-btn"
        onclick={() => { closeStageEditor(); openStudio(); }}
        title="Open the Apparition Node Editor"
      >Node Editor…</button>
      <button class="done-btn" onclick={closeStageEditor} title="Return to Mapping (Esc)">Done</button>
    </header>

    {#if workspaceMode === 'creator'}
      <SpecterCreatorWorkspace
        onAddToStage={addCreatedSpecterToStage}
        onBackToStage={() => (workspaceMode = 'stage')}
        onClose={closeStageEditor}
      />
    {:else}
    <div class="workspace-body">
      <aside class="rail left-rail" aria-label="Stage scene outliner">
        <StageObjects {layerId} {params} setParam={(k, v) => setStageParam(k, v, true)} inStageEditor />
      </aside>

      <main class="viewport-stage">
        <div class="viewport-canvas-wrap">
          <div class="viewport-frame" style="aspect-ratio: {outputAspect};" bind:this={hole}>
            <StageViewportOverlay
              {layerId}
              {params}
              width={vpWidth}
              height={vpHeight}
              {showGrid}
              {showHandles}
            />
            {#if showGizmo}
              <Object3DTransformGizmo containerWidth={vpWidth} containerHeight={vpHeight} zoom={1} />
            {/if}
          </div>
        </div>
        <footer class="vp-hud">
          <span>Drag viewport: Orbit camera · Scroll: Zoom</span>
          <span>Click any Specter or Light in 3D · W Move · E Rotate/Aim · S Scale/Cone · F Reset</span>
          <span class="cam-readout">
            {Math.round(Number(params.lens ?? 35))}mm · f/{Number(params.aperture ?? 4).toFixed(1)} · {Number(params.distance ?? 7.5).toFixed(1)}m
          </span>
        </footer>
      </main>

      <aside class="rail right-rail" aria-label="Stage lighting and camera inspector">
        <div class="rail-tabs">
          <button class:on={inspectorTab === 'auto'} onclick={() => (inspectorTab = 'auto')}>
            Lighting &amp; Atmosphere {activeKind === 'light' ? '●' : ''}
          </button>
          <button class:on={inspectorTab === 'camera'} onclick={() => (inspectorTab = 'camera')}>
            Camera &amp; Lens {activeKind === 'camera' ? '●' : ''}
          </button>
        </div>

        {#if inspectorTab === 'auto'}
          <StageLighting {layerId} {params} />
        {:else}
          <section class="cam-panel">
            <span class="sub">Cinema camera &amp; lens presets</span>
            <button
              class="cam-preset-btn"
              onclick={() => {
                project.updateGPULayerParams(layerId, { ...DEFAULT_STAGE_CAMERA_RESET });
                recordDiscreteAction();
              }}
              title="Reset camera position, target, orbit, roll, and focal length"
            >⌖ Reset Camera Position &amp; Target</button>
            <div class="cam-presets">
              {#each STAGE_CAMERA_PRESETS as p (p.id)}
                <button
                  class="cam-preset-btn"
                  class:on={cameraMode === 'single' && activeCamPreset === p.id}
                  onclick={() => applyCameraPreset(p)}
                  title={p.hint}
                >{p.label}</button>
              {/each}
            </div>

            <span class="sub">Focus &amp; depth of field</span>
            <div class="focus-mode-bar" role="radiogroup" aria-label="Focus mode">
              <button
                class:on={autoFocusOn}
                onclick={() => setStageParam('rackFocus', true)}
                title="Automatically track the camera target distance"
              >Auto Focus</button>
              <button
                class:on={!autoFocusOn}
                onclick={() => {
                  project.updateGPULayerParams(layerId, {
                    rackFocus: false,
                    focusDistance: manualFocusDist,
                    rackTime: Number(params.rackTime ?? 0.75),
                  });
                  recordDiscreteAction();
                }}
                title="Manually pull focus distance or tap a Specter below"
              >Manual Focus</button>
            </div>

            {#if stageObjects.length > 0}
              <div class="focus-targets" aria-label="Rack focus to a Specter">
                {#each stageObjects as inst, idx (inst.id)}
                  <button
                    class="focus-chip"
                    onclick={() => focusOnObject(inst)}
                    title="Rack manual focus smoothly onto {objLabel(inst)} ({focusDistanceToStageObject(worldCam.position, inst.place.position).toFixed(1)}m)"
                  >⌖ {idx + 1} · {objLabel(inst)}</button>
                {/each}
              </div>
            {/if}

            <label class="param">
              <span>Focus (m)</span>
              <input
                type="range"
                min="0.4"
                max="20"
                step="0.05"
                value={manualFocusDist}
                oninput={(e) => {
                  project.updateGPULayerParams(layerId, {
                    rackFocus: false,
                    focusDistance: e.currentTarget.valueAsNumber,
                  });
                  scheduleHistorySnapshot(`stage-cam:${layerId}:focusDistance`);
                }}
              />
              <output>{manualFocusDist.toFixed(1)}m</output>
            </label>
            <label class="param">
              <span>Focus pull</span>
              <input type="range" min="0" max="3" step="0.05" value={Number(params.rackTime ?? 0.75)} oninput={(e) => setStageParam('rackTime', e.currentTarget.valueAsNumber, true)} />
              <output>{Number(params.rackTime ?? 0.75).toFixed(2)}s</output>
            </label>
            <label class="param">
              <span>Aperture</span>
              <input type="range" min="0.7" max="16" step="0.1" value={Number(params.aperture ?? 4)} oninput={(e) => setStageParam('aperture', e.currentTarget.valueAsNumber, true)} />
              <output>f/{Number(params.aperture ?? 4).toFixed(1)}</output>
            </label>
            <label class="param">
              <span>Bokeh blur</span>
              <input type="range" min="0" max="48" step="1" value={Number(params.maxCoc ?? 16)} oninput={(e) => setStageParam('maxCoc', e.currentTarget.valueAsNumber, true)} />
              <output>{Math.round(Number(params.maxCoc ?? 16))}px</output>
            </label>
            <label class="param">
              <span>Cat&apos;s-eye</span>
              <input type="range" min="0" max="1" step="0.02" value={Number(params.catsEye ?? 0)} oninput={(e) => setStageParam('catsEye', e.currentTarget.valueAsNumber, true)} />
              <output>{Number(params.catsEye ?? 0).toFixed(2)}</output>
            </label>

            <span class="sub">Camera &amp; sensor</span>
            <label class="param">
              <span>Camera rig</span>
              <select value={params.rig ?? 'orbit'} onchange={(e) => setStageParam('rig', e.currentTarget.value)}>
                <option value="orbit">Orbit</option>
                <option value="dolly">Spline dolly</option>
                <option value="look">Follow the lamp</option>
                <option value="handheld">Handheld</option>
              </select>
              <span></span>
            </label>
            <label class="param">
              <span>Sensor</span>
              <select value={Number(params.sensorWidth ?? 36)} onchange={(e) => setStageParam('sensorWidth', Number(e.currentTarget.value))}>
                {#each STAGE_SENSOR_OPTIONS as s (s.value)}
                  <option value={s.value}>{s.label}</option>
                {/each}
              </select>
              <span></span>
            </label>
            <label class="param">
              <span>Lens (mm)</span>
              <input type="range" min="18" max="135" step="1" value={Number(params.lens ?? 35)} oninput={(e) => setStageParam('lens', e.currentTarget.valueAsNumber, true)} />
              <output>{Math.round(Number(params.lens ?? 35))}</output>
            </label>
            <label class="param">
              <span>Orbit</span>
              <input type="range" min="-3.14" max="3.14" step="0.01" value={Number(params.orbit ?? 0.25)} oninput={(e) => setStageParam('orbit', e.currentTarget.valueAsNumber, true)} />
              <output>{Number(params.orbit ?? 0.25).toFixed(2)}</output>
            </label>
            <label class="param">
              <span>Distance (m)</span>
              <input type="range" min="2" max="14" step="0.05" value={Number(params.distance ?? 7.5)} oninput={(e) => setStageParam('distance', e.currentTarget.valueAsNumber, true)} />
              <output>{Number(params.distance ?? 7.5).toFixed(1)}</output>
            </label>
            <label class="param">
              <span>Height (m)</span>
              <input type="range" min="-1" max="5" step="0.05" value={Number(params.height ?? 1.1)} oninput={(e) => setStageParam('height', e.currentTarget.valueAsNumber, true)} />
              <output>{Number(params.height ?? 1.1).toFixed(1)}</output>
            </label>
            <label class="param">
              <span>Roll (°)</span>
              <input type="range" min="-180" max="180" step="0.5" value={Number(params.cameraRoll ?? 0)} oninput={(e) => setStageParam('cameraRoll', e.currentTarget.valueAsNumber, true)} />
              <output>{Number(params.cameraRoll ?? 0).toFixed(1)}°</output>
            </label>

            <span class="sub">Optical character &amp; film</span>
            <label class="param">
              <span>Motion blur</span>
              <input type="range" min="0" max="1" step="0.02" value={Number(params.shutter ?? 0)} oninput={(e) => setStageParam('shutter', e.currentTarget.valueAsNumber, true)} />
              <output>{Number(params.shutter ?? 0).toFixed(2)}</output>
            </label>
            <label class="param">
              <span>Anamorphic</span>
              <input type="range" min="0" max="1" step="0.02" value={Number(params.streak ?? 0)} oninput={(e) => setStageParam('streak', e.currentTarget.valueAsNumber, true)} />
              <output>{Number(params.streak ?? 0).toFixed(2)}</output>
            </label>
            <label class="param">
              <span>Halation</span>
              <input type="range" min="0" max="1.5" step="0.02" value={Number(params.halation ?? 0)} oninput={(e) => setStageParam('halation', e.currentTarget.valueAsNumber, true)} />
              <output>{Number(params.halation ?? 0).toFixed(2)}</output>
            </label>
            <label class="param">
              <span>Starburst</span>
              <input type="range" min="0" max="1.5" step="0.02" value={Number(params.starburst ?? 0)} oninput={(e) => setStageParam('starburst', e.currentTarget.valueAsNumber, true)} />
              <output>{Number(params.starburst ?? 0).toFixed(2)}</output>
            </label>
            <label class="param">
              <span>Dispersion</span>
              <input type="range" min="0" max="0.03" step="0.001" value={Number(params.dispersion ?? 0.002)} oninput={(e) => setStageParam('dispersion', e.currentTarget.valueAsNumber, true)} />
              <output>{Number(params.dispersion ?? 0.002).toFixed(3)}</output>
            </label>
            <label class="param">
              <span>Vignette</span>
              <input type="range" min="0" max="1.5" step="0.02" value={Number(params.vignette ?? 0.25)} oninput={(e) => setStageParam('vignette', e.currentTarget.valueAsNumber, true)} />
              <output>{Number(params.vignette ?? 0.25).toFixed(2)}</output>
            </label>
            <label class="param">
              <span>Exposure</span>
              <input type="range" min="0.1" max="3" step="0.02" value={Number(params.exposure ?? 1)} oninput={(e) => setStageParam('exposure', e.currentTarget.valueAsNumber, true)} />
              <output>{Number(params.exposure ?? 1).toFixed(2)}</output>
            </label>
            <label class="param">
              <span>Bloom</span>
              <input type="range" min="0" max="0.6" step="0.01" value={Number(params.bloom ?? 0.04)} oninput={(e) => setStageParam('bloom', e.currentTarget.valueAsNumber, true)} />
              <output>{Number(params.bloom ?? 0.04).toFixed(2)}</output>
            </label>
            <label class="param">
              <span>Cinema AgX</span>
              <input type="checkbox" checked={params.cinematic === true} onchange={(e) => setStageParam('cinematic', e.currentTarget.checked)} />
              <span></span>
            </label>
            {#if params.cinematic === true}
              <label class="param">
                <span>Tone</span>
                <select value={params.tone ?? 'punchy'} onchange={(e) => setStageParam('tone', e.currentTarget.value)}>
                  <option value="punchy">AgX Punchy</option>
                  <option value="base">AgX Neutral</option>
                  <option value="soft">AgX Soft</option>
                </select>
                <span></span>
              </label>
              <label class="param">
                <span>Film grain</span>
                <input type="range" min="0" max="1" step="0.02" value={Number(params.grain ?? 0.2)} oninput={(e) => setStageParam('grain', e.currentTarget.valueAsNumber, true)} />
                <output>{Number(params.grain ?? 0.2).toFixed(2)}</output>
              </label>
            {/if}
          </section>
        {/if}
      </aside>
    </div>
    {/if}
  </div>
{/if}

<style>
  /* Hide the underlying app while keeping layout & native render sync running,
     so the Metal IOSurface shows cleanly through the transparent center viewport. */
  :global(body.stage-editor-open > :not(.stage-editor-app)) {
    visibility: hidden;
  }

  .stage-editor-app {
    position: fixed;
    inset: 0;
    z-index: 1000;
    display: grid;
    grid-template-rows: 46px minmax(0, 1fr);
    background: transparent;
    color: #e6ebf5;
    font-family: var(--ga-font-ui, system-ui, sans-serif);
    user-select: none;
  }

  .top-bar {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 0 14px;
    background: #101218;
    border-bottom: 1px solid #242834;
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-right: 6px;
  }

  .badge {
    padding: 2px 6px;
    border-radius: 4px;
    background: #1f3170;
    border: 1px solid #5278ff;
    color: #dfe8ff;
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.08em;
  }

  .bar-group {
    display: flex;
    gap: 3px;
    padding: 2px;
    background: #171a22;
    border: 1px solid #262a36;
    border-radius: 6px;
  }

  .bar-group button {
    height: 26px;
    padding: 0 9px;
    border: 1px solid transparent;
    border-radius: 4px;
    background: transparent;
    color: #a9b1c2;
    font: inherit;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
  }

  .bar-group button:hover {
    color: #fff;
  }

  .bar-group button.on {
    background: #233368;
    border-color: #5a82ff;
    color: #eef3ff;
  }

  .cam-preset-select {
    height: 30px;
    padding: 0 9px;
    border-radius: 6px;
    border: 1px solid #262a36;
    background: #171a22;
    color: #d8dff0;
    font: inherit;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
  }

  .cam-presets {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 4px;
    margin-bottom: 4px;
  }

  .cam-preset-btn {
    padding: 5px 7px;
    border-radius: 6px;
    border: 1px solid #2c303b;
    background: #1d2028;
    color: #c8d0e0;
    font: inherit;
    font-size: 11px;
    font-weight: 600;
    text-align: left;
    cursor: pointer;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .cam-preset-btn:hover {
    border-color: #6ea8ff;
    color: #fff;
  }

  .cam-preset-btn.on {
    border-color: #6ea8ff;
    background: #1e2840;
    color: #e4ecff;
  }

  .sub {
    color: #9aa1b0;
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    margin-top: 4px;
  }

  .focus-mode-bar {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
  }

  .focus-mode-bar button {
    height: 26px;
    border-radius: 6px;
    border: 1px solid #2c303b;
    background: #1d2028;
    color: #b9bdc8;
    font: inherit;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
  }

  .focus-mode-bar button.on {
    border-color: #6ea8ff;
    background: #1e2840;
    color: #e4ecff;
  }

  .focus-targets {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .focus-chip {
    padding: 3px 7px;
    border-radius: 5px;
    border: 1px solid #2c303b;
    background: #1b202b;
    color: #cdd6ea;
    font: inherit;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    max-width: 145px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .focus-chip:hover {
    border-color: #6ea8ff;
    color: #fff;
  }

  .spacer {
    flex: 1;
  }

  .studio-btn,
  .done-btn {
    height: 28px;
    padding: 0 12px;
    border-radius: 6px;
    font: inherit;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }

  .studio-btn {
    background: #1a1f2b;
    border: 1px solid #30384a;
    color: #d6ddf0;
  }

  .studio-btn:hover:not(:disabled) {
    border-color: #6ea8ff;
    color: #fff;
  }

  .studio-btn:disabled {
    opacity: 0.42;
    cursor: not-allowed;
  }

  .loop-btn:not(:disabled) {
    border-color: #3d7a64;
    color: #b9f3dc;
  }

  .done-btn {
    background: #2b47a8;
    border: 1px solid #5a82ff;
    color: #fff;
  }

  .done-btn:hover {
    background: #3557cc;
  }

  .workspace-body {
    display: grid;
    grid-template-columns: 300px minmax(0, 1fr) 320px;
    min-height: 0;
  }

  .rail {
    background: #101218;
    padding: 10px;
    overflow-y: auto;
    min-height: 0;
  }

  .left-rail {
    border-right: 1px solid #242834;
  }

  .right-rail {
    border-left: 1px solid #242834;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .rail-tabs {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
  }

  .rail-tabs button {
    height: 28px;
    border-radius: 6px;
    border: 1px solid #282d3a;
    background: #171a22;
    color: #a9b1c2;
    font: inherit;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
  }

  .rail-tabs button.on {
    border-color: #5a82ff;
    background: #1f2b4b;
    color: #eef3ff;
  }

  .viewport-stage {
    display: grid;
    grid-template-rows: minmax(0, 1fr) 28px;
    min-height: 0;
    min-width: 0;
    background: transparent;
  }

  .viewport-canvas-wrap {
    display: grid;
    place-items: center;
    min-height: 0;
    min-width: 0;
    padding: 8px;
    background: transparent;
    overflow: hidden;
  }

  .viewport-frame {
    position: relative;
    max-width: 100%;
    max-height: 100%;
    width: 100%;
    background: transparent;
    border: 1px solid #262b38;
    border-radius: 4px;
    box-shadow: 0 0 0 9999px #090b10;
    overflow: hidden;
  }

  .vp-hud {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 0 12px;
    background: #101218;
    border-top: 1px solid #242834;
    color: #8b93a5;
    font-size: 11px;
    white-space: nowrap;
    overflow: hidden;
  }

  .cam-readout {
    font-family: var(--ga-font-mono, ui-monospace, monospace);
    color: #c2cbe0;
  }

  .cam-panel {
    padding: 10px;
    background: #15171d;
    border: 1px solid #23262f;
    border-radius: 8px;
    display: grid;
    gap: 8px;
    font-size: 12px;
  }

  .param {
    display: grid;
    grid-template-columns: 84px 1fr 44px;
    align-items: center;
    gap: 6px;
    color: #b9bdc8;
  }

  .param output {
    text-align: right;
    font-size: 11px;
    color: #9aa1b0;
  }

  .param select {
    font: inherit;
    color: inherit;
    background: #1d2028;
    border: 1px solid #2c303b;
    border-radius: 6px;
    padding: 4px 6px;
  }

  .param input[type='range'] {
    accent-color: #6ea8ff;
    min-width: 0;
  }
</style>

<!--
  Stage Lighting studio: unified scene lighting for an Apparition Stage layer.
  Apply one of 6 Director-of-Photography lighting packages, mute the Specters'
  built-in lights so every Specter shares one cohesive rig, add/edit Spotlights
  (IES profiles, barn doors, animated procedural gobos) and LTC Area Lights
  (softboxes, LED strips, beauty dishes, glowing neon tubes), and edit any
  selected light directly on the canvas with the 3D Transform Gizmo.
-->
<script lang="ts">
  import { project, recordDiscreteAction, scheduleHistorySnapshot } from '../stores/layers';
  import { THEATRICAL_GEL_OPTIONS, type TheatricalGelId } from '../forge/colorScience';
  import type { LightingRigId } from '../forge/lightingRigs';
  import {
    MAX_STAGE_AREAS,
    MAX_STAGE_SPOTS,
    STAGE_GOBO_OPTIONS,
    STAGE_IBL_OPTIONS,
    STAGE_IES_OPTIONS,
    STAGE_LIGHTING_PRESETS,
    STAGE_LIGHT_KIND_OPTIONS,
    STAGE_LIGHT_POS_MAX,
    STAGE_LIGHT_POS_MIN,
    buildLightingPresetParams,
    createDefaultStageLight,
    stageAtmosphereOf,
    stageEnvironmentOf,
    stageLightSwatch,
    stageLightingModeOf,
    stageLightsOf,
    uniqueStageLightId,
    type StageAtmosphereConfig,
    type StageEnvironmentConfig,
    type StageIblPreset,
    type StageLight,
    type StageLightKind,
    type StageLightingMode,
  } from '../forge/stageLighting';
  import { selectStageLight, stageLightSelection } from './stageSelection';

  interface Props {
    layerId: string;
    params: Record<string, any>;
  }
  let { layerId, params }: Props = $props();

  let showShaping = $state(false);
  let showEnv = $state(false);
  let message = $state('');

  const mode = $derived(stageLightingModeOf(params));
  const activePreset = $derived(typeof params.stageLightingPreset === 'string' ? params.stageLightingPreset : '');
  const lights = $derived(stageLightsOf(params));
  const selectedId = $derived($stageLightSelection[layerId] ?? null);
  const current = $derived(lights.find((l) => l.id === selectedId) ?? null);
  const env = $derived(stageEnvironmentOf(params));
  const atmos = $derived(stageAtmosphereOf(params));
  const spotCount = $derived(lights.filter((l) => l.kind === 'spot').length);
  const areaCount = $derived(lights.filter((l) => l.kind !== 'spot').length);

  function commitLights(next: StageLight[], continuous = false) {
    project.updateGPULayerParams(layerId, { stageLights: next });
    if (continuous) scheduleHistorySnapshot(`stage-light:${layerId}`);
    else recordDiscreteAction();
  }

  function setMode(next: StageLightingMode) {
    message = '';
    if (next !== 'specters' && lights.length === 0) {
      // Seed a clean starter rig so switching to Stage Rig immediately lights the scene.
      const starter = buildLightingPresetParams('caravaggio-chiaroscuro');
      project.updateGPULayerParams(layerId, { ...starter, stageLightingMode: next });
      const firstId = (starter.stageLights as StageLight[])[0]?.id ?? null;
      if (firstId) selectStageLight(layerId, firstId);
      recordDiscreteAction();
      return;
    }
    project.updateGPULayerParams(layerId, { stageLightingMode: next });
    if (next === 'specters') selectStageLight(layerId, null);
    recordDiscreteAction();
  }

  function applyPreset(rigId: LightingRigId) {
    message = '';
    const update = buildLightingPresetParams(rigId);
    project.updateGPULayerParams(layerId, update);
    const firstId = (update.stageLights as StageLight[])[0]?.id ?? null;
    if (firstId) selectStageLight(layerId, firstId);
    recordDiscreteAction();
  }

  function addLight(kind: StageLightKind) {
    message = '';
    if (kind === 'spot' && spotCount >= MAX_STAGE_SPOTS) {
      message = `Stage holds up to ${MAX_STAGE_SPOTS} spotlights.`;
      return;
    }
    if (kind !== 'spot' && areaCount >= MAX_STAGE_AREAS) {
      message = `Stage holds up to ${MAX_STAGE_AREAS} area lights.`;
      return;
    }
    const created = createDefaultStageLight(kind, lights);
    const nextMode: StageLightingMode = mode === 'specters' ? 'stage' : mode;
    project.updateGPULayerParams(layerId, {
      stageLightingMode: nextMode,
      stageLights: [...lights, created],
    });
    selectStageLight(layerId, created.id);
    recordDiscreteAction();
  }

  function patchLight(id: string, change: Partial<StageLight>, continuous = false) {
    commitLights(
      lights.map((l) => (l.id === id ? { ...l, ...change } : l)),
      continuous,
    );
  }

  function duplicateLight(id: string) {
    const src = lights.find((l) => l.id === id);
    if (!src) return;
    if (src.kind === 'spot' && spotCount >= MAX_STAGE_SPOTS) return;
    if (src.kind !== 'spot' && areaCount >= MAX_STAGE_AREAS) return;
    const copy: StageLight = {
      ...(JSON.parse(JSON.stringify(src)) as StageLight),
      id: uniqueStageLightId(lights, src.kind),
      label: `${src.label} copy`.slice(0, 48),
      position: [src.position[0] + 1.2, src.position[1], src.position[2]],
    };
    const i = lights.findIndex((l) => l.id === id);
    commitLights([...lights.slice(0, i + 1), copy, ...lights.slice(i + 1)]);
    selectStageLight(layerId, copy.id);
  }

  function removeLight(id: string) {
    const next = lights.filter((l) => l.id !== id);
    const update: Record<string, unknown> = { stageLights: next };
    if (params.stageLightSolo === id) update.stageLightSolo = '';
    project.updateGPULayerParams(layerId, update);
    if (selectedId === id) selectStageLight(layerId, next[0]?.id ?? null);
    recordDiscreteAction();
  }

  function soloLight(id: string) {
    project.updateGPULayerParams(layerId, { stageLightSolo: params.stageLightSolo === id ? '' : id });
    recordDiscreteAction();
  }

  function patchEnv(change: Partial<StageEnvironmentConfig>, continuous = false) {
    project.updateGPULayerParams(layerId, { stageEnv: { ...env, ...change } });
    if (continuous) scheduleHistorySnapshot(`stage-env:${layerId}`);
    else recordDiscreteAction();
  }

  function patchAtmos(change: Partial<StageAtmosphereConfig>, continuous = false) {
    project.updateGPULayerParams(layerId, { stageAtmosphere: { ...atmos, ...change } });
    if (continuous) scheduleHistorySnapshot(`stage-atmos:${layerId}`);
    else recordDiscreteAction();
  }

  function setAxis(light: StageLight, field: 'position' | 'target', idx: 0 | 1 | 2, v: number) {
    const vec: [number, number, number] = [...light[field]];
    vec[idx] = v;
    patchLight(light.id, { [field]: vec }, true);
  }

  function setBarnDoor(light: StageLight, idx: 0 | 1 | 2 | 3, v: number) {
    const doors: [number, number, number, number] = [...(light.barnDoors ?? [0, 0, 0, 0])];
    doors[idx] = v;
    patchLight(light.id, { barnDoors: doors }, true);
  }

  const radToDeg = (r: number) => Math.round((r * 180) / Math.PI);
  const degToRad = (d: number) => Math.round(((d * Math.PI) / 180) * 1000) / 1000;
  const kindGlyph = (k: StageLightKind) => STAGE_LIGHT_KIND_OPTIONS.find((o) => o.value === k)?.glyph ?? '☀';
</script>

<section class="stage-lighting" aria-label="Stage lighting">
  <header>
    <strong>Stage lighting</strong>
    <small>{spotCount} spots · {areaCount} area</small>
  </header>

  <div class="mode-bar" role="radiogroup" aria-label="Stage lighting source">
    <button
      class:on={mode === 'stage'}
      onclick={() => setMode('stage')}
      title="Use only the Stage rig — ignores each Specter's built-in lights so every Specter shares one cohesive lighting setup"
    >Stage Rig</button>
    <button
      class:on={mode === 'blend'}
      onclick={() => setMode('blend')}
      title="Combine Stage lights with each Specter's own built-in lights"
    >Blend</button>
    <button
      class:on={mode === 'specters'}
      onclick={() => setMode('specters')}
      title="Each Specter brings its own built-in lighting"
    >Specters Only</button>
  </div>

  <div class="presets-block">
    <span class="sub">Lighting packages</span>
    <div class="presets">
      {#each STAGE_LIGHTING_PRESETS as p (p.id)}
        <button
          class="preset"
          class:on={mode !== 'specters' && activePreset === p.id}
          onclick={() => applyPreset(p.id)}
          title="{p.label}: {p.mood}"
        >
          <span class="swatches" aria-hidden="true">
            {#each p.swatches as hex}<i style="background:{hex}"></i>{/each}
          </span>
          <span class="preset-name">{p.label}</span>
        </button>
      {/each}
    </div>
  </div>

  {#if mode !== 'specters'}
    <div class="add-row" aria-label="Add a light to the Stage">
      {#each STAGE_LIGHT_KIND_OPTIONS as k (k.value)}
        <button onclick={() => addLight(k.value)} title="Add {k.label}">+ {k.label}</button>
      {/each}
    </div>

    {#if message}<p class="msg" role="status">{message}</p>{/if}

    {#if lights.length > 0}
      <ul class="light-list">
        {#each lights as l (l.id)}
          <li class:on={selectedId === l.id} class:dim={!l.enabled || (params.stageLightSolo && params.stageLightSolo !== l.id)}>
            <button
              class="row-btn"
              onclick={() => selectStageLight(layerId, selectedId === l.id ? null : l.id)}
              title="Click to edit and attach the 3D gizmo to {l.label}"
            >
              <span class="swatch" style="background:{stageLightSwatch(l)}"></span>
              <span class="glyph" aria-hidden="true">{kindGlyph(l.kind)}</span>
              <span class="lbl">{l.label}</span>
            </button>
            <span class="tools">
              <button title={params.stageLightSolo === l.id ? 'Unsolo' : 'Solo'} class:lit={params.stageLightSolo === l.id} onclick={() => soloLight(l.id)}>S</button>
              <button title={l.enabled ? 'Mute' : 'Enable'} onclick={() => patchLight(l.id, { enabled: !l.enabled })}>{l.enabled ? '●' : '◌'}</button>
              <button title="Duplicate" onclick={() => duplicateLight(l.id)}>⧉</button>
              <button class="danger" title="Delete" onclick={() => removeLight(l.id)}>×</button>
            </span>
          </li>
        {/each}
      </ul>
    {/if}

    {#if current}
      <div class="inspector">
        <div class="row-head">
          <input
            class="name-input"
            value={current.label}
            aria-label="Light name"
            onchange={(e) => patchLight(current.id, { label: e.currentTarget.value.trim() || current.label })}
          />
          <button onclick={() => patchLight(current.id, { target: [0, 1.1, 0] })} title="Point this light at Stage center">Aim Center</button>
        </div>

        <span class="sub">Position (m) · or drag with canvas Move gizmo</span>
        <div class="xyz">
          {#each ['X', 'Y', 'Z'] as axis, idx}
            <label>
              <span>{axis}</span>
              <input
                type="number"
                min={STAGE_LIGHT_POS_MIN}
                max={STAGE_LIGHT_POS_MAX}
                step="0.1"
                value={current.position[idx]}
                onchange={(e) => {
                  const v = e.currentTarget.valueAsNumber;
                  if (Number.isFinite(v)) setAxis(current, 'position', idx as 0 | 1 | 2, v);
                }}
              />
            </label>
          {/each}
        </div>

        <span class="sub">Aim Target (m) · or drag with canvas Aim gizmo</span>
        <div class="xyz">
          {#each ['X', 'Y', 'Z'] as axis, idx}
            <label>
              <span>{axis}</span>
              <input
                type="number"
                min={STAGE_LIGHT_POS_MIN}
                max={STAGE_LIGHT_POS_MAX}
                step="0.1"
                value={current.target[idx]}
                onchange={(e) => {
                  const v = e.currentTarget.valueAsNumber;
                  if (Number.isFinite(v)) setAxis(current, 'target', idx as 0 | 1 | 2, v);
                }}
              />
            </label>
          {/each}
        </div>

        <label class="param">
          <span>Intensity</span>
          <input
            type="range"
            min="0"
            max={current.kind === 'spot' ? 4500 : 80}
            step={current.kind === 'spot' ? 10 : 0.5}
            value={current.intensity}
            oninput={(e) => patchLight(current.id, { intensity: e.currentTarget.valueAsNumber }, true)}
          />
          <output>{Math.round(current.intensity)}</output>
        </label>

        <label class="param">
          <span>Kelvin</span>
          <input
            type="range"
            min="1500"
            max="12000"
            step="100"
            value={current.kelvin ?? 5600}
            oninput={(e) => patchLight(current.id, { kelvin: e.currentTarget.valueAsNumber, color: undefined }, true)}
          />
          <output>{Math.round(current.kelvin ?? 5600)}K</output>
        </label>

        <label class="param">
          <span>Gel</span>
          <select
            value={current.gel ?? 'none'}
            onchange={(e) => patchLight(current.id, { gel: e.currentTarget.value as TheatricalGelId, color: undefined })}
          >
            {#each THEATRICAL_GEL_OPTIONS as g (g.value)}
              <option value={g.value}>{g.label}</option>
            {/each}
          </select>
          <span class="swatch-lg" style="background:{stageLightSwatch(current)}"></span>
        </label>

        {#if current.kind === 'spot'}
          <label class="param">
            <span>Cone (°)</span>
            <input
              type="range"
              min="6"
              max="145"
              step="1"
              value={radToDeg((current.angle ?? 0.45) * 2)}
              oninput={(e) => {
                const outer = degToRad(e.currentTarget.valueAsNumber / 2);
                const inner = Math.min(current.innerAngle ?? outer * 0.45, outer * 0.95);
                patchLight(current.id, { angle: outer, innerAngle: inner }, true);
              }}
            />
            <output>{radToDeg((current.angle ?? 0.45) * 2)}°</output>
          </label>

          <label class="param">
            <span>Hotspot</span>
            <input
              type="range"
              min="0.05"
              max="0.95"
              step="0.02"
              value={Math.min(0.95, Math.max(0.05, (current.innerAngle ?? 0.2) / Math.max(0.04, current.angle ?? 0.45)))}
              oninput={(e) => {
                const outer = current.angle ?? 0.45;
                patchLight(current.id, { innerAngle: Math.round(outer * e.currentTarget.valueAsNumber * 1000) / 1000 }, true);
              }}
            />
            <output>{Math.round(((current.innerAngle ?? 0.2) / Math.max(0.04, current.angle ?? 0.45)) * 100)}%</output>
          </label>

          <label class="param">
            <span>IES Profile</span>
            <select
              value={current.iesProfile ?? 'uniform'}
              onchange={(e) => patchLight(current.id, { iesProfile: e.currentTarget.value })}
            >
              {#each STAGE_IES_OPTIONS as o (o.value)}
                <option value={o.value}>{o.label}</option>
              {/each}
            </select>
            <span></span>
          </label>

          <label class="param">
            <span>Gobo</span>
            <select
              value={current.procGobo ?? ''}
              onchange={(e) => patchLight(current.id, { procGobo: e.currentTarget.value })}
            >
              {#each STAGE_GOBO_OPTIONS as g (g.value)}
                <option value={g.value}>{g.label}</option>
              {/each}
            </select>
            <span></span>
          </label>

          {#if current.procGobo}
            <label class="param">
              <span>Gobo amount</span>
              <input type="range" min="0" max="1" step="0.02" value={current.goboAmount ?? 0.85} oninput={(e) => patchLight(current.id, { goboAmount: e.currentTarget.valueAsNumber }, true)} />
              <output>{(current.goboAmount ?? 0.85).toFixed(2)}</output>
            </label>
            <label class="param">
              <span>Gobo scale</span>
              <input type="range" min="0.25" max="4" step="0.05" value={current.goboScale ?? 1} oninput={(e) => patchLight(current.id, { goboScale: e.currentTarget.valueAsNumber }, true)} />
              <output>{(current.goboScale ?? 1).toFixed(2)}</output>
            </label>
            <label class="param">
              <span>Gobo speed</span>
              <input type="range" min="-2" max="2" step="0.05" value={current.goboSpeed ?? 0.35} oninput={(e) => patchLight(current.id, { goboSpeed: e.currentTarget.valueAsNumber }, true)} />
              <output>{(current.goboSpeed ?? 0.35).toFixed(2)}</output>
            </label>
            <label class="param">
              <span>Gobo blur</span>
              <input type="range" min="0" max="3" step="0.05" value={current.goboBlur ?? 0} oninput={(e) => patchLight(current.id, { goboBlur: e.currentTarget.valueAsNumber }, true)} />
              <output>{(current.goboBlur ?? 0).toFixed(2)}</output>
            </label>
          {/if}

          <label class="param">
            <span>Shadows</span>
            <input type="checkbox" checked={current.shadow !== false} onchange={(e) => patchLight(current.id, { shadow: e.currentTarget.checked })} />
            <span></span>
          </label>

          <button class="fold-btn" onclick={() => (showShaping = !showShaping)}>
            {showShaping ? '▾' : '▸'} Beam Shaping (Frost, Iris, Barn Doors)
          </button>
          {#if showShaping}
            <label class="param">
              <span>Softness</span>
              <input type="range" min="0" max="4" step="0.05" value={current.softness ?? 1.4} oninput={(e) => patchLight(current.id, { softness: e.currentTarget.valueAsNumber }, true)} />
              <output>{(current.softness ?? 1.4).toFixed(2)}</output>
            </label>
            <label class="param">
              <span>Frost</span>
              <input type="range" min="0" max="1" step="0.02" value={current.frost ?? 0} oninput={(e) => patchLight(current.id, { frost: e.currentTarget.valueAsNumber }, true)} />
              <output>{(current.frost ?? 0).toFixed(2)}</output>
            </label>
            <label class="param">
              <span>Iris</span>
              <input type="range" min="0.05" max="1" step="0.02" value={current.iris ?? 1} oninput={(e) => patchLight(current.id, { iris: e.currentTarget.valueAsNumber }, true)} />
              <output>{(current.iris ?? 1).toFixed(2)}</output>
            </label>
            {#each ['Barn Top', 'Barn Bot', 'Barn Left', 'Barn Right'] as doorLabel, di}
              <label class="param">
                <span>{doorLabel}</span>
                <input type="range" min="0" max="0.9" step="0.02" value={current.barnDoors?.[di] ?? 0} oninput={(e) => setBarnDoor(current, di as 0 | 1 | 2 | 3, e.currentTarget.valueAsNumber)} />
                <output>{(current.barnDoors?.[di] ?? 0).toFixed(2)}</output>
              </label>
            {/each}
          {/if}
        {:else}
          {#if current.kind !== 'disc'}
            <label class="param">
              <span>{current.kind === 'tube' ? 'Length' : 'Width'}</span>
              <input type="range" min="0.15" max="10" step="0.05" value={current.width ?? 2} oninput={(e) => patchLight(current.id, { width: e.currentTarget.valueAsNumber }, true)} />
              <output>{(current.width ?? 2).toFixed(2)}</output>
            </label>
          {/if}
          {#if current.kind === 'rect' || current.kind === 'strip'}
            <label class="param">
              <span>Height</span>
              <input type="range" min="0.15" max="10" step="0.05" value={current.height ?? 1.6} oninput={(e) => patchLight(current.id, { height: e.currentTarget.valueAsNumber }, true)} />
              <output>{(current.height ?? 1.6).toFixed(2)}</output>
            </label>
          {/if}
          {#if current.kind === 'disc' || current.kind === 'tube'}
            <label class="param">
              <span>Radius</span>
              <input type="range" min="0.02" max={current.kind === 'disc' ? 4 : 0.4} step="0.01" value={current.radius ?? (current.kind === 'disc' ? 0.85 : 0.055)} oninput={(e) => patchLight(current.id, { radius: e.currentTarget.valueAsNumber }, true)} />
              <output>{(current.radius ?? 0.5).toFixed(2)}</output>
            </label>
          {/if}
          <label class="param">
            <span>Roll (°)</span>
            <input type="range" min="-180" max="180" step="1" value={current.roll ?? 0} oninput={(e) => patchLight(current.id, { roll: e.currentTarget.valueAsNumber }, true)} />
            <output>{Math.round(current.roll ?? 0)}°</output>
          </label>
          <label class="param">
            <span>Visible</span>
            <input type="range" min="0" max="2.5" step="0.05" value={current.visible ?? 0} oninput={(e) => patchLight(current.id, { visible: e.currentTarget.valueAsNumber }, true)} />
            <output>{(current.visible ?? 0).toFixed(2)}</output>
          </label>
          <label class="param">
            <span>Two-sided</span>
            <input type="checkbox" checked={!!current.twoSided} onchange={(e) => patchLight(current.id, { twoSided: e.currentTarget.checked })} />
            <span></span>
          </label>
        {/if}
      </div>
    {/if}

    <button class="fold-btn" onclick={() => (showEnv = !showEnv)}>
      {showEnv ? '▾' : '▸'} Environment, Sky &amp; Atmosphere
    </button>
    {#if showEnv}
      <div class="inspector">
        <label class="param">
          <span>3D Skydome</span>
          <select
            value={env.skydome?.mode ?? 'none'}
            onchange={(e) => {
              const m = e.currentTarget.value as NonNullable<StageEnvironmentConfig['skydome']>['mode'];
              patchEnv({ skydome: { ...(env.skydome ?? { intensity: 1.15, speed: 1, rotation: 0, scale: 1 }), mode: m } });
            }}
          >
            <option value="none">Off (Inherit / Studio)</option>
            <option value="aurora">Aurora Borealis</option>
            <option value="nebula">Deep Space Nebula</option>
            <option value="sunset-clouds">Volumetric Sunset Clouds</option>
            <option value="stained-glass">Cathedral Stained Glass</option>
            <option value="underwater-caustics">Underwater Caustics</option>
            <option value="cyber-rain">Cyberpunk Neon Rain</option>
            <option value="holodeck">Sci-Fi Holodeck Grid</option>
            <option value="sumi-sky">Sumi-e Ink Wash Sky</option>
          </select>
          <span></span>
        </label>
        {#if env.skydome && env.skydome.mode !== 'none'}
          <label class="param">
            <span>Dome Glow</span>
            <input type="range" min="0.1" max="3.5" step="0.05" value={env.skydome.intensity ?? 1.15} oninput={(e) => patchEnv({ skydome: { ...env.skydome!, intensity: e.currentTarget.valueAsNumber } }, true)} />
            <output>{(env.skydome.intensity ?? 1.15).toFixed(2)}</output>
          </label>
          <label class="param">
            <span>Dome Speed</span>
            <input type="range" min="-4" max="4" step="0.05" value={env.skydome.speed ?? 1} oninput={(e) => patchEnv({ skydome: { ...env.skydome!, speed: e.currentTarget.valueAsNumber } }, true)} />
            <output>{(env.skydome.speed ?? 1).toFixed(2)}</output>
          </label>
        {/if}

        <label class="param">
          <span>Environment</span>
          <select value={env.mode} onchange={(e) => patchEnv({ mode: e.currentTarget.value as StageEnvironmentConfig['mode'] })}>
            <option value="inherit">Inherit from Specters</option>
            <option value="ibl">IBL Studio Room</option>
            <option value="physical-sky">Physical Sky</option>
          </select>
          <span></span>
        </label>

        {#if env.mode === 'ibl'}
          <label class="param">
            <span>Room</span>
            <select value={env.preset ?? 'studio-softbox'} onchange={(e) => patchEnv({ preset: e.currentTarget.value as StageIblPreset })}>
              {#each STAGE_IBL_OPTIONS as r (r.value)}
                <option value={r.value}>{r.label}</option>
              {/each}
            </select>
            <span></span>
          </label>
          <label class="param">
            <span>Room level</span>
            <input type="range" min="0" max="3" step="0.05" value={env.intensity ?? 1} oninput={(e) => patchEnv({ intensity: e.currentTarget.valueAsNumber }, true)} />
            <output>{(env.intensity ?? 1).toFixed(2)}</output>
          </label>
          <label class="param">
            <span>Room turn</span>
            <input type="range" min="-3.14" max="3.14" step="0.05" value={env.rotation ?? 0} oninput={(e) => patchEnv({ rotation: e.currentTarget.valueAsNumber }, true)} />
            <output>{(env.rotation ?? 0).toFixed(2)}</output>
          </label>
        {:else if env.mode === 'physical-sky'}
          <label class="param">
            <span>Sun height</span>
            <input type="range" min="-10" max="85" step="1" value={env.sunElevationDeg ?? 18} oninput={(e) => patchEnv({ sunElevationDeg: e.currentTarget.valueAsNumber }, true)} />
            <output>{Math.round(env.sunElevationDeg ?? 18)}°</output>
          </label>
          <label class="param">
            <span>Sun angle</span>
            <input type="range" min="-180" max="180" step="1" value={env.sunAzimuthDeg ?? -35} oninput={(e) => patchEnv({ sunAzimuthDeg: e.currentTarget.valueAsNumber }, true)} />
            <output>{Math.round(env.sunAzimuthDeg ?? -35)}°</output>
          </label>
          <label class="param">
            <span>Clouds</span>
            <input type="range" min="0" max="1" step="0.02" value={env.cloudCover ?? 0.25} oninput={(e) => patchEnv({ cloudCover: e.currentTarget.valueAsNumber }, true)} />
            <output>{(env.cloudCover ?? 0.25).toFixed(2)}</output>
          </label>
          <label class="param">
            <span>Eclipse</span>
            <input type="range" min="0" max="1" step="0.02" value={env.eclipse ?? 0} oninput={(e) => patchEnv({ eclipse: e.currentTarget.valueAsNumber }, true)} />
            <output>{(env.eclipse ?? 0).toFixed(2)}</output>
          </label>
        {/if}

        <label class="param">
          <span>Haze</span>
          <input type="range" min="0" max="0.12" step="0.002" value={atmos.fogDensity ?? 0.01} oninput={(e) => patchAtmos({ fogDensity: e.currentTarget.valueAsNumber }, true)} />
          <output>{(atmos.fogDensity ?? 0.01).toFixed(3)}</output>
        </label>
        <label class="param">
          <span>Floor mist</span>
          <input type="range" min="0" max="1" step="0.02" value={atmos.mist ?? 0} oninput={(e) => patchAtmos({ mist: e.currentTarget.valueAsNumber }, true)} />
          <output>{(atmos.mist ?? 0).toFixed(2)}</output>
        </label>
        <label class="param">
          <span>Halation</span>
          <input type="range" min="0" max="1.2" step="0.02" value={atmos.halation ?? 0} oninput={(e) => patchAtmos({ halation: e.currentTarget.valueAsNumber }, true)} />
          <output>{(atmos.halation ?? 0).toFixed(2)}</output>
        </label>
        <label class="param">
          <span>Starburst</span>
          <input type="range" min="0" max="1.2" step="0.02" value={atmos.starburst ?? 0} oninput={(e) => patchAtmos({ starburst: e.currentTarget.valueAsNumber }, true)} />
          <output>{(atmos.starburst ?? 0).toFixed(2)}</output>
        </label>
        <label class="param">
          <span>HDR Denoise</span>
          <input type="range" min="0" max="1" step="0.02" value={atmos.denoise ?? 0.25} oninput={(e) => patchAtmos({ denoise: e.currentTarget.valueAsNumber }, true)} />
          <output>{Math.round((atmos.denoise ?? 0.25) * 100)}%</output>
        </label>
      </div>
    {/if}
  {/if}
</section>

<style>
  .stage-lighting {
    padding: 10px;
    background: #15171d;
    border: 1px solid #23262f;
    border-radius: 8px;
    font-size: 12px;
    display: grid;
    gap: 8px;
    margin-top: 8px;
  }
  header {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
  }
  small {
    color: #9aa1b0;
  }
  .sub {
    color: #9aa1b0;
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }
  .mode-bar {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 3px;
  }
  .mode-bar button.on,
  .preset.on {
    border-color: #6ea8ff;
    background: #1e2840;
    color: #e4ecff;
  }
  .presets-block {
    display: grid;
    gap: 5px;
  }
  .presets {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 4px;
  }
  .preset {
    display: flex;
    align-items: center;
    gap: 6px;
    text-align: left;
    padding: 5px 7px;
  }
  .preset-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 11px;
  }
  .swatches {
    display: inline-flex;
    gap: 2px;
    flex: 0 0 auto;
  }
  .swatches i {
    width: 6px;
    height: 12px;
    border-radius: 2px;
    display: block;
  }
  .add-row {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .add-row button {
    font-size: 11px;
    padding: 3px 7px;
  }
  .light-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 2px;
  }
  .light-list li {
    display: flex;
    align-items: center;
    gap: 4px;
    border-radius: 6px;
    padding: 2px;
  }
  .light-list li.on {
    background: #222839;
  }
  .light-list li.dim .row-btn {
    opacity: 0.45;
  }
  .row-btn {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    text-align: left;
  }
  .swatch {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    flex: 0 0 auto;
  }
  .swatch-lg {
    width: 18px;
    height: 18px;
    border-radius: 4px;
    border: 1px solid #2c303b;
    justify-self: end;
  }
  .glyph {
    opacity: 0.75;
    font-size: 11px;
    flex: 0 0 auto;
  }
  .lbl {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tools {
    display: flex;
    gap: 2px;
  }
  .tools button {
    width: 22px;
    padding: 2px 0;
  }
  .lit {
    border-color: #6ea8ff;
    color: #cfe0ff;
  }
  .inspector {
    display: grid;
    gap: 7px;
    border-top: 1px solid #23262f;
    padding-top: 8px;
  }
  .row-head {
    display: flex;
    gap: 6px;
  }
  .name-input {
    flex: 1;
    min-width: 0;
    font: inherit;
    color: inherit;
    background: #1d2028;
    border: 1px solid #2c303b;
    border-radius: 6px;
    padding: 4px 6px;
  }
  .xyz {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
  }
  .xyz label {
    display: grid;
    gap: 2px;
    color: #9aa1b0;
  }
  .param {
    display: grid;
    grid-template-columns: 82px 1fr 44px;
    align-items: center;
    gap: 6px;
    color: #b9bdc8;
  }
  .param output {
    text-align: right;
    font-size: 11px;
    color: #9aa1b0;
  }
  .fold-btn {
    text-align: left;
    font-size: 11px;
    color: #b9bdc8;
    background: transparent;
    border-style: dashed;
  }
  .msg {
    margin: 0;
    color: #f0c05a;
  }
  button,
  select,
  input[type='number'] {
    font: inherit;
    color: inherit;
    background: #1d2028;
    border: 1px solid #2c303b;
    border-radius: 6px;
    padding: 4px 6px;
    min-width: 0;
  }
  button {
    cursor: pointer;
  }
  button:hover {
    border-color: #6ea8ff;
  }
  .danger:hover {
    border-color: #e88a7a;
  }
  input[type='range'] {
    accent-color: #6ea8ff;
    min-width: 0;
  }
</style>

<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { project } from '../stores/layers';
  import type {
    WLEDColorCalibration,
    WLEDColorSamplingMode,
    WLEDController,
    WLEDLedSource,
    WLEDMappingConfig,
    WLEDMappingMode,
    WLEDNormalizedPoint,
    WLEDScanAxis,
    WLEDSourceRegion,
    WLEDTestPattern,
    WLEDRange,
  } from '../types';
  import {
    buildWLEDBasePoints,
    createDefaultWLEDMapping,
    resolveWLEDMapping,
    resolveWLEDSourceRegion,
  } from '../wled/mapping';
  import { wledTelemetry } from '../wled/sender';
  import { DEFAULT_LED_DARK_LEVEL } from '../wled/ledSource';
  import { effectsTouchOutput } from '../wled/effects';
  import { drawLEDMapPreview } from '../wled/mapPreview';

  export let controller: WLEDController;
  export let onRemove: () => void = () => {};

  type PanelTab = 'map' | 'color' | 'test';
  let activeTab: PanelTab = 'map';
  let mapCanvas: HTMLCanvasElement;
  let resizeObserver: ResizeObserver | null = null;
  let drawFrame = 0;
  let selectedPoint = 0;
  let draggingPoint = false;

  $: mapping = {
    ...createDefaultWLEDMapping(),
    ...(controller.mapping ?? {}),
    sourceRegion: resolveWLEDSourceRegion(controller.mapping?.sourceRegion),
  } as WLEDMappingConfig;
  $: calibration = {
    redGain: 1,
    greenGain: 1,
    blueGain: 1,
    saturation: 1,
    blackThreshold: 0,
    smoothing: 0,
    colorMatrix: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    ...(controller.calibration ?? {}),
  } as Required<WLEDColorCalibration>;
  $: resolved = resolveWLEDMapping(controller.ledCount, mapping, 16 / 9);
  $: matrixRows = Math.ceil(Math.max(1, controller.ledCount) / Math.max(1, mapping.columns ?? 8));
  $: telemetry = $wledTelemetry[controller.id];
  $: if (mapCanvas && controller) scheduleDraw();
  // While the Timeline's LED rows drive this controller, the map shows what is sent.
  $: timelineColors = telemetry?.timeline ? telemetry.pixels : undefined;
  $: if (mapCanvas && timelineColors) scheduleDraw();

  function clamp(value: number, min = 0, max = 1): number {
    if (!Number.isFinite(value)) return min;
    return Math.max(min, Math.min(max, value));
  }

  $: ledSource = controller.ledSource ?? 'picture';
  $: darkLevel = controller.darkLevel ?? DEFAULT_LED_DARK_LEVEL;
  // Whether an LED FX would reach this strip (latched, or auto-play on).
  $: ledFxReady = effectsTouchOutput(controller, $project.wledGroups ?? [], $project.wledEffects ?? [], $project.wledEffectAutomation);

  function updateController(fields: Partial<WLEDController>) {
    project.updateWLEDController(controller.id, fields);
  }

  function updateMapping(fields: Partial<WLEDMappingConfig>) {
    const current = {
      ...createDefaultWLEDMapping(),
      ...(controller.mapping ?? {}),
      sourceRegion: resolveWLEDSourceRegion(controller.mapping?.sourceRegion),
    };
    updateController({ mapping: { ...current, ...fields } });
  }

  function updateRegion(fields: Partial<WLEDSourceRegion>) {
    const region = resolveWLEDSourceRegion({
      ...resolveWLEDSourceRegion(controller.mapping?.sourceRegion),
      ...fields,
    });
    updateMapping({ sourceRegion: region });
  }

  function updateCalibration(fields: Partial<WLEDColorCalibration>) {
    updateController({
      calibration: {
        redGain: 1,
        greenGain: 1,
        blueGain: 1,
        saturation: 1,
        blackThreshold: 0,
        smoothing: 0,
        colorMatrix: [1, 0, 0, 0, 1, 0, 0, 0, 1],
        ...(controller.calibration ?? {}),
        ...fields,
      },
    });
  }

  function addRange() {
    const ranges = controller.ranges ?? [];
    const last = ranges[ranges.length - 1];
    const start = last ? Math.min(controller.ledCount - 1, last.start + last.count) : 0;
    const count = Math.max(1, Math.min(controller.ledCount - start, Math.ceil(controller.ledCount / 2)));
    updateController({
      ranges: [...ranges, {
        id: `wled-range-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        name: `Strip ${ranges.length + 1}`,
        start,
        count,
      }],
    });
  }

  function updateRange(rangeId: string, fields: Partial<WLEDRange>) {
    updateController({
      ranges: (controller.ranges ?? []).map(range => {
        if (range.id !== rangeId) return range;
        const nextStart = Math.max(0, Math.min(controller.ledCount - 1, Math.floor(fields.start ?? range.start)));
        const nextCount = Math.max(1, Math.min(controller.ledCount - nextStart, Math.floor(fields.count ?? range.count)));
        return { ...range, ...fields, start: nextStart, count: nextCount, id: range.id };
      }),
    });
  }

  function removeRange(rangeId: string) {
    updateController({ ranges: (controller.ranges ?? []).filter(range => range.id !== rangeId) });
  }

  function updateMatrixCell(index: number, value: number) {
    const colorMatrix = [...(calibration.colorMatrix ?? [1, 0, 0, 0, 1, 0, 0, 0, 1])];
    colorMatrix[index] = Number.isFinite(value) ? value : index % 4 === 0 ? 1 : 0;
    updateCalibration({ colorMatrix });
  }

  function setMappingMode(mode: WLEDMappingMode) {
    if (mode !== 'custom') {
      updateMapping({ mode });
      return;
    }
    const points = buildWLEDBasePoints(controller.ledCount, mapping, 16 / 9);
    updateMapping({ mode, points });
  }

  function setAxis(axis: WLEDScanAxis) {
    updateMapping({ axis });
  }

  function resetMapping() {
    selectedPoint = 0;
    updateController({ mapping: createDefaultWLEDMapping() });
  }

  function makeCustomFromCurrent() {
    const points = buildWLEDBasePoints(controller.ledCount, mapping, 16 / 9);
    updateMapping({ mode: 'custom', points });
  }

  function rotateCustomPoints() {
    const points = buildWLEDBasePoints(controller.ledCount, mapping, 16 / 9)
      .map(point => ({ x: 1 - point.y, y: point.x }));
    updateMapping({ mode: 'custom', points });
  }

  function centerCustomPoints() {
    const points = buildWLEDBasePoints(controller.ledCount, { ...mapping, mode: 'auto-grid' }, 16 / 9);
    updateMapping({
      mode: 'custom',
      points,
      reverse: false,
      flipX: false,
      flipY: false,
    });
  }

  function scheduleDraw() {
    cancelAnimationFrame(drawFrame);
    drawFrame = requestAnimationFrame(drawMap);
  }

  function drawMap() {
    if (!mapCanvas) return;
    drawLEDMapPreview(mapCanvas, {
      points: resolved.points,
      sourceRegion: resolved.sourceRegion,
      selectedPoint,
      colors: timelineColors,
    });
  }

  function pointerPosition(event: PointerEvent): { x: number; y: number; width: number; height: number } {
    const rect = mapCanvas.getBoundingClientRect();
    return {
      x: clamp((event.clientX - rect.left) / rect.width),
      y: clamp((event.clientY - rect.top) / rect.height),
      width: rect.width,
      height: rect.height,
    };
  }

  function handleMapPointerDown(event: PointerEvent) {
    const pointer = pointerPosition(event);
    let nearest = -1;
    let nearestDistance = 18;
    resolved.points.forEach((point, index) => {
      const distance = Math.hypot(
        (point.x - pointer.x) * pointer.width,
        (point.y - pointer.y) * pointer.height
      );
      if (distance < nearestDistance) {
        nearest = index;
        nearestDistance = distance;
      }
    });
    if (nearest < 0) return;
    selectedPoint = nearest;
    draggingPoint = mapping.mode === 'custom';
    mapCanvas.setPointerCapture(event.pointerId);
    scheduleDraw();
  }

  function handleMapPointerMove(event: PointerEvent) {
    if (!draggingPoint || mapping.mode !== 'custom') return;
    const pointer = pointerPosition(event);
    const region = resolveWLEDSourceRegion(mapping.sourceRegion);
    let x = clamp((pointer.x - region.x) / region.width);
    let y = clamp((pointer.y - region.y) / region.height);
    if (mapping.flipX) x = 1 - x;
    if (mapping.flipY) y = 1 - y;

    const points = buildWLEDBasePoints(controller.ledCount, mapping, 16 / 9);
    const sourceIndex = mapping.reverse ? points.length - 1 - selectedPoint : selectedPoint;
    points[sourceIndex] = { x, y };
    updateMapping({ points });
  }

  function handleMapPointerUp(event: PointerEvent) {
    draggingPoint = false;
    if (mapCanvas?.hasPointerCapture(event.pointerId)) mapCanvas.releasePointerCapture(event.pointerId);
  }

  onMount(() => {
    resizeObserver = new ResizeObserver(scheduleDraw);
    resizeObserver.observe(mapCanvas);
    scheduleDraw();
  });

  onDestroy(() => {
    resizeObserver?.disconnect();
    cancelAnimationFrame(drawFrame);
  });
</script>

<article data-help-page="wled" class="wled-card">
  <header class="controller-header">
    <label class="power-toggle" title="Send LED data">
      <input
        type="checkbox"
        checked={controller.enabled}
        onchange={(event) => updateController({ enabled: (event.target as HTMLInputElement).checked })}
      />
      <span></span>
    </label>
    <input
      class="name-input"
      type="text"
      value={controller.name}
      onchange={(event) => updateController({ name: (event.target as HTMLInputElement).value })}
      aria-label="Controller name"
    />
    <span class:live={controller.enabled} class="controller-state">
      {controller.enabled ? 'Live' : 'Off'}
    </span>
    <button class="remove-button" onclick={onRemove} title="Remove controller">×</button>
  </header>

  <div class="connection-grid">
    <label>
      <span>IP address</span>
      <input
        type="text"
        value={controller.ipAddr}
        placeholder="192.168.1.50"
        onchange={(event) => updateController({ ipAddr: (event.target as HTMLInputElement).value })}
      />
    </label>
    <label>
      <span>Port</span>
      <input
        type="number"
        min="1"
        max="65535"
        value={controller.port}
        onchange={(event) => updateController({ port: Number.parseInt((event.target as HTMLInputElement).value) || 21324 })}
      />
    </label>
    <label>
      <span>LED count</span>
      <input
        type="number"
        min="1"
        max="490"
        value={controller.ledCount}
        onchange={(event) => updateController({
          ledCount: Math.max(1, Math.min(490, Number.parseInt((event.target as HTMLInputElement).value) || 1)),
        })}
      />
    </label>
  </div>

  <nav class="panel-tabs" aria-label="LED controller settings">
    <button class:active={activeTab === 'map'} onclick={() => activeTab = 'map'}>Map</button>
    <button class:active={activeTab === 'color'} onclick={() => activeTab = 'color'}>Color</button>
    <button class:active={activeTab === 'test'} onclick={() => activeTab = 'test'}>Test</button>
  </nav>

  {#if activeTab === 'map'}
    <section class="panel-body">
      <div class="mode-row">
        {#each [
          ['auto-grid', 'Auto'],
          ['strip', 'Strip'],
          ['matrix', 'Matrix'],
          ['custom', 'Custom'],
        ] as option}
          <button class="secondary-btn"
            class:active={mapping.mode === option[0]}
            onclick={() => setMappingMode(option[0] as WLEDMappingMode)}
          >{option[1]}</button>
        {/each}
      </div>

      <div class="map-options">
        {#if mapping.mode === 'strip' || mapping.mode === 'matrix' || mapping.mode === 'auto-grid'}
          <label>
            <span>Scan</span>
            <select value={mapping.axis ?? 'horizontal'} onchange={(event) => setAxis((event.target as HTMLSelectElement).value as WLEDScanAxis)}>
              <option value="horizontal">Horizontal</option>
              <option value="vertical">Vertical</option>
            </select>
          </label>
        {/if}
        {#if mapping.mode === 'matrix'}
          <label>
            <span>Matrix</span>
            <div class="matrix-size">
              <input
                type="number"
                min="1"
                max={controller.ledCount}
                value={mapping.columns ?? 8}
                onchange={(event) => updateMapping({
                  columns: Math.max(1, Math.min(controller.ledCount, Number.parseInt((event.target as HTMLInputElement).value) || 1)),
                })}
              />
              <span>× {matrixRows}</span>
            </div>
          </label>
        {/if}
        <label class="check-option">
          <input type="checkbox" checked={mapping.serpentine ?? false} onchange={(event) => updateMapping({ serpentine: (event.target as HTMLInputElement).checked })} />
          <span>Serpentine</span>
        </label>
        <label class="check-option">
          <input type="checkbox" checked={mapping.reverse ?? false} onchange={(event) => updateMapping({ reverse: (event.target as HTMLInputElement).checked })} />
          <span>Reverse order</span>
        </label>
        <label class="check-option">
          <input type="checkbox" checked={mapping.flipX ?? false} onchange={(event) => updateMapping({ flipX: (event.target as HTMLInputElement).checked })} />
          <span>Flip X</span>
        </label>
        <label class="check-option">
          <input type="checkbox" checked={mapping.flipY ?? false} onchange={(event) => updateMapping({ flipY: (event.target as HTMLInputElement).checked })} />
          <span>Flip Y</span>
        </label>
      </div>

      <canvas
        class:editable={mapping.mode === 'custom'}
        class="map-canvas"
        bind:this={mapCanvas}
        onpointerdown={handleMapPointerDown}
        onpointermove={handleMapPointerMove}
        onpointerup={handleMapPointerUp}
        onpointercancel={handleMapPointerUp}
      ></canvas>
      <div class="map-caption">
        <span>LED 1 is coral. {mapping.mode === 'custom' ? 'Drag any point to place it.' : 'The line follows physical LED order.'}</span>
        <span>{controller.ledCount} pixels</span>
      </div>

      <div class="tool-row">
        <button class="secondary-btn" onclick={makeCustomFromCurrent}>Edit points</button>
        {#if mapping.mode === 'custom'}
          <button class="secondary-btn" onclick={rotateCustomPoints}>Rotate 90°</button>
          <button class="secondary-btn" onclick={centerCustomPoints}>Generate grid</button>
        {/if}
        <button class="secondary-btn" onclick={resetMapping}>Reset map</button>
      </div>

      <div class="subsection-title">Source region</div>
      <div class="range-grid">
        <label>
          <span>X <b>{Math.round(resolved.sourceRegion.x * 100)}%</b></span>
          <input type="range" min="0" max={1 - resolved.sourceRegion.width} step="0.01" value={resolved.sourceRegion.x} oninput={(event) => updateRegion({ x: Number.parseFloat((event.target as HTMLInputElement).value) })} />
        </label>
        <label>
          <span>Y <b>{Math.round(resolved.sourceRegion.y * 100)}%</b></span>
          <input type="range" min="0" max={1 - resolved.sourceRegion.height} step="0.01" value={resolved.sourceRegion.y} oninput={(event) => updateRegion({ y: Number.parseFloat((event.target as HTMLInputElement).value) })} />
        </label>
        <label>
          <span>Width <b>{Math.round(resolved.sourceRegion.width * 100)}%</b></span>
          <input type="range" min="0.01" max={1 - resolved.sourceRegion.x} step="0.01" value={resolved.sourceRegion.width} oninput={(event) => updateRegion({ width: Number.parseFloat((event.target as HTMLInputElement).value) })} />
        </label>
        <label>
          <span>Height <b>{Math.round(resolved.sourceRegion.height * 100)}%</b></span>
          <input type="range" min="0.01" max={1 - resolved.sourceRegion.y} step="0.01" value={resolved.sourceRegion.height} oninput={(event) => updateRegion({ height: Number.parseFloat((event.target as HTMLInputElement).value) })} />
        </label>
      </div>

      <label class="wide-range">
        <span>Sample area <b>{Math.round((mapping.sampleRadius ?? 0.015) * 1000) / 10}%</b></span>
        <input type="range" min="0" max="0.12" step="0.0025" value={mapping.sampleRadius ?? 0.015} oninput={(event) => updateMapping({ sampleRadius: Number.parseFloat((event.target as HTMLInputElement).value) })} />
      </label>

      <div class="subsection-title range-title">
        <span>Physical ranges</span>
        <button class="secondary-btn" onclick={addRange}>+ Add strip</button>
      </div>
      <p class="section-note">Split one WLED controller into named strips or fixtures, then target each range independently from LED FX.</p>
      <div class="physical-ranges">
        {#each controller.ranges ?? [] as range (range.id)}
          <div class="physical-range">
            <input
              class="range-name"
              value={range.name}
              onchange={(event) => updateRange(range.id, { name: (event.target as HTMLInputElement).value })}
              aria-label="Range name"
            />
            <label>
              <span>Start</span>
              <input type="number" min="0" max={controller.ledCount - 1} value={range.start}
                onchange={(event) => updateRange(range.id, { start: Number.parseInt((event.target as HTMLInputElement).value) || 0 })} />
            </label>
            <label>
              <span>Count</span>
              <input type="number" min="1" max={controller.ledCount - range.start} value={range.count}
                onchange={(event) => updateRange(range.id, { count: Number.parseInt((event.target as HTMLInputElement).value) || 1 })} />
            </label>
            <button class="range-remove" onclick={() => removeRange(range.id)} title="Remove range">×</button>
          </div>
        {/each}
        {#if (controller.ranges ?? []).length === 0}
          <div class="empty-ranges">No ranges. The controller is treated as one continuous fixture.</div>
        {/if}
      </div>
    </section>
  {:else if activeTab === 'color'}
    <section class="panel-body color-panel">
      <div class="live-color-match">
        <div>
          <span class="color-caption">Sampled content</span>
          <span class="color-swatch" style={`background:${telemetry?.sourceColor ?? '#000000'}`}></span>
          <code>{telemetry?.sourceColor ?? '#000000'}</code>
        </div>
        <span class="color-arrow">→</span>
        <div>
          <span class="color-caption">Sent to LEDs</span>
          <span class="color-swatch" style={`background:${telemetry?.outputColor ?? '#000000'}`}></span>
          <code>{telemetry?.outputColor ?? '#000000'}</code>
        </div>
      </div>
      <label class="sampling-select">
        <span>LEDs show</span>
        <select
          value={ledSource}
          onchange={(event) => updateController({ ledSource: (event.target as HTMLSelectElement).value as WLEDLedSource })}
        >
          <option value="picture">The picture</option>
          <option value="fx">LED FX on their own</option>
          <option value="auto">The picture, LED FX when it goes dark</option>
        </select>
      </label>
      {#if ledSource === 'auto'}
        <label class="sampling-select">
          <span>LED FX take over below <b>{Math.round(darkLevel * 100)}%</b> brightness</span>
          <input type="range" min="0.01" max="0.5" step="0.01" value={darkLevel}
            oninput={(event) => updateController({ darkLevel: Number.parseFloat((event.target as HTMLInputElement).value) })} />
        </label>
      {/if}
      {#if ledSource !== 'picture' && !ledFxReady}
        <p class="led-source-hint">No LED FX is playing on this strip. Turn one on in LED FX, or start auto-play there.</p>
      {/if}
      <label class="sampling-select">
        <span>Color sampling</span>
        <select
          value={controller.samplingMode ?? 'dominant'}
          onchange={(event) => updateController({ samplingMode: (event.target as HTMLSelectElement).value as WLEDColorSamplingMode })}
        >
          <option value="dominant">Dominant color</option>
          <option value="highlight">Bright highlight</option>
          <option value="palette">Palette color</option>
          <option value="luma-hue">Hue + source brightness</option>
          <option value="average">Linear average</option>
          <option value="exact">Exact pixel</option>
        </select>
      </label>
      <div class="range-grid">
        <label>
          <span>Brightness <b>{Math.round((controller.brightness ?? 1) * 100)}%</b></span>
          <input type="range" min="0" max="1" step="0.01" value={controller.brightness ?? 1} oninput={(event) => updateController({ brightness: Number.parseFloat((event.target as HTMLInputElement).value) })} />
        </label>
        <label>
          <span>Gamma <b>{(controller.gamma ?? 1).toFixed(2)}</b></span>
          <input type="range" min="0.5" max="3" step="0.05" value={controller.gamma ?? 1} oninput={(event) => updateController({ gamma: Number.parseFloat((event.target as HTMLInputElement).value) })} />
        </label>
        <label class="red">
          <span>Red <b>{calibration.redGain.toFixed(2)}×</b></span>
          <input type="range" min="0" max="2" step="0.01" value={calibration.redGain} oninput={(event) => updateCalibration({ redGain: Number.parseFloat((event.target as HTMLInputElement).value) })} />
        </label>
        <label class="green">
          <span>Green <b>{calibration.greenGain.toFixed(2)}×</b></span>
          <input type="range" min="0" max="2" step="0.01" value={calibration.greenGain} oninput={(event) => updateCalibration({ greenGain: Number.parseFloat((event.target as HTMLInputElement).value) })} />
        </label>
        <label class="blue">
          <span>Blue <b>{calibration.blueGain.toFixed(2)}×</b></span>
          <input type="range" min="0" max="2" step="0.01" value={calibration.blueGain} oninput={(event) => updateCalibration({ blueGain: Number.parseFloat((event.target as HTMLInputElement).value) })} />
        </label>
        <label>
          <span>Saturation <b>{calibration.saturation.toFixed(2)}×</b></span>
          <input type="range" min="0" max="2" step="0.01" value={calibration.saturation} oninput={(event) => updateCalibration({ saturation: Number.parseFloat((event.target as HTMLInputElement).value) })} />
        </label>
        <label>
          <span>Black threshold <b>{Math.round(calibration.blackThreshold * 100)}%</b></span>
          <input type="range" min="0" max="0.5" step="0.005" value={calibration.blackThreshold} oninput={(event) => updateCalibration({ blackThreshold: Number.parseFloat((event.target as HTMLInputElement).value) })} />
        </label>
        <label>
          <span>Smoothing <b>{Math.round(calibration.smoothing * 100)}%</b></span>
          <input type="range" min="0" max="0.95" step="0.01" value={calibration.smoothing} oninput={(event) => updateCalibration({ smoothing: Number.parseFloat((event.target as HTMLInputElement).value) })} />
        </label>
      </div>
      <div class="subsection-title">Color correction matrix</div>
      <p class="section-note">Fine-tune channel crosstalk in linear light. Rows are output red, green and blue.</p>
      <div class="color-matrix">
        {#each calibration.colorMatrix as value, index}
          <input
            type="number"
            min="-2"
            max="2"
            step="0.01"
            value={value}
            aria-label={`Color matrix ${index + 1}`}
            onchange={(event) => updateMatrixCell(index, Number.parseFloat((event.target as HTMLInputElement).value))}
          />
        {/each}
      </div>
      <div class="tool-row">
        <button class="secondary-btn" onclick={() => {
          updateController({ brightness: 1, gamma: 1 });
          updateCalibration({
            redGain: 1,
            greenGain: 1,
            blueGain: 1,
            saturation: 1,
            blackThreshold: 0,
            smoothing: 0,
            colorMatrix: [1, 0, 0, 0, 1, 0, 0, 0, 1],
          });
        }}>Reset color</button>
      </div>
    </section>
  {:else}
    <section class="panel-body test-panel">
      <div class="test-patterns">
        {#each [
          ['off', 'Content'],
          ['solid', 'Solid'],
          ['rainbow', 'LED order'],
          ['chase', 'Chase'],
        ] as option}
          <button class="secondary-btn"
            class:active={(controller.testPattern ?? 'off') === option[0]}
            onclick={() => updateController({ testPattern: option[0] as WLEDTestPattern })}
          >{option[1]}</button>
        {/each}
      </div>
      <label class="test-color">
        <span>Test color</span>
        <input type="color" value={controller.testColor ?? '#ffffff'} oninput={(event) => updateController({ testColor: (event.target as HTMLInputElement).value })} />
      </label>
      <p>
        LED order paints every physical index across a rainbow. Chase moves one lit pixel through the exact packet order, making reversed or serpentine wiring easy to spot.
      </p>
    </section>
  {/if}
</article>

<style>
  .wled-card {
    background: var(--ga-card);
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-soft, 8px);
    margin-bottom: 12px;
    overflow: hidden;
  }

  .controller-header {
    display: grid;
    grid-template-columns: 36px minmax(120px, 1fr) auto 32px;
    gap: 8px;
    align-items: center;
    padding: 10px 12px;
    background: var(--ga-sub);
    border-bottom: 1px solid var(--ga-line-2);
  }

  input, select, button {
    font: inherit;
  }

  .name-input,
  .connection-grid input,
  .map-options input[type='number'],
  .map-options select {
    min-width: 0;
    width: 100%;
    box-sizing: border-box;
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard, 5px);
    background: var(--ga-slot);
    color: var(--ga-ink-0);
    height: var(--ga-control-h, 26px);
    padding: 0 8px;
  }

  .name-input {
    font-size: 14px;
    font-weight: 700;
  }

  .power-toggle {
    display: grid;
    place-items: center;
    cursor: pointer;
  }

  .power-toggle input {
    position: absolute;
    opacity: 0;
  }

  .power-toggle span {
    width: 26px;
    height: 14px;
    border-radius: 7px;
    background: var(--ga-raise);
    position: relative;
  }

  .power-toggle span::after {
    content: '';
    position: absolute;
    width: 10px;
    height: 10px;
    left: 2px;
    top: 2px;
    border-radius: 50%;
    background: var(--ga-ink-1);
    transition: transform 120ms, background 120ms;
  }

  .power-toggle input:checked + span {
    background: var(--ga-blue-a28);
  }

  .power-toggle input:checked + span::after {
    transform: translateX(12px);
    background: var(--ga-blue-300);
  }

  .controller-state {
    color: var(--ga-ink-2);
    font-size: var(--ga-text-meta, 11px);
    font-weight: 600;
  }

  .controller-state.live {
    color: var(--ga-green, #46d18a);
  }

  .remove-button {
    width: 28px;
    height: 28px;
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard, 5px);
    background: transparent;
    color: var(--ga-ink-2);
    cursor: pointer;
  }

  .remove-button:hover {
    border-color: var(--ga-rec, #ff3b30);
    color: var(--ga-rec, #ff3b30);
  }

  .connection-grid {
    display: grid;
    grid-template-columns: minmax(150px, 1.5fr) minmax(80px, 0.6fr) minmax(90px, 0.7fr);
    gap: 10px;
    padding: 10px 12px;
  }

  .connection-grid label,
  .map-options label {
    display: flex;
    flex-direction: column;
    gap: 5px;
    color: var(--ga-ink-2);
    font-size: var(--ga-text-meta, 11px);
  }

  .panel-tabs {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    padding: 0 12px;
    border-top: 1px solid var(--ga-line-1);
    border-bottom: 1px solid var(--ga-line-1);
  }

  .panel-tabs button,
  .mode-row button,
  .tool-row button,
  .test-patterns button {
    border: 0;
    background: transparent;
    color: var(--ga-ink-1);
    cursor: pointer;
  }

  .panel-tabs button {
    padding: 9px;
    border-bottom: 2px solid transparent;
  }

  .panel-tabs button.active {
    color: var(--ga-ink-0);
    border-bottom-color: var(--ga-selection-line);
  }

  .panel-body {
    padding: 12px;
  }

  .mode-row,
  .test-patterns {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 4px;
    margin-bottom: 10px;
  }

  .mode-row button,
  .test-patterns button,
  .tool-row button {
    min-height: var(--ga-control-h, 26px);
    padding: 3px 8px;
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard, 5px);
    background: var(--ga-card);
    font-size: 12px;
  }

  .mode-row button.active,
  .test-patterns button.active {
    border-color: var(--ga-selection-line);
    color: var(--ga-selection-ink);
    background: var(--ga-selection-bg);
  }

  .map-options {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 10px 16px;
    margin-bottom: 10px;
  }

  .map-options label:not(.check-option) {
    min-width: 120px;
  }

  .map-options select {
    min-width: 120px;
  }

  .matrix-size {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--ga-ink-1);
    font-size: 12px;
  }

  .matrix-size input {
    width: 64px !important;
  }

  .map-options .check-option {
    flex-direction: row;
    align-items: center;
    gap: 6px;
    padding: 7px 0;
    cursor: pointer;
    text-transform: none;
    letter-spacing: 0;
    font-size: 12px;
    color: var(--ga-ink-1);
  }

  .check-option input {
    accent-color: var(--ga-blue-300);
  }

  .map-canvas {
    display: block;
    width: 100%;
    aspect-ratio: 16 / 7;
    max-height: 260px;
    border: 1px solid var(--ga-line-2);
    background: var(--ga-slot);
    cursor: default;
    touch-action: none;
  }

  .map-canvas.editable {
    cursor: crosshair;
  }

  .map-caption {
    display: flex;
    justify-content: space-between;
    gap: 10px;
    color: var(--ga-ink-3);
    font-size: var(--ga-text-meta, 11px);
    padding: 5px 1px 8px;
  }

  .tool-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 12px;
  }

  .tool-row button:hover {
    border-color: var(--ga-blue-300);
    color: var(--ga-blue-300);
  }

  .subsection-title {
    margin: 3px 0 8px;
    color: var(--ga-ink-2);
    font-size: 10px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
  }

  .range-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px 18px;
  }

  .range-grid label,
  .wide-range {
    display: flex;
    flex-direction: column;
    gap: 5px;
    color: var(--ga-ink-1);
    font-size: 11px;
  }

  .range-grid label > span,
  .wide-range > span {
    display: flex;
    justify-content: space-between;
  }

  .range-grid b,
  .wide-range b {
    color: var(--ga-blue-300);
    font-family: var(--ga-font-mono, ui-monospace, monospace);
    font-weight: 500;
  }

  input[type='range'] {
    width: 100%;
    accent-color: var(--ga-blue-300);
  }

  .wide-range {
    margin-top: 12px;
  }

  .range-title {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-top: 16px;
  }

  .range-title button,
  .range-remove {
    border: 1px solid var(--ga-line-2);
    background: var(--ga-card);
    color: var(--ga-ink-1);
    cursor: pointer;
  }

  .range-title button {
    padding: 5px 8px;
    border-radius: var(--ga-r-hard, 5px);
    font-size: var(--ga-text-meta, 11px);
  }

  .section-note,
  .empty-ranges {
    color: var(--ga-ink-2);
    font-size: var(--ga-text-meta, 11px);
    line-height: 1.45;
  }

  .section-note {
    margin: -3px 0 9px;
  }

  .physical-ranges {
    display: grid;
    gap: 6px;
  }

  .physical-range {
    display: grid;
    grid-template-columns: minmax(90px, 1fr) 74px 74px 28px;
    gap: 6px;
    align-items: end;
  }

  .physical-range label {
    display: grid;
    gap: 3px;
    color: var(--ga-ink-2);
    font-size: var(--ga-text-micro, 9px);
    font-weight: 700;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    text-transform: uppercase;
  }

  .physical-range input,
  .sampling-select select,
  .color-matrix input {
    min-width: 0;
    width: 100%;
    box-sizing: border-box;
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard, 5px);
    background: var(--ga-slot);
    color: var(--ga-ink-0);
    padding: 6px 7px;
  }

  .range-name {
    align-self: end;
  }

  .range-remove {
    width: 28px;
    height: 29px;
    border-radius: var(--ga-r-hard, 5px);
    color: var(--ga-rec, #ff3b30);
  }

  .live-color-match {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    gap: 10px;
    align-items: center;
    padding: 10px;
    margin-bottom: 12px;
    border: 1px solid var(--ga-line-2);
    background: var(--ga-slot);
  }

  .live-color-match > div {
    display: grid;
    grid-template-columns: 22px 1fr;
    gap: 3px 7px;
    align-items: center;
  }

  .color-caption {
    grid-column: 1 / -1;
    color: var(--ga-ink-2);
    font-size: var(--ga-text-micro, 9px);
    font-weight: 700;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    text-transform: uppercase;
  }

  .color-swatch {
    display: block;
    width: 22px;
    height: 22px;
    border: 1px solid var(--ga-line-3);
  }

  .live-color-match code {
    color: var(--ga-ink-1);
    font-size: 10px;
  }

  .color-arrow {
    color: var(--ga-blue-300);
  }

  .led-source-hint {
    margin: -4px 0 12px;
    color: var(--ga-ink-2);
    font-size: 11px;
    line-height: 1.4;
  }

  .sampling-select {
    display: grid;
    gap: 5px;
    margin-bottom: 12px;
    color: var(--ga-ink-1);
    font-size: 11px;
  }

  .color-matrix {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 5px;
    margin-bottom: 12px;
  }

  .color-panel .red input { accent-color: var(--gs-danger, var(--ga-rec, #ff4438)); }
  .color-panel .green input { accent-color: var(--ga-green, #46d18a); }
  .color-panel .blue input { accent-color: var(--ga-blue-300); }

  .test-color {
    display: flex;
    align-items: center;
    justify-content: space-between;
    color: var(--ga-ink-1);
    font-size: 12px;
    margin-top: 12px;
  }

  .test-color input {
    width: 54px;
    height: 32px;
    border: 1px solid var(--ga-line-2);
    background: var(--ga-slot);
  }

  .test-panel p {
    color: var(--ga-ink-2);
    font-size: 11px;
    line-height: 1.45;
    margin: 12px 0 0;
  }

  @media (max-width: 720px) {
    .connection-grid,
    .range-grid {
      grid-template-columns: 1fr;
    }

    .physical-range {
      grid-template-columns: minmax(80px, 1fr) 62px 62px 28px;
    }
  }
</style>

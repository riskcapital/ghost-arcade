<!--
  Kinect tracking: body, hands and air zones as controls.

  The picture shows the body mask from the Kinect, the body centre and both
  hands, and the zones. Drag on the picture to draw a zone, drag a zone to
  move it. Any signal or zone binds to a control by clicking Bind and then
  the control; a zone can fire a cue directly. OSC and MIDI out send every
  signal to other software. See src/lib/kinect/.
-->
<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { midiStore } from '../midi/midiStore';
  import { cueList } from '../show/cueList';
  import { isWindows } from '$lib/bridge';
  import {
    kinectBus, kinectBindings, kinectLive, kinectOutputs, kinectZones,
    type KinectBindingMode,
  } from '../kinect/kinectBus';
  import { KINECT_SIGNALS, ZONE_BASE_NOTE, decodeMask, zoneSignalId, type KinectZone } from '../kinect/kinectSignals';

  let canvas: HTMLCanvasElement | null = null;
  let selectedZoneId: string | null = null;
  let learning: string | null = null;
  let nearM = 0.4;
  let farM = 3.0;
  let windowSynced = false;

  $: live = $kinectLive;
  $: reading = live.reading;
  $: zones = $kinectZones;
  $: bindings = $kinectBindings;
  $: outputs = $kinectOutputs;
  $: cues = $cueList.cues;
  $: status = statusText(live);
  $: if (reading && !windowSynced && reading.near_mm !== undefined && reading.far_mm !== undefined) {
    nearM = Math.round(reading.near_mm / 10) / 100;
    farM = Math.round(reading.far_mm / 10) / 100;
    windowSynced = true;
  }
  $: if (canvas) draw(live, zones, selectedZoneId);

  const WINDOWS_SETUP = 'No Kinect found. On Windows it needs the libusbK driver (install it with Zadig) and its power adapter plugged in.';

  function statusText(l: typeof live): { text: string; ok: boolean } {
    if (l.error) return { text: l.error, ok: false };
    const d = l.reading?.device;
    if (!l.reading || !d) return { text: 'Starting…', ok: false };
    const st = String(d.status ?? '');
    if (st === 'streaming' || st === 'fake') {
      return { text: l.reading.present ? 'Tracking' : 'No one in the window', ok: true };
    }
    if (d.error) return { text: String(d.error), ok: false };
    if (st === 'lost') return { text: 'Kinect lost, reconnecting…', ok: false };
    // Windows has a setup step the Mac does not: say what it is.
    if (isWindows && st === 'searching') return { text: WINDOWS_SETUP, ok: false };
    return { text: 'Looking for a Kinect…', ok: false };
  }

  let close: (() => void) | null = null;
  onMount(() => { close = kinectBus.openPanel(); });
  onDestroy(() => { close?.(); if (learning) kinectBus.cancelLearn(); });

  // ── Picture ──
  const maskCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  if (maskCanvas) { maskCanvas.width = 80; maskCanvas.height = 60; }

  function draw(l: typeof live, zs: KinectZone[], sel: string | null) {
    const c = canvas;
    if (!c) return;
    const rect = c.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const W = Math.max(1, Math.round(rect.width * dpr));
    const H = Math.max(1, Math.round(rect.height * dpr));
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const g = c.getContext('2d');
    if (!g) return;
    g.fillStyle = '#05070b';
    g.fillRect(0, 0, W, H);
    const mask = decodeMask(l.reading?.mask);
    if (mask && maskCanvas) {
      const mg = maskCanvas.getContext('2d');
      if (mg) {
        const img = mg.createImageData(80, 60);
        for (let i = 0; i < mask.length; i++) {
          const a = mask[i];
          img.data[i * 4] = 70; img.data[i * 4 + 1] = 120; img.data[i * 4 + 2] = 170; img.data[i * 4 + 3] = a;
        }
        mg.putImageData(img, 0, 0);
        g.imageSmoothingEnabled = true;
        g.drawImage(maskCanvas, 0, 0, W, H);
      }
    }
    for (const z of zs) {
      const id = zoneSignalId(z);
      const level = l.zoneLevels[id] ?? 0;
      const on = l.zoneOn[id] ?? false;
      const x = z.x * W, y = z.y * H, w = z.w * W, h = z.h * H;
      g.fillStyle = on ? 'rgba(255, 138, 101, 0.35)' : `rgba(255, 255, 255, ${0.04 + level * 0.18})`;
      g.fillRect(x, y, w, h);
      g.lineWidth = (z.id === sel ? 2 : 1) * dpr;
      g.strokeStyle = on ? '#ff8a65' : z.id === sel ? '#ffffff' : 'rgba(255,255,255,0.55)';
      g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
      g.fillStyle = on ? '#ff8a65' : 'rgba(255,255,255,0.8)';
      g.font = `${11 * dpr}px system-ui, sans-serif`;
      g.fillText(z.name, x + 4 * dpr, y + 13 * dpr);
    }
    const r = l.reading;
    if (r?.present && r.body && r.hands) {
      const dot = (px: number, py: number, rad: number, col: string) => {
        g.beginPath(); g.arc(px * W, py * H, rad * dpr, 0, Math.PI * 2); g.fillStyle = col; g.fill();
      };
      dot(r.body.x, r.body.y, 5, '#ffffff');
      dot(r.hands.left.x, r.hands.left.y, 3 + r.hands.left.reach * 4, '#5ad1ff');
      dot(r.hands.right.x, r.hands.right.y, 3 + r.hands.right.reach * 4, '#ffb35a');
    }
  }

  // Drag to draw or move zones.
  let drag: { mode: 'draw' | 'move'; id: string; ox: number; oy: number; zx: number; zy: number } | null = null;
  function toUnit(e: PointerEvent): [number, number] {
    const rect = canvas!.getBoundingClientRect();
    return [(e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height];
  }
  function onDown(e: PointerEvent) {
    if (!canvas) return;
    const [u, v] = toUnit(e);
    const hit = [...zones].reverse().find(z => u >= z.x && u <= z.x + z.w && v >= z.y && v <= z.y + z.h);
    canvas.setPointerCapture(e.pointerId);
    if (hit) {
      selectedZoneId = hit.id;
      drag = { mode: 'move', id: hit.id, ox: u, oy: v, zx: hit.x, zy: hit.y };
    } else {
      const z = kinectBus.addZone({ x: u, y: v, w: 0.02, h: 0.02, nearM, farM });
      selectedZoneId = z.id;
      drag = { mode: 'draw', id: z.id, ox: u, oy: v, zx: u, zy: v };
    }
  }
  function onMove(e: PointerEvent) {
    if (!drag) return;
    const [u, v] = toUnit(e);
    if (drag.mode === 'move') {
      kinectBus.updateZone(drag.id, { x: drag.zx + u - drag.ox, y: drag.zy + v - drag.oy });
    } else {
      kinectBus.updateZone(drag.id, {
        x: Math.min(drag.ox, u), y: Math.min(drag.oy, v),
        w: Math.abs(u - drag.ox), h: Math.abs(v - drag.oy),
      });
    }
  }
  function onUp(e: PointerEvent) {
    if (drag?.mode === 'draw') {
      const z = zones.find(q => q.id === drag!.id);
      // A click without a drag makes a hand-sized default box.
      if (z && z.w < 0.04 && z.h < 0.04) kinectBus.updateZone(z.id, { x: z.x - 0.075, y: z.y - 0.1, w: 0.15, h: 0.2 });
    }
    drag = null;
    try { canvas?.releasePointerCapture(e.pointerId); } catch {}
  }

  async function bind(signalId: string, label: string) {
    learning = signalId;
    try { await kinectBus.learn(signalId, label); } finally { learning = null; }
  }

  function fireCue(zone: KinectZone, e: Event) {
    const sel = e.target as HTMLSelectElement;
    const index = Number(sel.value);
    sel.value = '';
    if (!Number.isInteger(index) || index < 0) return;
    const cue = cues[index];
    kinectBus.bindZoneToCue(zone.id, index, cue ? `${cue.number} ${cue.name}`.trim() : String(index + 1));
  }

  function signalLabel(id: string): string {
    const def = KINECT_SIGNALS.find(s => s.id === id);
    if (def) return def.label;
    const z = zones.find(q => zoneSignalId(q) === id);
    return z ? z.name : id;
  }

  function applyWindow() {
    farM = Math.max(nearM + 0.2, farM);
    void kinectBus.setWindow(nearM, farM);
  }

  const MODES: { id: KinectBindingMode; label: string }[] = [
    { id: 'continuous', label: 'Value' },
    { id: 'momentary', label: 'Hold' },
    { id: 'trigger', label: 'Press' },
    { id: 'latch', label: 'Toggle' },
  ];
  const fmt = (v: number | undefined) => (typeof v === 'number' ? v.toFixed(2) : '—');
</script>

<section class="kn-panel">
  <div class="kn-status" class:ok={status.ok}>
    <span class="kn-dot"></span>
    <span class="kn-status-text">{status.text}</span>
    <button class="kn-btn small" onclick={() => kinectBus.learnBackground()} title="Step out of view first: the room becomes the background">Learn background</button>
    <button class="kn-btn small ghost" onclick={() => kinectBus.clearBackground()}>Clear</button>
  </div>
  <div class="kn-row">
    <label class="kn-inline">Near <input type="number" min="0" max="8" step="0.1" bind:value={nearM} onchange={applyWindow} /> m</label>
    <label class="kn-inline">Far <input type="number" min="0.5" max="10" step="0.1" bind:value={farM} onchange={applyWindow} /> m</label>
    <span class="kn-hint">{reading?.background_learned ? 'Background learned' : 'No background yet'}</span>
  </div>

  <div class="kn-preview">
    <canvas
      bind:this={canvas}
      onpointerdown={onDown}
      onpointermove={onMove}
      onpointerup={onUp}
      onpointercancel={onUp}
    ></canvas>
  </div>
  <div class="kn-hint">Drag on the picture to draw a zone, drag a zone to move it. White dot: body. Blue and orange: the hands on the left and right of the picture.</div>

  <div class="kn-block">
    <div class="kn-block-head">Zones <span class="kn-count">{zones.length}</span></div>
    {#if zones.length === 0}
      <div class="kn-hint">No zones yet. A zone turns on when part of the body enters it, inside its depth slice.</div>
    {/if}
    {#each zones as z, i (z.id)}
      {@const id = zoneSignalId(z)}
      <div class="kn-zone" class:selected={z.id === selectedZoneId} onpointerdown={() => (selectedZoneId = z.id)}>
        <input class="kn-name" value={z.name} onchange={(e) => kinectBus.updateZone(z.id, { name: (e.target as HTMLInputElement).value })} />
        <div class="kn-meter"><div class="kn-meter-bar" class:on={live.zoneOn[id]} style:width="{(live.zoneLevels[id] ?? 0) * 100}%"></div></div>
        <label class="kn-inline" title="Depth slice in metres">
          <input type="number" min="0" max="9" step="0.1" value={z.nearM} onchange={(e) => kinectBus.updateZone(z.id, { nearM: Number((e.target as HTMLInputElement).value) })} />
          –
          <input type="number" min="0.1" max="10" step="0.1" value={z.farM} onchange={(e) => kinectBus.updateZone(z.id, { farM: Number((e.target as HTMLInputElement).value) })} /> m
        </label>
        <label class="kn-inline" title="How much body fills the zone. Left: a hand is enough. Right: it takes a whole body.">
          Fill
          <input type="range" min="0.005" max="0.3" step="0.005" value={z.fullArea} oninput={(e) => kinectBus.updateZone(z.id, { fullArea: Number((e.target as HTMLInputElement).value) })} />
        </label>
        <span class="kn-note" title="MIDI note when MIDI out is on">Note {ZONE_BASE_NOTE + i}</span>
        <button class="kn-btn small" class:armed={learning === id} onclick={() => bind(id, z.name)}>{learning === id ? 'Click a control…' : 'Bind'}</button>
        <select class="kn-cue" onchange={(e) => fireCue(z, e)} disabled={cues.length === 0} title={cues.length ? 'Fire a cue when this zone turns on' : 'The cue list is empty'}>
          <option value="">Fire cue…</option>
          {#each cues as c, ci (c.id)}<option value={ci}>{c.number} {c.name}</option>{/each}
        </select>
        <button class="kn-del" onclick={() => kinectBus.removeZone(z.id)} title="Remove zone">×</button>
      </div>
    {/each}
    <div><button class="kn-btn small" onclick={() => { const z = kinectBus.addZone({ nearM, farM }); selectedZoneId = z.id; }}>+ Zone</button></div>
  </div>

  <div class="kn-block">
    <div class="kn-block-head">Signals</div>
    {#each KINECT_SIGNALS as s (s.id)}
      <div class="kn-signal" title={s.description}>
        <span class="kn-sig-name">{s.label}</span>
        <div class="kn-meter"><div class="kn-meter-bar" style:width="{(live.values[s.id] ?? 0) * 100}%"></div></div>
        <span class="kn-val">{fmt(live.values[s.id])}</span>
        <button class="kn-btn small" class:armed={learning === s.id} onclick={() => bind(s.id, s.label)}>{learning === s.id ? 'Click a control…' : 'Bind'}</button>
      </div>
    {/each}
    {#if learning}
      <div class="kn-hint">Click the control to drive, or press Esc. <button class="kn-btn small ghost" onclick={() => kinectBus.cancelLearn()}>Cancel</button></div>
    {/if}
  </div>

  <div class="kn-block">
    <div class="kn-block-head">Bindings <span class="kn-count">{bindings.length}</span></div>
    {#if bindings.length === 0}
      <div class="kn-hint">Nothing bound yet. Bind a signal or a zone above, then click any slider, button, clip or cue.</div>
    {/if}
    {#each bindings as b (b.id)}
      <div class="kn-binding">
        <span class="kn-bind-sig">{signalLabel(b.signalId)}</span>
        <span class="kn-arr">→</span>
        <span class="kn-bind-path" title={b.path}>{b.label ?? b.path}</span>
        <select value={b.mode} onchange={(e) => kinectBus.updateBinding(b.id, { mode: (e.target as HTMLSelectElement).value as KinectBindingMode })}>
          {#each MODES as m (m.id)}<option value={m.id}>{m.label}</option>{/each}
        </select>
        <label class="kn-inline" title="Flip the value"><input type="checkbox" checked={b.invert} onchange={(e) => kinectBus.updateBinding(b.id, { invert: (e.target as HTMLInputElement).checked })} /> Invert</label>
        <button class="kn-del" onclick={() => kinectBus.removeBinding(b.id)} title="Remove binding">×</button>
      </div>
    {/each}
  </div>

  <div class="kn-block">
    <div class="kn-block-head">Send to other software</div>
    <div class="kn-row">
      <label class="kn-inline"><input type="checkbox" checked={outputs.oscEnabled} onchange={(e) => kinectBus.setOutputs({ oscEnabled: (e.target as HTMLInputElement).checked })} /> OSC out</label>
      <input class="kn-host" value={outputs.oscHost} onchange={(e) => kinectBus.setOutputs({ oscHost: (e.target as HTMLInputElement).value })} title="Host" />
      <input type="number" min="1" max="65535" value={outputs.oscPort} onchange={(e) => kinectBus.setOutputs({ oscPort: Number((e.target as HTMLInputElement).value) })} title="Port" />
      <input class="kn-prefix" value={outputs.oscPrefix} onchange={(e) => kinectBus.setOutputs({ oscPrefix: (e.target as HTMLInputElement).value })} title="Address prefix" />
    </div>
    <div class="kn-hint">Values 0–1 on <code>{outputs.oscPrefix}/body/x</code>, <code>{outputs.oscPrefix}/hand/left/y</code> and so on; zones as <code>{outputs.oscPrefix}/zone/1</code> (1 on, 0 off) and <code>{outputs.oscPrefix}/zone/1/level</code>.</div>
    <div class="kn-row">
      <label class="kn-inline"><input type="checkbox" checked={outputs.midiEnabled} onchange={(e) => kinectBus.setOutputs({ midiEnabled: (e.target as HTMLInputElement).checked })} /> MIDI out</label>
      <select value={outputs.midiOutputId ?? ''} onchange={(e) => kinectBus.setOutputs({ midiOutputId: (e.target as HTMLSelectElement).value || null })}>
        <option value="">Choose an output…</option>
        {#each $midiStore.outputDevices.filter(d => d.state === 'connected') as d (d.id)}<option value={d.id}>{d.name}</option>{/each}
      </select>
      <label class="kn-inline">Channel <input type="number" min="1" max="16" value={outputs.midiChannel} onchange={(e) => kinectBus.setOutputs({ midiChannel: Number((e.target as HTMLInputElement).value) })} /></label>
    </div>
    <div class="kn-hint">Zones play notes from {ZONE_BASE_NOTE} up; signals send CC ({KINECT_SIGNALS.map(s => s.cc).join(', ')}, in the order above).</div>
  </div>
</section>

<style>
  .kn-panel { display: flex; flex-direction: column; gap: 10px; padding: 12px; background: var(--ga-card); border: 1px solid var(--ga-line-2); border-radius: var(--ga-r-soft); color: var(--ga-ink-0); }
  .kn-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .kn-inline { display: flex; align-items: center; gap: 5px; font-size: var(--ga-text-control); color: var(--ga-ink-1); }
  .kn-hint { font-size: var(--ga-text-meta); color: var(--ga-ink-2); line-height: 1.45; }
  .kn-hint code { font-family: var(--ga-font-mono, ui-monospace, monospace); color: var(--ga-ink-1); }

  .kn-status { display: flex; align-items: center; gap: 8px; min-height: var(--ga-control-h); background: var(--ga-sub); border: 1px solid var(--ga-line-2); border-radius: var(--ga-r-hard); padding: 2px 2px 2px 8px; }
  .kn-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--ga-ink-3, #666); }
  .kn-status.ok .kn-dot { background: var(--ga-live); box-shadow: 0 0 6px color-mix(in srgb, var(--ga-live) 60%, transparent); }
  .kn-status-text { flex: 1; font-size: var(--ga-text-control); font-weight: var(--ga-weight-control); }

  input[type='number'] { width: 58px; }
  input[type='number'], input:not([type]), select {
    height: var(--ga-control-h-sm); background: var(--ga-slot); border: 1px solid var(--ga-line-2); color: var(--ga-ink-0);
    padding: 0 6px; border-radius: var(--ga-r-hard); font-size: var(--ga-text-control); outline: none;
  }
  input:focus, select:focus { border-color: var(--ga-focus); }
  .kn-host { width: 120px; }
  .kn-prefix { width: 80px; }
  input[type='range'] { width: 90px; }

  .kn-btn { height: var(--ga-control-h-sm); padding: 0 8px; background: var(--ga-sub); border: 1px solid var(--ga-line-2); border-radius: var(--ga-r-hard); color: var(--ga-ink-1); font-size: var(--ga-text-control); font-weight: var(--ga-weight-control); cursor: pointer; white-space: nowrap; }
  .kn-btn:hover { border-color: var(--ga-line-3); color: var(--ga-ink-0); }
  .kn-btn.ghost { background: transparent; }
  .kn-btn.armed { border-color: var(--ga-focus); color: var(--ga-ink-0); }
  .kn-del { background: none; border: none; color: var(--ga-ink-2); font-size: 15px; cursor: pointer; padding: 0 4px; }
  .kn-del:hover { color: var(--ga-ink-0); }

  .kn-preview { position: relative; width: 100%; max-width: 520px; aspect-ratio: 4 / 3; border: 1px solid var(--ga-line-2); border-radius: var(--ga-r-hard); overflow: hidden; background: #05070b; }
  .kn-preview canvas { position: absolute; inset: 0; width: 100%; height: 100%; cursor: crosshair; touch-action: none; }

  .kn-block { display: flex; flex-direction: column; gap: 4px; background: var(--ga-slot); border: 1px solid var(--ga-line-2); border-radius: var(--ga-r-hard); padding: 8px; }
  .kn-block-head { font-size: var(--ga-text-eyebrow); font-weight: 700; color: var(--ga-ink-2); text-transform: uppercase; letter-spacing: var(--ga-eyebrow-tracking); padding-bottom: 4px; }
  .kn-count { color: var(--ga-ink-1); margin-left: 4px; }

  .kn-zone { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 4px; border-radius: var(--ga-r-hard); border: 1px solid transparent; }
  .kn-zone.selected { border-color: var(--ga-line-3); }
  .kn-name { width: 90px; }
  .kn-note { font-size: var(--ga-text-meta); color: var(--ga-ink-2); }
  .kn-cue { max-width: 130px; }

  .kn-meter { height: 6px; background: var(--ga-sub); border-radius: 3px; overflow: hidden; min-width: 60px; flex: 1; }
  .kn-zone .kn-meter { flex: 0 0 70px; }
  .kn-meter-bar { height: 100%; background: var(--ga-ink-2); }
  .kn-meter-bar.on { background: #ff8a65; }

  .kn-signal { display: grid; grid-template-columns: 120px 1fr 36px auto; align-items: center; gap: 8px; font-size: var(--ga-text-meta); }
  .kn-sig-name { color: var(--ga-ink-1); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .kn-val { text-align: right; color: var(--ga-ink-1); font-family: var(--ga-font-mono, ui-monospace, monospace); font-variant-numeric: tabular-nums; }

  .kn-binding { display: flex; align-items: center; gap: 8px; font-size: var(--ga-text-meta); }
  .kn-bind-sig { color: var(--ga-ink-1); min-width: 90px; }
  .kn-arr { color: var(--ga-ink-2); }
  .kn-bind-path { flex: 1; min-width: 0; color: var(--ga-ink-0); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style>

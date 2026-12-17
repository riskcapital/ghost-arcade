<script lang="ts">
  /**
   * Scene-wide lighting controls for Ghost Stage.
   *
   * Drives stage3dScene.lighting which the renderer applies per frame
   * on top of the active venue's baseline:
   *   • Room intensity   → multiplier on hemi/key/fill/rim lights
   *   • Room darkness    → darkens venue scenery without dimming LEDs
   *   • Floor darkness   → lerp floor colour to black
   *   • Screen boost     → multiplier on LED emissive
   *   • Exposure         → tone-mapping exposure (mostly a no-op since
   *                        we run NoToneMapping, kept for future ACES)
   *   • Truss colour     → repaints every tagged truss material live
   *   • Key X/Y/Z        → key directional light position offset
   *   • Key colour       → key light colour override
   *   • Shadows toggle   → disables shadow map rendering on every light
   */
  import { stage3dScene } from '../../stage3d/store';
  import {
    DEFAULT_ATMOSPHERE,
    DEFAULT_CROWD,
    DEFAULT_LIGHTING,
    type Stage3DAtmosphere,
    type Stage3DCrowd,
    type Stage3DPerformers,
    type Stage3DRigStyle,
    type Stage3DStripLayout,
    type Stage3DLighting,
    type Vec3,
  } from '../../stage3d/types';

  $: lighting = ({ ...DEFAULT_LIGHTING, ...($stage3dScene.lighting ?? {}) }) as Stage3DLighting;
  $: atmosphere = ({ ...DEFAULT_ATMOSPHERE, ...($stage3dScene.atmosphere ?? {}) }) as Stage3DAtmosphere;
  // The audience and the performers: drawn by the Apparition render.
  $: crowd = ({ ...DEFAULT_CROWD, ...($stage3dScene.crowd ?? {}) }) as Stage3DCrowd;
  $: performers = ($stage3dScene.performers ?? 'dj') as Stage3DPerformers;
  function patchCrowd<K extends keyof Stage3DCrowd>(key: K, value: Stage3DCrowd[K]) {
    stage3dScene.setCrowd({ [key]: value } as Partial<Stage3DCrowd>);
  }

  const paletteOptions: { value: Stage3DAtmosphere['beamPalette']; label: string }[] = [
    { value: 'screen', label: 'Screen palette' },
    { value: 'custom', label: 'Custom color' },
    { value: 'cyan-magenta', label: 'Cyan / magenta' },
    { value: 'amber-blue', label: 'Amber / blue' },
    { value: 'rainbow', label: 'RGB combo' },
    { value: 'white', label: 'White / CTO' },
  ];
  const beamPatterns: { value: Stage3DAtmosphere['beamPattern']; label: string }[] = [
    { value: 'auto', label: 'Auto show' },
    { value: 'searchlight', label: 'Searchlight' },
    { value: 'unison', label: 'Unison sweep' },
    { value: 'alternate', label: 'Alternate' },
    { value: 'fan', label: 'Fan' },
    { value: 'chase', label: 'Chase' },
    { value: 'punch', label: 'Punch' },
  ];
  const laserPatterns: { value: Stage3DAtmosphere['laserPattern']; label: string }[] = [
    { value: 'auto', label: 'Auto show' },
    { value: 'sweep', label: 'Sweep' },
    { value: 'fan', label: 'Wide fan' },
    { value: 'strobe', label: 'Strobe' },
    { value: 'sheet', label: 'Light sheet' },
  ];
  const rigStyles: { value: Stage3DRigStyle; label: string }[] = [
    { value: 'arena', label: 'Arena rows' },
    { value: 'pyramid', label: 'Pyramid fans' },
    { value: 'sky', label: 'Sky beams' },
    { value: 'cross', label: 'Crossing towers' },
  ];
  const stripLayouts: { value: Stage3DStripLayout; label: string }[] = [
    { value: 'edge', label: 'Deck and truss edges' },
    { value: 'pillars', label: 'LED pillars' },
    { value: 'outline', label: 'Screen outlines' },
    { value: 'all', label: 'Everything' },
  ];
  const stripPatterns: { value: Stage3DAtmosphere['stripPattern']; label: string }[] = [
    { value: 'auto', label: 'Auto show' },
    { value: 'fill', label: 'Fill' },
    { value: 'chase', label: 'Chase' },
    { value: 'pulse', label: 'Pulse' },
    { value: 'kickflash', label: 'Kick flash' },
  ];

  function patch<K extends keyof Stage3DLighting>(field: K, value: Stage3DLighting[K]) {
    stage3dScene.setLighting({ [field]: value } as Partial<Stage3DLighting>);
  }
  function patchFx<K extends keyof Stage3DAtmosphere>(field: K, value: Stage3DAtmosphere[K]) {
    stage3dScene.setAtmosphere({ [field]: value } as Partial<Stage3DAtmosphere>);
  }
  function setKeyAxis(axis: 0 | 1 | 2, value: number) {
    const cur = lighting.keyPosition ?? [18, 34, 24];
    const next: Vec3 = [cur[0], cur[1], cur[2]];
    next[axis] = value;
    patch('keyPosition', next);
  }
  function reset() { stage3dScene.resetLighting(); }
  function resetTruss() { stage3dScene.setLighting({ trussColor: '' }); }
  function resetKeyPosition() { stage3dScene.setLighting({ keyPosition: null }); }
  function resetKeyColor() { stage3dScene.setLighting({ keyColor: '' }); }
  function resetFx() { stage3dScene.setAtmosphere({ ...DEFAULT_ATMOSPHERE }); }
</script>

<div data-help-page="stage-simulator" class="lighting">
  <div class="head">
    <span>Lighting</span>
    <button class="reset" onclick={reset} title="Reset to venue defaults">Reset</button>
  </div>

  <label class="row">
    <span>Room intensity</span>
    <input type="range" min="0" max="2.5" step="0.05"
      value={lighting.roomIntensity}
      oninput={(e) => patch('roomIntensity', parseFloat((e.target as HTMLInputElement).value))} />
    <span class="val">{lighting.roomIntensity.toFixed(2)}×</span>
  </label>

  <label class="row">
    <span>Room darkness</span>
    <input type="range" min="0" max="1" step="0.02"
      value={lighting.roomDarkness}
      oninput={(e) => patch('roomDarkness', parseFloat((e.target as HTMLInputElement).value))} />
    <span class="val">{Math.round(lighting.roomDarkness * 100)}%</span>
  </label>

  <label class="row">
    <span>Floor darkness</span>
    <input type="range" min="0" max="1" step="0.02"
      value={lighting.floorDarkness}
      oninput={(e) => patch('floorDarkness', parseFloat((e.target as HTMLInputElement).value))} />
    <span class="val">{Math.round(lighting.floorDarkness * 100)}%</span>
  </label>

  <label class="row">
    <span>Floor reflection</span>
    <input type="range" min="0" max="1.5" step="0.05"
      value={lighting.floorReflection ?? 0.6}
      oninput={(e) => patch('floorReflection', parseFloat((e.target as HTMLInputElement).value))} />
    <span class="val">{Math.round((lighting.floorReflection ?? 0.6) * 100)}%</span>
  </label>

  <label class="row">
    <span>Screen boost</span>
    <input type="range" min="0.2" max="20" step="0.1"
      value={lighting.screenBoost}
      oninput={(e) => patch('screenBoost', parseFloat((e.target as HTMLInputElement).value))} />
    <span class="val">{lighting.screenBoost.toFixed(1)}×</span>
  </label>

  <label class="row">
    <span>Screen glow</span>
    <input type="range" min="0" max="5" step="0.05"
      value={lighting.screenLightInfluence}
      oninput={(e) => patch('screenLightInfluence', parseFloat((e.target as HTMLInputElement).value))} />
    <span class="val">{lighting.screenLightInfluence.toFixed(2)}×</span>
  </label>

  <label class="row">
    <span>Exposure</span>
    <input type="range" min="0.1" max="3" step="0.05"
      value={lighting.exposure || 1}
      oninput={(e) => patch('exposure', parseFloat((e.target as HTMLInputElement).value))} />
    <span class="val">{(lighting.exposure || 1).toFixed(2)}×</span>
  </label>

  <div class="divider"></div>

  <div class="sub-head">
    <span>Key light</span>
    <button class="mini" onclick={resetKeyPosition} title="Restore venue position">↺ Position</button>
    <button class="mini" onclick={resetKeyColor} title="Restore venue color">↺ Color</button>
  </div>

  {#each [['X', 0], ['Y', 1], ['Z', 2]] as [label, idx]}
    <label class="row">
      <span>Key {label}</span>
      <input type="range" min="-80" max="80" step="1"
        value={(lighting.keyPosition ?? [18, 34, 24])[idx as number]}
        oninput={(e) => setKeyAxis(idx as 0 | 1 | 2, parseFloat((e.target as HTMLInputElement).value))} />
      <span class="val">{(lighting.keyPosition ?? [18, 34, 24])[idx as number].toFixed(0)}</span>
    </label>
  {/each}

  <label class="row truss-row">
    <span>Key color</span>
    <input type="color"
      value={lighting.keyColor || '#ffffff'}
      oninput={(e) => patch('keyColor', (e.target as HTMLInputElement).value)} />
    <button class="mini" onclick={resetKeyColor} title="Reset">↺</button>
  </label>

  <label class="row toggle-row">
    <span>Shadows</span>
    <input type="checkbox" checked={lighting.shadows}
      onchange={(e) => patch('shadows', (e.target as HTMLInputElement).checked)} />
    <span class="val">{lighting.shadows ? 'On' : 'Off'}</span>
  </label>

  <div class="divider"></div>

  <label class="row truss-row">
    <span>Truss color</span>
    <input type="color"
      value={lighting.trussColor || '#9aa3ad'}
      oninput={(e) => patch('trussColor', (e.target as HTMLInputElement).value)} />
    <button class="mini" onclick={resetTruss} title="Restore venue baseline">↺</button>
  </label>

  <div class="divider strong"></div>

  <div class="head">
    <span>FX</span>
    <button class="reset" onclick={resetFx} title="Reset FX controls">Reset FX</button>
  </div>

  <div class="sub-head">Beams</div>

  <label class="row toggle-row">
    <span>Enabled</span>
    <input type="checkbox" checked={atmosphere.beams}
      onchange={(e) => patchFx('beams', (e.target as HTMLInputElement).checked)} />
    <span class="val">{atmosphere.beams ? 'On' : 'Off'}</span>
  </label>

  <label class="row">
    <span>Brightness</span>
    <input type="range" min="0" max="3" step="0.05"
      value={atmosphere.beamBrightness}
      oninput={(e) => patchFx('beamBrightness', parseFloat((e.target as HTMLInputElement).value))} />
    <span class="val">{atmosphere.beamBrightness.toFixed(2)}×</span>
  </label>

  <label class="row select-row">
    <span>Palette</span>
    <select
      value={atmosphere.beamPalette}
      onchange={(e) => patchFx('beamPalette', (e.target as HTMLSelectElement).value as Stage3DAtmosphere['beamPalette'])}
    >
      {#each paletteOptions as opt}
        <option value={opt.value}>{opt.label}</option>
      {/each}
    </select>
  </label>

  <label class="row color-row">
    <span>Beam color</span>
    <input type="color"
      value={atmosphere.beamColor}
      oninput={(e) => patchFx('beamColor', (e.target as HTMLInputElement).value)} />
  </label>

  <label class="row select-row" title="How the moving heads hang (Apparition render)">
    <span>Rig</span>
    <select value={atmosphere.rig ?? 'arena'} onchange={(e) => patchFx('rig', (e.target as HTMLSelectElement).value as Stage3DRigStyle)}>
      {#each rigStyles as opt}
        <option value={opt.value}>{opt.label}</option>
      {/each}
    </select>
  </label>

  <label class="row select-row">
    <span>Pattern</span>
    <select
      value={atmosphere.beamPattern}
      onchange={(e) => patchFx('beamPattern', (e.target as HTMLSelectElement).value as Stage3DAtmosphere['beamPattern'])}
    >
      {#each beamPatterns as opt}
        <option value={opt.value}>{opt.label}</option>
      {/each}
    </select>
  </label>

  <div class="divider"></div>
  <div class="sub-head">Haze</div>

  <label class="row toggle-row">
    <span>Enabled</span>
    <input type="checkbox" checked={atmosphere.haze}
      onchange={(e) => patchFx('haze', (e.target as HTMLInputElement).checked)} />
    <span class="val">{atmosphere.haze ? 'On' : 'Off'}</span>
  </label>

  <label class="row">
    <span>Density</span>
    <input type="range" min="0.1" max="3" step="0.05"
      value={atmosphere.hazeDensity}
      oninput={(e) => patchFx('hazeDensity', parseFloat((e.target as HTMLInputElement).value))} />
    <span class="val">{atmosphere.hazeDensity.toFixed(2)}×</span>
  </label>

  <div class="divider"></div>
  <div class="sub-head">Lasers</div>

  <label class="row toggle-row">
    <span>Enabled</span>
    <input type="checkbox" checked={atmosphere.lasers}
      onchange={(e) => patchFx('lasers', (e.target as HTMLInputElement).checked)} />
    <span class="val">{atmosphere.lasers ? 'On' : 'Off'}</span>
  </label>

  <label class="row">
    <span>Brightness</span>
    <input type="range" min="0" max="3" step="0.05"
      value={atmosphere.laserBrightness}
      oninput={(e) => patchFx('laserBrightness', parseFloat((e.target as HTMLInputElement).value))} />
    <span class="val">{atmosphere.laserBrightness.toFixed(2)}×</span>
  </label>

  <label class="row">
    <span>Heads</span>
    <input type="range" min="0" max="12" step="1"
      value={atmosphere.laserHeads ?? 6}
      oninput={(e) => patchFx('laserHeads', parseInt((e.target as HTMLInputElement).value, 10))} />
    <span class="val">{atmosphere.laserHeads ?? 6}</span>
  </label>

  <label class="row toggle-row">
    <span>Stage lip</span>
    <input type="checkbox" checked={atmosphere.laserFloor !== false}
      onchange={(e) => patchFx('laserFloor', (e.target as HTMLInputElement).checked)} />
    <span class="val">{atmosphere.laserFloor !== false ? '2 lasers' : 'Off'}</span>
  </label>

  <label class="row select-row">
    <span>Palette</span>
    <select
      value={atmosphere.laserPalette}
      onchange={(e) => patchFx('laserPalette', (e.target as HTMLSelectElement).value as Stage3DAtmosphere['laserPalette'])}
    >
      {#each paletteOptions as opt}
        <option value={opt.value}>{opt.label}</option>
      {/each}
    </select>
  </label>

  <label class="row color-row">
    <span>Laser color</span>
    <input type="color"
      value={atmosphere.laserColor}
      oninput={(e) => patchFx('laserColor', (e.target as HTMLInputElement).value)} />
  </label>

  <label class="row select-row">
    <span>Pattern</span>
    <select
      value={atmosphere.laserPattern}
      onchange={(e) => patchFx('laserPattern', (e.target as HTMLSelectElement).value as Stage3DAtmosphere['laserPattern'])}
    >
      {#each laserPatterns as opt}
        <option value={opt.value}>{opt.label}</option>
      {/each}
    </select>
  </label>

  <div class="divider"></div>
  <div class="sub-head">Strips</div>

  <label class="row toggle-row">
    <span>Enabled</span>
    <input type="checkbox" checked={atmosphere.strips}
      onchange={(e) => patchFx('strips', (e.target as HTMLInputElement).checked)} />
    <span class="val">{atmosphere.strips ? 'On' : 'Off'}</span>
  </label>

  <label class="row">
    <span>Brightness</span>
    <input type="range" min="0" max="3" step="0.05"
      value={atmosphere.stripBrightness}
      oninput={(e) => patchFx('stripBrightness', parseFloat((e.target as HTMLInputElement).value))} />
    <span class="val">{atmosphere.stripBrightness.toFixed(2)}×</span>
  </label>

  <label class="row select-row" title="Where the LED strips run (Apparition render)">
    <span>Layout</span>
    <select value={atmosphere.stripLayout ?? 'edge'} onchange={(e) => patchFx('stripLayout', (e.target as HTMLSelectElement).value as Stage3DStripLayout)}>
      {#each stripLayouts as opt}
        <option value={opt.value}>{opt.label}</option>
      {/each}
    </select>
  </label>

  <label class="row select-row">
    <span>Pattern</span>
    <select
      value={atmosphere.stripPattern}
      onchange={(e) => patchFx('stripPattern', (e.target as HTMLSelectElement).value as Stage3DAtmosphere['stripPattern'])}
    >
      {#each stripPatterns as opt}
        <option value={opt.value}>{opt.label}</option>
      {/each}
    </select>
  </label>

  <div class="divider"></div>
  <div class="sub-head" title="Drawn by the Apparition render">Performers</div>
  <label class="row select-row">
    <span>On stage</span>
    <select value={performers} onchange={(e) => stage3dScene.setPerformers((e.target as HTMLSelectElement).value as Stage3DPerformers)}>
      <option value="dj">DJ</option>
      <option value="band">Band</option>
      <option value="none">Nobody</option>
    </select>
  </label>

  <div class="divider"></div>
  <div class="sub-head" title="Drawn by the Apparition render">Crowd</div>
  <label class="row toggle-row">
    <span>Enabled</span>
    <input type="checkbox" checked={crowd.enabled}
      onchange={(e) => patchCrowd('enabled', (e.target as HTMLInputElement).checked)} />
    <span class="val">{crowd.enabled ? 'On' : 'Off'}</span>
  </label>
  <label class="row">
    <span>People</span>
    <input type="range" min="0.05" max="1" step="0.05"
      value={crowd.density}
      onchange={(e) => patchCrowd('density', parseFloat((e.target as HTMLInputElement).value))} />
    <span class="val">{Math.round(crowd.density * 100)}%</span>
  </label>
  <label class="row toggle-row">
    <span>Centre barricade</span>
    <input type="checkbox" checked={crowd.barricade}
      onchange={(e) => patchCrowd('barricade', (e.target as HTMLInputElement).checked)} />
    <span class="val">{crowd.barricade ? 'On' : 'Off'}</span>
  </label>
  <label class="row">
    <span>Movement</span>
    <input type="range" min="0" max="2" step="0.05"
      value={crowd.motion}
      oninput={(e) => patchCrowd('motion', parseFloat((e.target as HTMLInputElement).value))} />
    <span class="val">{crowd.motion.toFixed(2)}×</span>
  </label>
  <label class="row toggle-row">
    <span>Audio reactive</span>
    <input type="checkbox" checked={crowd.audio}
      onchange={(e) => patchCrowd('audio', (e.target as HTMLInputElement).checked)} />
    <span class="val">{crowd.audio ? 'On' : 'Off'}</span>
  </label>
  <label class="row toggle-row">
    <span>Phones</span>
    <input type="checkbox" checked={crowd.phones}
      onchange={(e) => patchCrowd('phones', (e.target as HTMLInputElement).checked)} />
    <span class="val">{crowd.phones ? 'On' : 'Off'}</span>
  </label>
  <label class="row">
    <span>Phones up</span>
    <input type="range" min="0" max="0.8" step="0.05"
      value={crowd.phoneAmount}
      onchange={(e) => patchCrowd('phoneAmount', parseFloat((e.target as HTMLInputElement).value))} />
    <span class="val">{Math.round(crowd.phoneAmount * 100)}%</span>
  </label>
</div>

<style>
  .lighting {
    display: flex;
    flex-direction: column;
    gap: 4px;
    width: 100%;
    min-width: 0;
    padding: 4px 0 8px;
    overflow: hidden;
    box-sizing: border-box;
  }
  .lighting * { box-sizing: border-box; min-width: 0; }
  /* Eyebrows. */
  .head, .sub-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    min-height: 22px;
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    color: var(--ga-ink-2);
  }
  .sub-head { margin-top: 2px; }
  .reset,
  .mini {
    height: var(--ga-control-h-sm, 22px);
    font: inherit;
    font-size: var(--ga-text-meta, 11px);
    font-weight: var(--ga-weight-control, 600);
    letter-spacing: 0;
    text-transform: none;
    background: transparent;
    border: 1px solid var(--ga-line-2);
    color: var(--ga-ink-1);
    border-radius: var(--ga-r-hard, 5px);
    padding: 0 8px;
    cursor: pointer;
    white-space: nowrap;
  }
  .reset:hover,
  .mini:hover { color: var(--ga-ink-0); border-color: var(--ga-line-3); }
  .mini { padding: 0 6px; }
  .divider {
    height: 1px;
    background: var(--ga-line-1);
    margin: 6px 0;
  }
  .divider.strong {
    background: var(--ga-line-2);
    margin: 10px 0 6px;
  }
  /* One fixed label column for every row kind (sliders, menus, colours,
     switches), so all the controls start on the same line. */
  .row {
    display: grid;
    grid-template-columns: 100px minmax(0, 1fr) 44px;
    align-items: center;
    gap: 8px;
    min-height: var(--ga-control-h, 26px);
    font-size: var(--ga-text-control, 12px);
    color: var(--ga-ink-1);
  }
  .row input[type=range] {
    -webkit-appearance: none;
    width: 100%;
    height: 3px;
    border-radius: 3px;
    background: var(--ga-line-3);
    outline: none;
  }
  .row input[type=range]::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 13px; height: 13px;
    border-radius: 50%;
    background: var(--ga-selection-line);
    cursor: pointer;
  }
  .row input[type=range]::-moz-range-thumb {
    width: 13px; height: 13px;
    border: none; border-radius: 50%;
    background: var(--ga-selection-line);
    cursor: pointer;
  }
  .val {
    text-align: right;
    font-family: var(--ga-font-mono, ui-monospace, monospace);
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-1);
  }
  .truss-row {
    grid-template-columns: 100px minmax(0, 1fr) 28px;
  }
  .select-row,
  .color-row {
    grid-template-columns: 100px minmax(0, 1fr);
  }
  .select-row select {
    width: 100%;
    min-width: 0;
    height: var(--ga-control-h, 26px);
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard, 5px);
    background: var(--ga-slot);
    color: var(--ga-ink-0);
    font: inherit;
    font-size: var(--ga-text-control, 12px);
    padding: 0 20px 0 7px;
    text-overflow: ellipsis;
  }
  .select-row select:focus {
    outline: none;
    border-color: var(--ga-selection-line);
  }
  .truss-row input[type=color],
  .color-row input[type=color] {
    width: 100%;
    height: var(--ga-control-h-sm, 22px);
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard, 5px);
    background: none;
    cursor: pointer;
    padding: 2px;
  }
  .toggle-row {
    grid-template-columns: 100px minmax(0, 1fr) auto;
  }
  .toggle-row input[type=checkbox] {
    width: 16px;
    height: 16px;
    accent-color: var(--ga-selection-line);
    cursor: pointer;
  }
</style>

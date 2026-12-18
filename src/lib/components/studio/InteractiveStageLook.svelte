<script lang="ts">
  /**
   * The Apparition stage's look, orbs, input and music
   * (forge/interactiveStage.ts → interactive_stage.rs). Shared by the
   * layer's inline panel and the Studio's Look & stage tab, so the two never
   * disagree. Every control here reaches the core; changing a material,
   * a light or the haze never restarts the orbs.
   */
  import MusicMotionControl from '../MusicMotionControl.svelte';
  import { SPECTER_MOTION_INPUTS } from '../../audio/audioMotion';
  import { defaultInteractiveInput, type InputForce, type InteractiveScene, type TrackingSource } from '../../mobile/studio/interactive';
  import { makeEffect } from '../../mobile/studio/interactiveEffects';
  import {
    defaultApparitionStage,
    defaultStageBeams,
    defaultStageSwarm,
    defaultStageShadows,
    type StageShadows,
    defaultStageEmbers,
    defaultStageGoo,
    GOO_FINISHES,
    type StageEmbers,
    type StageGoo,
    type GooFinish,
    type StageSwarm,
    STAGE_LOOK_DEFAULTS,
    type StageBeams,
    type ApparitionStage,
    type OrbFinish,
    type ReliefWorld,
    type StageSurface,
    type WallSurface,
  } from '../../scene3d/worldModel';

  type Section = 'materials' | 'lighting' | 'picture' | 'orbs' | 'swarm' | 'embers' | 'goo' | 'beams' | 'input' | 'music';
  interface Props {
    scene: InteractiveScene;
    /** `step`: a single change (a menu, a switch) and its own undo step. */
    onscene: (next: InteractiveScene, step: boolean) => void;
    /** A slider is about to move: remember the scene for undo. */
    onstart: () => void;
    sections?: Section[];
    /** Phone or tablet: no camera tracking here. */
    handheld?: boolean;
  }
  let { scene, onscene, onstart, sections = ['materials', 'lighting', 'picture', 'orbs', 'swarm', 'embers', 'goo', 'beams', 'input', 'music'], handheld = false }: Props = $props();

  const SURFACES: { value: StageSurface; label: string }[] = [
    { value: 'obsidian', label: 'Obsidian' },
    { value: 'limestone', label: 'Limestone' },
    { value: 'chrome', label: 'Chrome' },
    { value: 'brass', label: 'Brass' },
    { value: 'crystal-glass', label: 'Crystal glass' },
    { value: 'alabaster', label: 'Alabaster' },
    { value: 'real-object', label: 'Real object (light only)' },
  ];
  const WALLS: { value: WallSurface; label: string }[] = [
    { value: 'match', label: 'Match the stage' },
    { value: 'obsidian', label: 'Obsidian' },
    { value: 'limestone', label: 'Limestone' },
    { value: 'chrome', label: 'Chrome' },
    { value: 'brass', label: 'Brass' },
    { value: 'alabaster', label: 'Alabaster' },
    { value: 'catcher', label: 'Catcher (light only)' },
  ];
  const ORBS: { value: OrbFinish; label: string }[] = [
    { value: 'mercury', label: 'Mercury' },
    { value: 'crystal', label: 'Crystal' },
    { value: 'obsidian', label: 'Volcanic obsidian' },
    { value: 'emissive', label: 'Glowing bands' },
    { value: 'soap', label: 'Soap film' },
    { value: 'snow', label: 'Snow' },
  ];
  const TRACKING: { value: TrackingSource; label: string }[] = [
    { value: 'off', label: 'Touch and mouse' },
    { value: 'hands', label: 'Hands' },
    { value: 'body', label: 'Body' },
    { value: 'both', label: 'Hands and body' },
  ];
  const FORCES: { value: InputForce; label: string }[] = [
    { value: 'attract', label: 'Attract' },
    { value: 'repel', label: 'Repel' },
    { value: 'vortex', label: 'Vortex' },
  ];
  const DIRECTIONS = ['Above', 'Above right', 'Right', 'Below right', 'Below', 'Below left', 'Left', 'Above left'];
  const compass = (deg: number) => DIRECTIONS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

  const world = $derived(scene.world as ReliefWorld);
  const stage = $derived<ApparitionStage>(world?.apparition ?? defaultApparitionStage());
  const look = $derived({ ...STAGE_LOOK_DEFAULTS, ...Object.fromEntries(Object.entries(stage).filter(([, v]) => v !== undefined)) } as typeof STAGE_LOOK_DEFAULTS & ApparitionStage);
  const catcher = $derived(stage.surface === 'real-object' || world?.look === 'effects');
  const balls = $derived(scene.effects?.find((e) => e.enabled && e.kind === 'balls3d'));
  const input = $derived(scene.input ?? defaultInteractiveInput());
  const has = (s: Section) => sections.includes(s);

  const sliderKeys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'];
  const startKey = (e: KeyboardEvent) => {
    if (sliderKeys.includes(e.key) && !e.repeat) onstart();
  };

  function setWorld(patch: Partial<ReliefWorld>, step = false) {
    if (world) onscene({ ...scene, world: { ...world, ...patch } }, step);
  }
  function setStage(patch: Partial<ApparitionStage>, step = false) {
    if (world) setWorld({ apparition: { ...(world.apparition ?? defaultApparitionStage()), ...patch } }, step);
  }
  function setBalls(key: string, value: number) {
    const effects = scene.effects ?? [];
    if (!effects.some((e) => e.kind === 'balls3d')) {
      const e = makeEffect('balls3d');
      e.params[key] = value;
      onscene({ ...scene, effects: [...effects, e] }, true);
      return;
    }
    onscene({ ...scene, effects: effects.map((e) => (e.kind === 'balls3d' && e === (balls ?? e) ? { ...e, params: { ...e.params, [key]: value } } : e)) }, false);
  }
  /** The backdrop; Catcher is the world's real-wall switch too, so Classic agrees. */
  function setWall(value: WallSurface) {
    if (!world) return;
    const apparition = { ...(world.apparition ?? defaultApparitionStage()), wallSurface: value };
    onscene({ ...scene, world: { ...world, wall: { ...world.wall, catcher: value === 'catcher' }, apparition } }, true);
  }
  const beams = $derived<StageBeams>(stage.beams ?? { ...defaultStageBeams(), count: 0 });
  function setBeams(patch: Partial<StageBeams>, step = false) {
    const base = stage.beams ?? { ...defaultStageBeams(), count: 0 };
    setStage({ beams: { ...base, ...patch } }, step);
  }
  const swarm = $derived<StageSwarm>(stage.swarm ?? { ...defaultStageSwarm(), count: 0 });
  function setSwarm(patch: Partial<StageSwarm>, step = false) {
    const base = stage.swarm ?? { ...defaultStageSwarm(), count: 0 };
    setStage({ swarm: { ...base, ...patch } }, step);
  }
  const shadows = $derived<StageShadows>(stage.shadows ?? { ...defaultStageShadows(), light: 0 });
  function setShadows(patch: Partial<StageShadows>, step = false) {
    const base = stage.shadows ?? { ...defaultStageShadows(), light: 0 };
    setStage({ shadows: { ...base, ...patch } }, step);
  }
  const embers = $derived<StageEmbers>(stage.embers ?? { ...defaultStageEmbers(), count: 0 });
  const setEmbers = (patch: Partial<StageEmbers>, step = false) => setStage({ embers: { ...(stage.embers ?? { ...defaultStageEmbers(), count: 0 }), ...patch } }, step);
  const goo = $derived<StageGoo>(stage.goo ?? { ...defaultStageGoo(), count: 0 });
  const setGoo = (patch: Partial<StageGoo>, step = false) => setStage({ goo: { ...(stage.goo ?? { ...defaultStageGoo(), count: 0 }), ...patch } }, step);
  const GOO_LABELS: Record<GooFinish, string> = { chrome: 'Liquid chrome', milk: 'Milk', glass: 'Glass', gold: 'Gold', pearl: 'Pearl', iridescent: 'Iridescent', lacquer: 'Lacquer' };
  const ball = (key: string, fallback: number) => balls?.params?.[key] ?? fallback;
  function setInput(patch: Partial<typeof input>, step = true) {
    onscene({ ...scene, input: { ...input, ...patch } }, step);
  }
</script>

{#if world}
  <div class="stage-look">
    {#if has('materials')}
      <div class="section">Materials</div>
      <label class="row"><span>Stage</span>
        <select value={stage.surface} onchange={(e) => setStage({ surface: e.currentTarget.value as StageSurface }, true)}>
          {#each SURFACES as o}<option value={o.value}>{o.label}</option>{/each}
        </select><i></i>
      </label>
      {#if !catcher}
        <label class="row"><span>Backdrop</span>
          <select value={world.wall.catcher ? 'catcher' : look.wallSurface} onchange={(e) => setWall(e.currentTarget.value as WallSurface)}>
            {#each WALLS as o}<option value={o.value}>{o.label}</option>{/each}
          </select><i></i>
        </label>
      {/if}
      <label class="row"><span>Orbs</span>
        <select value={stage.orbs} onchange={(e) => setStage({ orbs: e.currentTarget.value as OrbFinish }, true)}>
          {#each ORBS as o}<option value={o.value}>{o.label}</option>{/each}
        </select><i></i>
      </label>
      {#if stage.orbs === 'snow'}
        <label class="row"><span>Melts on</span>
          <select value={stage.snowMelt ?? 'either'} onchange={(e) => setStage({ snowMelt: e.currentTarget.value as ApparitionStage['snowMelt'] }, true)}>
            <option value="either">A beat or a touch</option>
            <option value="beat">A strong beat</option>
            <option value="touch">A touch</option>
            <option value="never">Never</option>
          </select><i></i>
        </label>
      {/if}
      {#if stage.orbs === 'emissive'}
        <label class="row"><span>Band color</span>
          <input type="color" value={look.orbGlowColor} onfocus={onstart} oninput={(e) => setStage({ orbGlowColor: e.currentTarget.value })} /><i></i>
        </label>
      {/if}
      <label class="row"><span>Bevel</span>
        <input type="range" min="0" max="0.08" step="0.002" value={look.bevel} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setStage({ bevel: +e.currentTarget.value })} />
        <output>{Math.round(look.bevel * 1000)} mm</output>
      </label>
      <label class="row"><span>Wet marks</span>
        <input type="range" min="0" max="30" step="1" value={look.wet} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setStage({ wet: +e.currentTarget.value })} />
        <output>{look.wet ? `${Math.round(look.wet)} s` : 'Off'}</output>
      </label>
    {/if}

    {#if has('lighting')}
      <div class="section">Lighting</div>
      <label class="row"><span>Key direction</span>
        <input type="range" min="-180" max="180" step="1" value={look.keyAzimuth} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setStage({ keyAzimuth: +e.currentTarget.value, keyElevation: look.keyElevation })} />
        <output>{compass(look.keyAzimuth)}</output>
      </label>
      <label class="row"><span>Key height</span>
        <input type="range" min="5" max="85" step="1" value={look.keyElevation} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setStage({ keyElevation: +e.currentTarget.value, keyAzimuth: look.keyAzimuth })} />
        <output>{Math.round(look.keyElevation)}°</output>
      </label>
      <label class="row"><span>Key brightness</span>
        <input type="range" min="0" max="5.6" step="0.1" value={world.sun.power} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setWorld({ sun: { ...world.sun, power: +e.currentTarget.value } })} />
        <output>{world.sun.power.toFixed(1)}</output>
      </label>
      <label class="row"><span>Key color</span>
        <input type="color" value={world.sun.color} onfocus={onstart} oninput={(e) => setWorld({ sun: { ...world.sun, color: e.currentTarget.value } })} /><i></i>
      </label>
      <label class="row"><span>Rim brightness</span>
        <input type="range" min="0.36" max="3.6" step="0.05" value={Math.max(0.36, world.fill.power)} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setWorld({ fill: { ...world.fill, power: +e.currentTarget.value } })} />
        <output>{Math.max(0.36, world.fill.power).toFixed(1)}</output>
      </label>
      <label class="row"><span>Rim color</span>
        <input type="color" value={world.fill.color} onfocus={onstart} oninput={(e) => setWorld({ fill: { ...world.fill, color: e.currentTarget.value } })} /><i></i>
      </label>
      <label class="row"><span>Shafts</span>
        <input type="range" min="0" max="2" step="0.05" value={look.practical} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setStage({ practical: +e.currentTarget.value })} />
        <output>{look.practical ? `${Math.round(look.practical * 100)}%` : 'Off'}</output>
      </label>
      {#if look.practical > 0}
        <label class="row"><span>Gobo</span>
          <input type="range" min="0" max="1" step="0.01" value={look.gobo} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setStage({ gobo: +e.currentTarget.value })} />
          <output>{Math.round(look.gobo * 100)}%</output>
        </label>
      {/if}
      <label class="row"><span>Haze</span>
        <input type="range" min="0" max="1" step="0.01" value={look.haze} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setStage({ haze: +e.currentTarget.value })} />
        <output>{Math.round(look.haze * 100)}%</output>
      </label>
    {/if}

    {#if has('picture')}
      <div class="section">Picture</div>
      <label class="row"><span>Glow</span>
        <input type="range" min="0" max="2" step="0.01" value={world.bloom} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setWorld({ bloom: +e.currentTarget.value })} />
        <output>{Math.round(world.bloom * 100)}%</output>
      </label>
      <label class="row"><span>Exposure</span>
        <input type="range" min="-3" max="3" step="0.1" value={world.exposure} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setWorld({ exposure: +e.currentTarget.value })} />
        <output>{world.exposure > 0 ? '+' : ''}{world.exposure.toFixed(1)}</output>
      </label>
      {#if world.source !== 'room'}
        <label class="row"><span>Lens</span>
          <input type="range" min="0" max="1" step="0.01" value={world.lens} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setWorld({ lens: +e.currentTarget.value })} />
          <output>{world.lens < 0.34 ? 'Long' : world.lens < 0.67 ? 'Normal' : 'Wide'}</output>
        </label>
      {/if}
    {/if}

    {#if has('orbs')}
      <div class="section">Orbs</div>
      <label class="row"><span>Count</span>
        <input type="range" min="8" max="512" step="1" value={ball('amount', 110)} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setBalls('amount', +e.currentTarget.value)} />
        <output>{Math.round(ball('amount', 110))}</output>
      </label>
      <label class="row"><span>Size</span>
        <input type="range" min="0" max="1" step="0.01" value={ball('size', 0.3)} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setBalls('size', +e.currentTarget.value)} />
        <output>{Math.round(ball('size', 0.3) * 100)}%</output>
      </label>
      <label class="row"><span>Size variety</span>
        <input type="range" min="0" max="1" step="0.01" value={ball('variety', 0.6)} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setBalls('variety', +e.currentTarget.value)} />
        <output>{Math.round(ball('variety', 0.6) * 100)}%</output>
      </label>
      <label class="row"><span>Hero orbs</span>
        <input type="range" min="0" max="1" step="0.01" value={look.heroShare} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setStage({ heroShare: +e.currentTarget.value })} />
        <output>{Math.round(look.heroShare * 100)}%</output>
      </label>
      <label class="row"><span>Gravity</span>
        <input type="range" min="0" max="2" step="0.01" value={world.gravity} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setWorld({ gravity: +e.currentTarget.value })} />
        <output>{world.gravity.toFixed(2)} g</output>
      </label>
      <label class="row"><span>Bounce</span>
        <input type="range" min="0" max="1" step="0.01" value={ball('bounce', 0.6)} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setBalls('bounce', +e.currentTarget.value)} />
        <output>{Math.round(ball('bounce', 0.6) * 100)}%</output>
      </label>
      <label class="row"><span>Friction</span>
        <input type="range" min="0" max="1" step="0.01" value={ball('friction', 0.25)} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setBalls('friction', +e.currentTarget.value)} />
        <output>{Math.round(ball('friction', 0.25) * 100)}%</output>
      </label>
      <label class="row"><span>Lifetime</span>
        <input type="range" min="1" max="40" step="1" value={ball('lifetime', 14)} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setBalls('lifetime', +e.currentTarget.value)} />
        <output>{Math.round(ball('lifetime', 14))} s</output>
      </label>
    {/if}

    {#if has('swarm')}
      <div class="section">Swarm</div>
      <label class="row"><span>Grains</span>
        <input type="range" min="0" max="16000" step="250" value={swarm.count} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setSwarm({ count: +e.currentTarget.value })} />
        <output>{swarm.count ? swarm.count.toLocaleString() : 'Off'}</output>
      </label>
      {#if swarm.count > 0}
        <label class="row"><span>Grain color</span>
          <input type="color" value={swarm.color} onfocus={onstart} oninput={(e) => setSwarm({ color: e.currentTarget.value })} /><i></i>
        </label>
        <label class="row"><span>Glow</span>
          <input type="range" min="0" max="12" step="0.1" value={swarm.glow} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setSwarm({ glow: +e.currentTarget.value })} />
          <output>{swarm.glow.toFixed(1)}</output>
        </label>
        <label class="row"><span>Grain size</span>
          <input type="range" min="0" max="1" step="0.01" value={swarm.size} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setSwarm({ size: +e.currentTarget.value })} />
          <output>{Math.round(swarm.size * 100)}%</output>
        </label>
        <label class="row"><span>Drift</span>
          <input type="range" min="0" max="1" step="0.01" value={swarm.drift} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setSwarm({ drift: +e.currentTarget.value })} />
          <output>{Math.round(swarm.drift * 100)}%</output>
        </label>
        <label class="row"><span>Weight</span>
          <input type="range" min="0" max="1" step="0.01" value={swarm.gravity} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setSwarm({ gravity: +e.currentTarget.value })} />
          <output>{Math.round(swarm.gravity * 100)}%</output>
        </label>
        <label class="row"><span>Lines</span>
          <input type="range" min="0" max="1.5" step="0.05" value={swarm.links ?? 0} title="Join grains nearer than this with lines: a plexus (up to 160 grains)" onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setSwarm({ links: +e.currentTarget.value })} />
          <output>{swarm.links ? `${swarm.links.toFixed(2)} m` : 'Off'}</output>
        </label>
      {/if}
    {/if}

    {#if catcher}
      <div class="section">Shadows</div>
      <label class="row"><span>Wall light</span>
        <input type="range" min="0" max="1" step="0.01" value={shadows.light} title="A faint light on the real objects, with the shadows of everything floating in front cut out of it" onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setShadows({ light: +e.currentTarget.value })} />
        <output>{shadows.light ? `${Math.round(shadows.light * 100)}%` : 'Off'}</output>
      </label>
      {#if shadows.light > 0}
        <label class="row"><span>Softness</span>
          <input type="range" min="0" max="1" step="0.01" value={shadows.soft} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setShadows({ soft: +e.currentTarget.value })} />
          <output>{Math.round(shadows.soft * 100)}%</output>
        </label>
        <label class="row"><span>Light from</span>
          <input type="range" min="-180" max="180" step="5" value={shadows.azimuth} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setShadows({ azimuth: +e.currentTarget.value })} />
          <output>{compass(shadows.azimuth)}</output>
        </label>
        <label class="row"><span>Wall tone</span>
          <input type="color" value={shadows.color} onfocus={onstart} oninput={(e) => setShadows({ color: e.currentTarget.value })} /><i></i>
        </label>
      {/if}
    {/if}

    {#if has('embers')}
      <div class="section">Fire and embers</div>
      <label class="row"><span>Embers</span>
        <input type="range" min="0" max="12000" step="250" value={embers.count} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setEmbers({ count: +e.currentTarget.value })} />
        <output>{embers.count ? embers.count.toLocaleString() : 'Off'}</output>
      </label>
      {#if embers.count > 0}
        <label class="row"><span>Ember color</span>
          <input type="color" value={embers.color} onfocus={onstart} oninput={(e) => setEmbers({ color: e.currentTarget.value })} /><i></i>
        </label>
        <label class="row"><span>Heat</span>
          <input type="range" min="0" max="12" step="0.1" value={embers.glow} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setEmbers({ glow: +e.currentTarget.value })} />
          <output>{embers.glow.toFixed(1)}</output>
        </label>
        <label class="row"><span>Rise</span>
          <input type="range" min="0" max="1" step="0.01" value={embers.rise} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setEmbers({ rise: +e.currentTarget.value })} />
          <output>{Math.round(embers.rise * 100)}%</output>
        </label>
      {/if}
    {/if}

    {#if has('goo')}
      <div class="section">Goo</div>
      <label class="row"><span>Blobs</span>
        <input type="range" min="0" max="96" step="1" value={goo.count} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setGoo({ count: +e.currentTarget.value })} />
        <output>{goo.count || 'Off'}</output>
      </label>
      {#if goo.count > 0}
        <label class="row"><span>Finish</span>
          <select value={goo.finish} onchange={(e) => setGoo({ finish: e.currentTarget.value as GooFinish }, true)}>
            {#each GOO_FINISHES as f}<option value={f}>{GOO_LABELS[f]}</option>{/each}
          </select><i></i>
        </label>
        <label class="row"><span>Colors</span>
          <span class="pair">
            <input type="color" value={goo.colorA} onfocus={onstart} oninput={(e) => setGoo({ colorA: e.currentTarget.value })} />
            <input type="color" value={goo.colorB} onfocus={onstart} oninput={(e) => setGoo({ colorB: e.currentTarget.value })} />
          </span><i></i>
        </label>
        <label class="row"><span>Blob size</span>
          <input type="range" min="0" max="1" step="0.01" value={goo.size} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setGoo({ size: +e.currentTarget.value })} />
          <output>{Math.round(goo.size * 100)}%</output>
        </label>
        <label class="row"><span>Glow</span>
          <input type="range" min="0" max="8" step="0.1" value={goo.glow} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setGoo({ glow: +e.currentTarget.value })} />
          <output>{goo.glow.toFixed(1)}</output>
        </label>
      {/if}
    {/if}

    {#if has('beams')}
      <div class="section">Light beams</div>
      <label class="row"><span>Beams</span>
        <input type="range" min="0" max="4" step="1" value={beams.count} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setBeams({ count: +e.currentTarget.value })} />
        <output>{beams.count || 'Off'}</output>
      </label>
      {#if beams.count > 0}
        <label class="row"><span>Beam color</span>
          <input type="color" value={beams.color} onfocus={onstart} oninput={(e) => setBeams({ color: e.currentTarget.value })} /><i></i>
        </label>
        <label class="row"><span>Brightness</span>
          <input type="range" min="0" max="4" step="0.05" value={beams.power} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setBeams({ power: +e.currentTarget.value })} />
          <output>{Math.round(beams.power * 100)}%</output>
        </label>
        <label class="row"><span>Width</span>
          <input type="range" min="1" max="30" step="0.5" value={beams.spread} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setBeams({ spread: +e.currentTarget.value })} />
          <output>{beams.spread.toFixed(1)}°</output>
        </label>
        <label class="row"><span>Sweep</span>
          <input type="range" min="0" max="2" step="0.01" value={beams.speed} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setBeams({ speed: +e.currentTarget.value })} />
          <output>{beams.speed ? beams.speed.toFixed(2) : 'Still'}</output>
        </label>
        <label class="row"><span>Follow touches</span>
          <input type="checkbox" checked={beams.follow} onchange={(e) => setBeams({ follow: e.currentTarget.checked }, true)} /><i></i>
        </label>
      {/if}
    {/if}

    {#if has('input') && !handheld}
      <div class="section">Input</div>
      <label class="row"><span>Source</span>
        <select value={input.tracking} onchange={(e) => setInput({ tracking: e.currentTarget.value as TrackingSource })}>
          {#each TRACKING as o}<option value={o.value}>{o.label}</option>{/each}
        </select><i></i>
      </label>
      {#if input.tracking !== 'off'}
        <label class="row"><span>Force</span>
          <select value={input.force} onchange={(e) => setInput({ force: e.currentTarget.value as InputForce })}>
            {#each FORCES as o}<option value={o.value}>{o.label}</option>{/each}
          </select><i></i>
        </label>
        <label class="row"><span>Strength</span>
          <input type="range" min="0" max="1" step="0.01" value={input.strength} onpointerdown={onstart} onkeydown={startKey} oninput={(e) => setInput({ strength: +e.currentTarget.value }, false)} />
          <output>{Math.round(input.strength * 100)}%</output>
        </label>
      {/if}
    {/if}

    {#if has('music')}
      <div class="section">Music</div>
      <div class="music">
        <MusicMotionControl settings={look.music} inputs={SPECTER_MOTION_INPUTS} onchange={(next) => setStage({ music: { on: next.on, amount: next.amount } }, true)} />
      </div>
    {/if}
  </div>
{/if}

<style>
  .stage-look {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 0 2px;
  }
  .section {
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--ga-line-1, rgba(255, 255, 255, 0.06));
    color: var(--ga-ink-2, #7d8592);
    font-size: var(--ga-text-meta, 11px);
    font-weight: 600;
  }
  .row {
    display: grid;
    grid-template-columns: 96px minmax(0, 1fr) 52px;
    align-items: center;
    gap: 8px;
    min-height: 24px;
    margin: 0;
    font-size: var(--ga-text-body, 12px);
  }
  .row > span {
    color: var(--ga-ink-1, #aab1bd);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .row select,
  .row input[type='range'] {
    width: 100%;
    min-width: 0;
    margin: 0;
  }
  /* Menus take the value column too: their labels are words, not numbers. */
  .row select {
    grid-column: 2 / 4;
  }
  .row i {
    display: none;
  }
  .pair {
    display: flex;
    gap: 6px;
  }
  .row input[type='checkbox'] {
    justify-self: start;
    margin: 0;
  }
  .row input[type='color'] {
    width: 40px;
    height: 20px;
    padding: 0;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 3px);
    background: none;
    justify-self: start;
  }
  .row output {
    color: var(--ga-ink-1, #aab1bd);
    font-size: var(--ga-text-meta, 11px);
    font-variant-numeric: tabular-nums;
    text-align: right;
    white-space: nowrap;
  }
  .music :global(.music-motion) {
    border-bottom: 0;
    margin-bottom: 0;
  }
</style>

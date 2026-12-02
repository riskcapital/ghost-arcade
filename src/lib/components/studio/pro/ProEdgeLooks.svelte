<script lang="ts">
  /**
   * A surface's outline effects, both ways the desktop and the phone offer them:
   * Looks: the gallery of ready-made Looks with a palette, amount, speed and width, always open;
   * Edge effects: the Look as its own list of effects, each with its outline, fill, animation,
   * chase and beat, edited one by one as in the desktop's Edge Effects panel.
   */
  import Icon from '../StudioIcon.svelte';
  import MapIcon from '../mapping/MapIcon.svelte';
  import InfoTip from '../ui/InfoTip.svelte';
  import ProMenu from './ProMenu.svelte';
  import { EDGE_LOOKS } from '../../../mobile/studio/looks/edgeLookCatalog';
  import { LOOK_PALETTES, lookPalette } from '../../../mobile/studio/looks/edgeLooks';
  import { EDGE_ANIMATION_TYPES, EDGE_FILL_TYPES, EDGE_STROKE_TYPES, edgeTypeDef, type EdgeParamDef } from '../../../mobile/studio/looks/edgeEffectCatalog';
  import { MOBILE_EDGE_ANIMATIONS, MOBILE_EDGE_FILLS, MOBILE_EDGE_PARAM_KEYS, MOBILE_EDGE_STROKES } from '../../../mobile/studio/looks/renderer';
  import { MAX_EDGE_EFFECTS, lookAsStack, newEdgeEffect, withEdgeEffect, withPartType } from '../../../mobile/studio/looks/edgeStack';
  import type { EdgeEffect, LookConfig } from '../../../mobile/studio/looks/types';

  let {
    look,
    name,
    onchange,
    onstart,
    onapplyall,
  }: {
    look: LookConfig | undefined;
    name: string;
    /** The surface's new Look. */
    onchange: (look: LookConfig | undefined) => void;
    /** Before a change: one undo step (a slider takes it on press, then changes live). */
    onstart: () => void;
    onapplyall: () => void;
  } = $props();

  let menu = $state<{ x: number; y: number; index: number } | null>(null);
  const STROKES = EDGE_STROKE_TYPES.filter((t) => MOBILE_EDGE_STROKES.includes(t.type));
  const FILLS = EDGE_FILL_TYPES.filter((t) => MOBILE_EDGE_FILLS.includes(t.type));
  const ANIMATIONS = EDGE_ANIMATION_TYPES.filter((t) => MOBILE_EDGE_ANIMATIONS.includes(t.type)).map((t) => ({ ...t, label: t.type === 'concentric' ? 'Echoes' : t.type === 'flipY' ? 'Flip' : t.label }));
  const CHASE = [['none', 'Off'], ['order', 'Surface order'], ['leftToRight', 'Left to right'], ['radial', 'From the centre']];
  const BEAT = [['none', 'Off'], ['pulse', 'Pulse'], ['boost', 'Boost'], ['strobe', 'Strobe'], ['step', 'Step']];
  const current = $derived(look ? EDGE_LOOKS.find((l) => l.id === look.id) : undefined);
  const stack = $derived(look?.id === 'stack' ? (look.stack ?? []) : null);
  const fresh = (id: string, palette: string): LookConfig => ({ id, palette, enabled: true, amount: look?.amount ?? 1, speed: look?.speed ?? 1, width: look?.width ?? 1 });

  function patch(changes: Partial<LookConfig>) {
    if (!look) return;
    onstart();
    onchange({ ...look, ...changes });
  }
  function slide(changes: Partial<LookConfig>) {
    if (!look) return;
    onchange({ ...look, ...changes });
  }
  function palette(id: string) {
    if (!look) { onstart(); onchange(fresh('neon-pulse', id)); return; }
    onstart();
    if (stack) {
      const [a, b] = lookPalette(id).colors;
      onchange({ ...look, palette: id, stack: stack.map((e) => ({ ...e, stroke: { ...e.stroke, color: a }, fill: { ...e.fill, color: b } })) });
    } else onchange({ ...look, palette: id });
  }
  function effect(index: number, change: (e: EdgeEffect) => EdgeEffect, undoable = true) {
    if (!look) return;
    if (undoable) onstart();
    onchange(withEdgeEffect(look, index, change));
  }
  function moveEffect(from: number, to: number) {
    if (!stack || to < 0 || to >= stack.length) return;
    const next = stack.slice();
    const [e] = next.splice(from, 1);
    next.splice(to, 0, e);
    onstart();
    onchange({ ...look!, stack: next });
  }
  const shown = (params: EdgeParamDef[]) => params.filter((p) => MOBILE_EDGE_PARAM_KEYS.has(p.key) && (p.kind === 'number' || p.kind === 'color'));
  const fill = (v: number, lo: number, hi: number) => (hi > lo ? Math.max(0, Math.min(1, (v - lo) / (hi - lo))) : 0);
  const hex = (c: unknown) => '#' + (Array.isArray(c) ? c : [1, 1, 1]).slice(0, 3).map((n) => Math.round(Math.max(0, Math.min(1, Number(n))) * 255).toString(16).padStart(2, '0')).join('');
  const rgba = (h: string, alpha = 1) => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255, alpha];
  const fmt = (v: number, p: EdgeParamDef) => (p.format === 'percent' ? `${Math.round(v * 100)}%` : p.format === 'int' ? String(Math.round(v)) : Math.abs((p.max ?? 1) - (p.min ?? 0)) >= 20 ? v.toFixed(0) : v.toFixed(2));
</script>

{#snippet partRows(index: number, kind: 'stroke' | 'fill' | 'animation', e: EdgeEffect)}
  {@const def = edgeTypeDef(kind, e[kind]?.type ?? 'none')}
  {#each shown(def?.params ?? []) as p (p.key)}
    {#if p.kind === 'color'}
      <label class="pp-row colour"><span>{p.label}</span><input type="color" value={hex(e[kind][p.key])} onchange={(ev) => effect(index, (x) => ({ ...x, [kind]: { ...x[kind], [p.key]: rgba(ev.currentTarget.value, Array.isArray(x[kind][p.key]) ? x[kind][p.key][3] : 1) } }))} /></label>
    {:else}
      {@const v = Number(e[kind][p.key] ?? def?.defaults[p.key] ?? 0)}
      <label class="pp-row slider"><span>{p.label}</span><input type="range" min={p.min ?? 0} max={p.max ?? 1} step={p.step ?? 0.01} value={v} style:--range-fill={fill(v, p.min ?? 0, p.max ?? 1)} onpointerdown={onstart} oninput={(ev) => effect(index, (x) => ({ ...x, [kind]: { ...x[kind], [p.key]: Number(ev.currentTarget.value) } }), false)} /><output>{fmt(v, p)}</output></label>
    {/if}
  {/each}
{/snippet}

<section class="mp pro-looks" aria-label="Looks">
  <div class="mp-head"><strong><Icon name="look" size={16} />Looks</strong>
    {#if look}<label class="pro-switch small"><span>{look.enabled ? 'On' : 'Off'}</span><input type="checkbox" role="switch" aria-label="Edge look on" checked={look.enabled} onchange={(e) => patch({ enabled: e.currentTarget.checked })} /></label>{/if}
    <InfoTip label="About Looks" text="A Look draws light along the surface's outline and moves with the beat. Choose one, then its colours. Edge effects below shows the Look as its separate effects to change one by one." />
  </div>
  <div class="look-grid" role="radiogroup" aria-label="Look">
    {#each EDGE_LOOKS as l (l.id)}<button role="radio" aria-checked={look?.id === l.id} class:active={look?.id === l.id} title={l.blurb} onclick={() => { onstart(); onchange(fresh(l.id, look?.palette ?? l.palette)); }}><img src={`${import.meta.env.BASE_URL}looks/${l.id}.png`} alt="" loading="lazy" /><span>{l.name}</span></button>{/each}
  </div>
  <p class="look-now">{stack ? 'Your own edge effects' : current ? current.blurb : look?.id === 'custom' ? 'Custom outline and fill' : 'No Look on this surface'}</p>
  <div class="palette" role="radiogroup" aria-label="Palette">
    {#each LOOK_PALETTES as p (p.id)}<button role="radio" aria-checked={look?.palette === p.id} class:active={look?.palette === p.id} aria-label={p.name} title={p.name} onclick={() => palette(p.id)}><i style:background={`linear-gradient(135deg, ${hex(p.colors[0])}, ${hex(p.colors[1])} 55%, ${hex(p.colors[2])})`}></i></button>{/each}
  </div>
  {#if look}
    <label class="pp-row slider"><span>Amount</span><input type="range" min="0" max="1" step=".01" data-default="1" value={look.amount} style:--range-fill={look.amount} onpointerdown={onstart} oninput={(e) => slide({ amount: Number(e.currentTarget.value) })} /><output>{Math.round(look.amount * 100)}%</output></label>
    <label class="pp-row slider"><span>Speed</span><input type="range" min="0" max="3" step=".01" data-default="1" value={look.speed} style:--range-fill={look.speed / 3} onpointerdown={onstart} oninput={(e) => slide({ speed: Number(e.currentTarget.value) })} /><output>{look.speed.toFixed(2)}×</output></label>
    <label class="pp-row slider"><span>Width</span><input type="range" min=".25" max="4" step=".05" data-default="1" value={look.width} style:--range-fill={(look.width - 0.25) / 3.75} onpointerdown={onstart} oninput={(e) => slide({ width: Number(e.currentTarget.value) })} /><output>{look.width.toFixed(2)}×</output></label>
    <div class="pp-row"><span>Corners</span><select disabled aria-disabled="true" aria-label="Rounded corners, coming in a later update"><option>Sharp</option></select><InfoTip label="About rounded corners" text="Rounded corners for the outline are coming in a later update." /></div>
    <div class="look-actions"><button onclick={onapplyall}><Icon name="copy" size={15} />Same on every surface</button><button onclick={() => { onstart(); onchange(undefined); }}><Icon name="trash" size={15} />Remove</button></div>
  {/if}
</section>

<section class="mp pro-edge" aria-label="Edge effects">
  <div class="mp-head"><strong><MapIcon name="shape" size={16} />Edge effects</strong>{#if stack}<span class="mp-label">{stack.length} of {MAX_EDGE_EFFECTS}</span>{/if}
    <InfoTip label="About edge effects" text="Each edge effect draws an outline, a fill, or both on this surface, in order. Blend Add makes light add up; Chase delays the effect from surface to surface; Beat makes it react to the tempo." />
  </div>
  {#if !stack}
    <p class="pp-empty">{current ? `${current.name} is made of edge effects.` : look ? 'This Look is one outline and fill.' : `${name} has no edge effects.`}</p>
    <button class="ga-act wide" onclick={() => { onstart(); onchange(lookAsStack(look)); }}><MapIcon name="shape" size={16} />{look ? 'Edit its edge effects' : 'Add an edge effect'}</button>
  {:else}
    {#each stack as e, i (e.id)}
      <article class="fx-card" class:off={!e.enabled}>
        <header>
          <button class="fx-on" aria-pressed={e.enabled} aria-label={`Edge effect ${i + 1}, ${e.enabled ? 'on' : 'off'}`} onclick={() => effect(i, (x) => ({ ...x, enabled: !x.enabled }))}><i aria-hidden="true"></i><span>{i + 1} · {edgeTypeDef('stroke', e.stroke.type)?.label ?? 'Outline'}{e.fill.type !== 'none' ? ` + ${edgeTypeDef('fill', e.fill.type)?.label}` : ''}</span></button>
          <button class="pro-icon" aria-label={`More for edge effect ${i + 1}`} aria-haspopup="menu" onclick={(ev) => { const r = ev.currentTarget.getBoundingClientRect(); menu = { x: r.left - 160, y: r.bottom + 4, index: i }; }}><svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg></button>
          <button class="pro-icon" aria-label={`Remove edge effect ${i + 1}`} onclick={() => { onstart(); onchange({ ...look!, stack: stack.filter((_, j) => j !== i) }); }}><Icon name="close" size={15} /></button>
        </header>
        <div class="pp-row"><span>Blend</span><div class="pro-seg mini" role="group" aria-label="Blend">{#each [['normal', 'Normal'], ['add', 'Add']] as [id, label]}<button class:active={e.blendMode === id} aria-pressed={e.blendMode === id} onclick={() => effect(i, (x) => ({ ...x, blendMode: id }))}>{label}</button>{/each}</div></div>
        <label class="pp-row slider"><span>Opacity</span><input type="range" min="0" max="1" step=".01" data-default="1" value={e.opacity} style:--range-fill={e.opacity} onpointerdown={onstart} oninput={(ev) => effect(i, (x) => ({ ...x, opacity: Number(ev.currentTarget.value) }), false)} /><output>{Math.round(e.opacity * 100)}%</output></label>
        <h6>Outline</h6>
        <label class="pp-row"><span>Type</span><select value={e.stroke.type} onchange={(ev) => effect(i, (x) => withPartType(x, 'stroke', ev.currentTarget.value))}>{#each STROKES as t}<option value={t.type}>{t.label}</option>{/each}</select></label>
        {@render partRows(i, 'stroke', e)}
        <h6>Fill</h6>
        <label class="pp-row"><span>Type</span><select value={e.fill.type} onchange={(ev) => effect(i, (x) => withPartType(x, 'fill', ev.currentTarget.value))}>{#each FILLS as t}<option value={t.type}>{t.label}</option>{/each}</select></label>
        {@render partRows(i, 'fill', e)}
        <h6>Motion</h6>
        <label class="pp-row"><span>Animation</span><select value={e.animation.type ?? 'none'} onchange={(ev) => effect(i, (x) => withPartType(x, 'animation', ev.currentTarget.value))}>{#each ANIMATIONS as t}<option value={t.type}>{t.label}</option>{/each}</select></label>
        {@render partRows(i, 'animation', e)}
        <label class="pp-row"><span>Chase</span><select value={e.chaseMode ?? 'none'} onchange={(ev) => effect(i, (x) => { const mode = ev.currentTarget.value; const { chaseMode: _m, chaseSpread: _s, ...rest } = x; return mode === 'none' ? (rest as EdgeEffect) : { ...rest, chaseMode: mode, chaseSpread: x.chaseSpread ?? 0.5 }; })}>{#each CHASE as [id, label]}<option value={id}>{label}</option>{/each}</select></label>
        {#if e.chaseMode}<label class="pp-row slider"><span>Chase delay</span><input type="range" min="0" max="4" step=".05" value={e.chaseSpread ?? 0.5} style:--range-fill={(e.chaseSpread ?? 0.5) / 4} onpointerdown={onstart} oninput={(ev) => effect(i, (x) => ({ ...x, chaseSpread: Number(ev.currentTarget.value) }), false)} /><output>{(e.chaseSpread ?? 0.5).toFixed(2)}</output></label>{/if}
        <label class="pp-row"><span>Beat</span><select value={e.react?.mode ?? 'none'} onchange={(ev) => effect(i, (x) => { const mode = ev.currentTarget.value; const { react: _r, ...rest } = x; return mode === 'none' ? (rest as EdgeEffect) : { ...rest, react: { source: 'beat', amount: 0.6, decay: 2, ...x.react, mode } }; })}>{#each BEAT as [id, label]}<option value={id}>{label}</option>{/each}</select></label>
        {#if e.react}<label class="pp-row slider"><span>Beat amount</span><input type="range" min="0" max="1" step=".01" value={e.react.amount} style:--range-fill={e.react.amount} onpointerdown={onstart} oninput={(ev) => effect(i, (x) => ({ ...x, react: { ...x.react!, amount: Number(ev.currentTarget.value) } }), false)} /><output>{Math.round(e.react.amount * 100)}%</output></label>{/if}
      </article>
    {/each}
    <button class="ga-act wide" disabled={stack.length >= MAX_EDGE_EFFECTS} onclick={() => { onstart(); onchange({ ...look!, enabled: true, stack: [...stack, newEdgeEffect(look!.palette)] }); }}><Icon name="plus" size={16} />Add edge effect</button>
  {/if}
</section>
{#if menu && stack}
  {@const i = menu.index}
  <ProMenu x={menu.x} y={menu.y} title={`Edge effect ${i + 1}`} onclose={() => (menu = null)}
    items={[
      { id: 'up', label: 'Move up', icon: 'up', disabled: i === 0 },
      { id: 'down', label: 'Move down', icon: 'down', disabled: i === stack.length - 1 },
      { id: 'duplicate', label: 'Duplicate', icon: 'duplicate', disabled: stack.length >= MAX_EDGE_EFFECTS, rule: true },
      { id: 'remove', label: 'Remove', icon: 'trash', danger: true, rule: true },
    ]}
    onpick={(id) => {
      if (id === 'up') moveEffect(i, i - 1);
      else if (id === 'down') moveEffect(i, i + 1);
      else if (id === 'duplicate') { onstart(); onchange({ ...look!, stack: [...stack.slice(0, i + 1), { ...JSON.parse(JSON.stringify(stack[i])), id: crypto.randomUUID() }, ...stack.slice(i + 1)] }); }
      else if (id === 'remove') { onstart(); onchange({ ...look!, stack: stack.filter((_, j) => j !== i) }); }
    }} />
{/if}

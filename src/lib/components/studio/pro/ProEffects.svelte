<script lang="ts">
  /**
   * An effect chain as the desktop shows it: every effect as a card with its on switch, opacity
   * and parameters inline, moved up or down, removed; Add effect at the end; saved chains to add
   * or swap in. First to last is the order the picture goes through them.
   */
  import Icon from '../StudioIcon.svelte';
  import ProMenu from './ProMenu.svelte';
  import InfoTip from '../ui/InfoTip.svelte';
  import { MOBILE_EFFECTS } from '../../../mobile/standaloneEffects';
  import { EFFECT_PARAM_DEFS } from '../../../effects/effectParamDefs';
  import { effectLabel } from '../../../mobile/studio/effectBrowser';
  import { applyChain, loadChains, saveChain, storeChains, type SavedChain } from '../../../mobile/studio/pro/proChains';
  import type { EffectChain } from '../../../mobile/studio/model';
  import type { ChainTarget, ProActions } from './proTypes';

  let {
    a,
    target,
    chain,
    onadd,
  }: { a: ProActions; target: ChainTarget; chain: EffectChain; onadd: () => void } = $props();

  const def = (type: string) => MOBILE_EFFECTS.find((d) => d.type === type);
  const controls = (type: string) => def(type)?.controls || EFFECT_PARAM_DEFS[type] || [];
  const fill = (v: number, lo: number, hi: number) => (hi > lo ? Math.max(0, Math.min(1, (v - lo) / (hi - lo))) : 0);
  let saved = $state<SavedChain[]>(loadChains());
  let pick = $state('');
  let naming = $state<string | null>(null);
  let menu = $state<{ x: number; y: number; index: number } | null>(null);
  function cardMenu(index: number, e: MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    menu = { x: r.left - 160, y: r.bottom + 4, index };
  }

  function set(index: number, change: (e: EffectChain[number]) => EffectChain[number], undoable = false) {
    if (undoable) a.checkpoint();
    a.setChain(target, chain.map((e, i) => (i === index ? change(e) : e)));
  }
  function move(from: number, to: number) {
    if (to < 0 || to >= chain.length) return;
    a.checkpoint();
    const next = chain.slice();
    const [e] = next.splice(from, 1);
    next.splice(to, 0, e);
    a.setChain(target, next);
  }
  function remove(index: number) {
    a.checkpoint();
    a.setChain(target, chain.filter((_, i) => i !== index));
  }
  function reset(index: number) {
    set(index, (e) => ({ ...e, params: { ...(def(e.type)?.defaults ?? {}) }, opacity: undefined }), true);
  }
  function save() {
    if (naming === null) return;
    const next = saveChain(saved, naming, chain);
    naming = null;
    if (next === saved) return;
    saved = next;
    if (!storeChains(saved)) a.flash('This iPad could not save the chain.');
    else a.flash('Chain saved on this iPad.');
  }
  function use(mode: 'add' | 'replace') {
    const chosen = saved.find((c) => c.name === pick);
    if (!chosen) return;
    a.checkpoint();
    a.setChain(target, applyChain(chain, chosen, mode, () => crypto.randomUUID()));
  }
</script>

<div class="pro-effects">
  {#each chain as effect, i (effect.id)}
    {@const label = effectLabel(def(effect.type)?.label ?? effect.type)}
    {@const opacity = effect.opacity ?? 1}
    <article class="fx-card" class:off={!effect.enabled} data-effect-card={effect.type}>
      <header>
        <button class="fx-on" aria-pressed={effect.enabled} aria-label={`${label}, ${effect.enabled ? 'on' : 'off'}`} onclick={() => set(i, (e) => ({ ...e, enabled: !e.enabled }), true)}><i aria-hidden="true"></i><span>{i + 1} · {label}</span></button>
        <button class="pro-icon" aria-label={`More for ${label}`} aria-haspopup="menu" onclick={(e) => cardMenu(i, e)}><svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg></button>
        <button class="pro-icon" aria-label={`Remove ${label}`} onclick={() => remove(i)}><Icon name="close" size={15} /></button>
      </header>
      <div class="fx-mix">
        <label class="pp-row slider"><span>Opacity</span><input type="range" min="0" max="1" step=".01" data-default="1" aria-label={`${label} opacity`} value={opacity} disabled={!effect.enabled} style:--range-fill={opacity} onpointerdown={a.checkpoint} oninput={(e) => set(i, (x) => ({ ...x, opacity: Number(e.currentTarget.value) }))} /><output>{Math.round(opacity * 100)}%</output></label>
        <label class="pp-row"><span>Blend</span><select disabled aria-disabled="true" aria-label={`${label} blend, coming in a later update`}><option>Normal</option></select></label>
      </div>
      {#each controls(effect.type) as p (p.param)}
        {@const v = Number(effect.params[p.param] ?? p.default)}
        {#if p.type === 'select' && p.options}
          <label class="pp-row"><span>{p.name}</span><select value={v} disabled={!effect.enabled} onchange={(e) => set(i, (x) => ({ ...x, params: { ...x.params, [p.param]: Number(e.currentTarget.value) } }), true)}>{#each p.options as option}<option value={option.value}>{option.label}</option>{/each}</select></label>
        {:else}
          <label class="pp-row slider"><span>{p.name}</span><input type="range" min={p.min} max={p.max} step={p.step} data-default={p.default} value={v} disabled={!effect.enabled} style:--range-fill={fill(v, p.min, p.max)} onpointerdown={a.checkpoint} oninput={(e) => set(i, (x) => ({ ...x, params: { ...x.params, [p.param]: Number(e.currentTarget.value) } }))} /><output>{Math.abs(p.max - p.min) >= 20 ? v.toFixed(0) : v.toFixed(2)}</output></label>
        {/if}
      {/each}
    </article>
  {/each}
  {#if !chain.length}<p class="pp-empty">No effects yet.</p>{/if}
  <div class="fx-actions">
    <button class="ga-act" disabled={chain.length >= 8} onclick={onadd}><Icon name="plus" size={16} />Add effect</button>
    <span class="fx-count">{chain.length} of 8</span>
    <InfoTip label="About effects" text="The picture goes through the effects from first to last. Opacity mixes an effect over what comes before it. A blend mode per effect is coming in a later update." />
  </div>
  <div class="fx-presets" role="group" aria-label="Saved chains">
    {#if naming !== null}
 <input class="span" aria-label="Name for this chain" placeholder="Chain name" bind:value={naming} onkeydown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') naming = null; }} />
      <button disabled={!naming.trim()} onclick={save}>Save</button>
      <button onclick={() => (naming = null)}>Cancel</button>
    {:else}
      <select class="span" aria-label="Saved chains" bind:value={pick}><option value="">Saved chains ({saved.length})</option>{#each saved as c (c.name)}<option value={c.name}>{c.name} · {c.effects.length}</option>{/each}</select>
      <button disabled={!pick} onclick={() => use('add')}>Add</button>
      <button disabled={!pick} onclick={() => use('replace')}>Replace</button>
      <button disabled={!chain.length} onclick={() => (naming = '')}><Icon name="save" size={15} />Save</button>
    {/if}
  </div>
</div>
{#if menu}
  {@const i = menu.index}
  <ProMenu x={menu.x} y={menu.y} title={effectLabel(def(chain[i]?.type ?? '')?.label ?? '')} onclose={() => (menu = null)}
    items={[
      { id: 'up', label: 'Move up', icon: 'up', disabled: i === 0 },
      { id: 'down', label: 'Move down', icon: 'down', disabled: i === chain.length - 1 },
      { id: 'reset', label: 'Reset to defaults', icon: 'restart', rule: true },
      { id: 'remove', label: 'Remove', icon: 'trash', danger: true, rule: true },
    ]}
    onpick={(id) => { if (id === 'up') move(i, i - 1); else if (id === 'down') move(i, i + 1); else if (id === 'reset') reset(i); else if (id === 'remove') remove(i); }} />
{/if}

<script lang="ts">
  /**
   * What the selected surface plays and, for a visual, every one of its parameters. In landscape
   * this is its own box under the surfaces list, filling the left column; in portrait it sits in
   * the inspector (`inline`).
   */
  import Section from '../ui/Section.svelte';
  import Icon from '../StudioIcon.svelte';
  import ProSurfaceThumb from './ProSurfaceThumb.svelte';
  import ProParams from './ProParams.svelte';
  import { forgetSurfaceClip, type Surface } from '../../../mobile/studio/model';
  import { sameSourceSurfaces } from '../../../mobile/studio/surfaceClips';
  import type { ProActions, ProState } from './proTypes';

  let { s, a, onlibrary, inline = false }: { s: ProState; a: ProActions; onlibrary: () => void; inline?: boolean } = $props();

  const index = $derived(s.selectedSurface);
  const surfaces = $derived(s.show.surfaces);
  const surface = $derived(surfaces[index] as Surface | undefined);
  const clip = $derived(surface?.clipId ? s.show.clips.find((c) => c.id === surface!.clipId) : undefined);
  const capped = $derived(s.surfacePlan.capped.includes(index));
  /** Other surfaces showing the same visual: "Same on all" gives them this surface's values. */
  const others = $derived(clip ? sameSourceSurfaces(s.show, clip.id) : 0);
  function sameOnAll() {
    if (!clip) return;
    const n = a.sameOnAllSurfaces(clip.id);
    if (n) a.flash(`${clip.name} on ${n} other surface${n === 1 ? '' : 's'} now has these values.`);
  }
  const deckName = $derived(!surface ? '' : surface.source === 'mix' ? 'Deck mix' : `Deck layer ${(s.show.dualDeck ? surface.source % 4 : surface.source) + 1}`);
  const contentName = $derived(!surface ? '' : clip && !capped ? clip.name : deckName);

  function setSource(value: string) {
    if (!surface || value === 'clip') return;
    a.checkpoint();
    const source = value === 'mix' ? 'mix' : Number(value);
    a.mapChange(surfaces.map((x, i) => (i === index ? { ...forgetSurfaceClip([x], x.clipId ?? '')[0], source } : x)) as Surface[]);
    a.persist();
  }
  function patch(p: Partial<Surface>) {
    a.checkpoint();
    a.patchSurface(p);
  }
</script>

{#snippet body()}
  {#if surface}
    <section class="mp" aria-label="Content" data-group="content">
      {#if inline || capped}<div class="mp-head"><strong><Icon name="play" size={16} />Content</strong>{#if capped}<span class="mp-label warn">Over this iPad's limit</span>{/if}</div>{/if}
      <div class="content-now">
        <ProSurfaceThumb {surface} clips={s.show.clips} dualDeck={s.show.dualDeck} />
        <span><strong>{contentName}</strong><small>{clip ? (clip.kind === 'shader' ? 'Visual' : clip.kind === 'video' ? 'Video' : clip.kind === 'painting' ? 'Painting' : 'Photo') : 'Follows what plays in Play'}</small></span>
        <button onclick={onlibrary}>Change</button>
      </div>
      <label class="pp-row"><span>Shows</span>
        <select aria-label="What the surface shows" value={surface.clipId ? 'clip' : surface.source === 'mix' ? 'mix' : String(s.show.dualDeck ? surface.source % 4 : surface.source)} onchange={(e) => setSource(e.currentTarget.value)}>
          {#if surface.clipId}<option value="clip">Its own clip · {clip?.name ?? 'Clip'}</option>{/if}
          <option value="mix">Deck mix</option>
          {#each [0, 1, 2, 3] as i}<option value={String(i)}>Deck layer {i + 1}{s.show.dualDeck ? ' · follows A/B' : ''}</option>{/each}
        </select>
      </label>
      <div class="pro-seg wide" role="group" aria-label="Fit">
        {#each ['stretch', 'contain', 'fill'] as fit}<button class:active={surface.fit === fit} aria-pressed={surface.fit === fit} onclick={() => patch({ fit: fit as Surface['fit'] })}>{fit[0].toUpperCase() + fit.slice(1)}</button>{/each}
      </div>
    </section>
    <section class="mp" aria-label="Visual parameters" data-group="visual">
      <div class="mp-head"><strong><Icon name="sliders" size={16} />Parameters</strong>{#if clip?.kind === 'shader' && s.surfaceParams.length}<span class="mp-label">{s.surfaceParams.length}</span>{/if}</div>
      {#if clip?.kind === 'shader'}
        <ProParams inputs={s.surfaceParams} values={clip.params ?? {}} loading={!s.surfaceParams.length && !capped} onstart={a.checkpoint}
          onchange={(name, value) => a.setClipParams(clip!.id, { ...(clip!.params ?? {}), [name]: value })} />
        {#if capped}<p class="pp-empty">Over this iPad's limit of visuals at once, so this surface shows the deck. Its parameters return when it plays again.</p>{/if}
        <button class="wide" disabled={!clip.params} onclick={() => { a.checkpoint(); a.setClipParams(clip!.id, {}); }}><Icon name="restart" size={15} />Reset to the visual's own settings</button>
        {#if others}<button class="wide" onclick={sameOnAll} title="Each surface keeps its own copy of {clip.name}. This gives the {others} other surface{others === 1 ? '' : 's'} showing it the values set here."><Icon name="surface" size={15} />Same on all · {others} other{others === 1 ? '' : 's'}</button>{/if}
      {:else}
        <p class="pp-empty">{clip ? `${clip.name} has no parameters.` : `${surface.name} shows ${deckName.toLowerCase()}. Its visuals are set in Play; put a visual on the surface to set its parameters here.`}</p>
      {/if}
    </section>
  {/if}
{/snippet}

{#if inline}
  {@render body()}
{:else}
  <Section title="Visual" subtitle={contentName} icon="sliders" tone="fx" class="pro-box pro-content-box"
    info="What the selected surface plays and all of that visual's settings. Each surface has its own copy, so changes apply to this surface only; Same on all gives every surface with the same visual these values.">
    <div class="insp-body">{@render body()}</div>
  </Section>
{/if}

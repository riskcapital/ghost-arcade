<script lang="ts">
  /**
   * Stage Presenter: design checks, as a coach would say them. Each one
   * names its slide; Show goes there, and the safe ones fix with a click.
   */
  import { checkDeck, type DeckAdvice } from '../../presenter/deckCheck';
  import type { PresentationDeck } from '../../presenter/deckTypes';

  interface Props {
    deck: PresentationDeck;
    version: number;
    onshow: (advice: DeckAdvice) => void;
    onfix: (advice: DeckAdvice) => void;
    onclose: () => void;
  }
  let { deck, version, onshow, onfix, onclose }: Props = $props();

  const advice = $derived.by(() => { void version; return checkDeck(deck); });
  const fixes = $derived(advice.filter((a) => a.level === 'fix'));
  const tips = $derived(advice.filter((a) => a.level === 'tip'));
</script>

<div class="cp" role="dialog" aria-label="Check the presentation">
  <div class="cp-head">
    <h3>Check</h3>
    <button class="dk-btn" onclick={onclose}>Close</button>
  </div>
  {#if !advice.length}
    <p class="cp-good">Looks ready. Nothing to fix.</p>
  {:else}
    {#each [{ title: 'Fix before the day', list: fixes }, { title: 'To make it better', list: tips }] as group (group.title)}
      {#if group.list.length}
        <h4>{group.title} · {group.list.length}</h4>
        <ul>
          {#each group.list as a, i (i)}
            <li>
              <p>{a.message}</p>
              <div class="cp-actions">
                <button class="dk-btn" onclick={() => onshow(a)}>Show</button>
                {#if a.fix}<button class="dk-btn" onclick={() => onfix(a)}>{a.fixLabel}</button>{/if}
              </div>
            </li>
          {/each}
        </ul>
      {/if}
    {/each}
  {/if}
</div>

<style>
  .cp { position: absolute; z-index: 8; top: 56px; right: 12px; bottom: 12px; width: 340px; display: flex; flex-direction: column; padding: 12px 14px; overflow-y: auto; background: var(--ga-faceplate-bg, var(--ga-panel, #100f0d)); border: 1px solid var(--ga-line-3, rgba(245, 236, 222, 0.22)); border-radius: 8px; box-shadow: 0 20px 60px rgba(0, 0, 0, 0.55); }
  .cp-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
  h3 { margin: 0; font-size: var(--ga-text-heading); color: var(--ga-ink-0, #f2ede4); }
  h4 { margin: 12px 0 6px; font-size: 12px; font-weight: 600; color: var(--ga-ink-2, #89857e); }
  ul { margin: 0; padding: 0; list-style: none; }
  li { padding: 9px 0; border-top: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07)); }
  li p { margin: 0 0 7px; color: var(--ga-ink-0, #f2ede4); line-height: 1.4; }
  .cp-actions { display: flex; gap: 6px; }
  .cp-good { color: var(--ga-ink-1, #ada9a2); }
</style>

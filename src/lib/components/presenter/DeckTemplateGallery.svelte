<script lang="ts">
  /** Stage Presenter: start from a designed deck. Each card is a still of the template's opening slide. */
  import { DECK_TEMPLATES, deckFromTemplate, type DeckTemplate } from '../../presenter/deckTemplates';
  import { slideThumbPage } from '../../presenter/deckThumbs';

  interface Props {
    /** Unused: templates are 16:9 whatever the deck's stage. */
    aspect?: { width: number; height: number };
    onpick: (template: DeckTemplate) => void;
    onclose: () => void;
  }
  let { onpick, onclose }: Props = $props();

  // Stills, not nine running pages.
  const pages = DECK_TEMPLATES.map((t) => ({ t, page: slideThumbPage(deckFromTemplate(t, { width: 1920, height: 1080 }), 0) }));
</script>

<div class="tg" role="dialog" aria-label="Templates">
  <div class="tg-head">
    <h2>Start from a template</h2>
    <button class="dk-btn" onclick={onclose}>Keep this deck</button>
  </div>
  <div class="tg-grid">
    {#each pages as { t, page } (t.id)}
      <button class="tg-card" onclick={() => onpick(t)}>
        <div class="tg-frame" style="aspect-ratio:16 / 9">
          <iframe title={t.name} sandbox="allow-scripts" srcdoc={page} tabindex="-1"></iframe>
        </div>
        <span class="tg-name">{t.name}</span>
        <span class="tg-desc">{t.description}</span>
      </button>
    {/each}
  </div>
</div>

<style>
  .tg { position: absolute; inset: 0; z-index: 5; display: flex; flex-direction: column; background: var(--ga-faceplate-bg, var(--ga-panel, #100f0d)); }
  .tg-head { display: flex; align-items: center; justify-content: space-between; padding: 14px 18px; border-bottom: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07)); }
  h2 { margin: 0; font-size: var(--ga-text-heading); font-weight: var(--ga-weight-title); color: var(--ga-ink-0, #f2ede4); }
  .tg-grid { flex: 1; overflow-y: auto; display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 18px; padding: 18px; align-content: start; }
  .tg-card { display: flex; flex-direction: column; gap: 4px; padding: 0; text-align: left; font: inherit; color: inherit; background: transparent; border: none; cursor: pointer; }
  .tg-frame { width: 100%; overflow: hidden; background: #000; border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); border-radius: var(--ga-r-hard, 5px); transition: border-color 0.12s; }
  .tg-card:hover .tg-frame, .tg-card:focus-visible .tg-frame { border-color: var(--ga-icon, #5278ff); }
  .tg-frame iframe { width: 100%; height: 100%; border: 0; display: block; pointer-events: none; }
  .tg-name { margin-top: 6px; color: var(--ga-ink-0, #f2ede4); font-weight: var(--ga-weight-title); }
  .tg-desc { color: var(--ga-ink-2, #89857e); font-size: var(--ga-text-small, 0.92em); }
</style>

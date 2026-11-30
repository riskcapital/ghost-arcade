<script lang="ts">
  /**
   * Choosing a slide background: every built-in shader as a still in the
   * deck's own colors, the controls that tune it, and a custom shader that
   * can be written by hand or designed by AI for the brand.
   */
  import { settings } from '../../stores/settings';
  import { DECK_SHADERS, backdropThumbnail, checkBackdropShader } from '../../presenter/deckShaders';
  import { writeBackdropWithAi } from '../../presenter/deckAi';
  import { DECK_MOODS } from '../../presenter/deckShaderLibrary';
  import type { DeckBackdrop, DeckTheme } from '../../presenter/deckTypes';

  interface Props {
    /** undefined: follow the deck's background (only when allowInherit). */
    backdrop: DeckBackdrop | undefined;
    theme: DeckTheme;
    deckName: string;
    allowInherit?: boolean;
    /** Error from the preview, when the shader failed there. */
    previewError?: string;
    onchange: (next: DeckBackdrop | undefined) => void;
  }
  let { backdrop, theme, deckName, allowInherit = false, previewError = '', onchange }: Props = $props();

  const thumbCache = new Map<string, string | null>();
  const colors = $derived({ bg: theme.background === 'transparent' ? '#000000' : theme.background, ink: theme.ink, accent: theme.accent, accent2: theme.accent2 });
  const colorKey = $derived(`${colors.bg}|${colors.ink}|${colors.accent}|${colors.accent2}`);
  let thumbs = $state<Record<string, string | null>>({});
  $effect(() => {
    const key = colorKey;
    const next: Record<string, string | null> = {};
    for (const s of DECK_SHADERS) {
      const k = `${s.id}|${key}`;
      if (!thumbCache.has(k)) thumbCache.set(k, backdropThumbnail(s.code, colors));
      next[s.id] = thumbCache.get(k) ?? null;
    }
    thumbs = next;
  });
  let customThumb = $derived.by(() => (backdrop?.shader === 'custom' && backdrop.code ? backdropThumbnail(backdrop.code, colors) : null));

  // Forty-odd backgrounds read better a mood at a time.
  let mood = $state<string>('all');
  const shown = $derived(mood === 'all' ? DECK_SHADERS : DECK_SHADERS.filter((s) => s.mood === mood));

  const current = $derived(backdrop?.kind === 'shader' ? backdrop.shader : backdrop?.kind ?? (allowInherit ? 'inherit' : 'solid'));

  function base(): DeckBackdrop {
    return { kind: 'shader', speed: backdrop?.speed ?? 0.6, intensity: backdrop?.intensity ?? 1, vignette: backdrop?.vignette ?? 0.35, grain: backdrop?.grain ?? 0.25 };
  }
  function choose(id: string) {
    if (id === 'inherit') onchange(undefined);
    else if (id === 'solid') onchange({ ...base(), kind: 'solid' });
    else onchange({ ...base(), kind: 'shader', shader: id, code: undefined });
  }
  function tune(key: 'speed' | 'intensity' | 'vignette' | 'grain' | 'react', value: number) {
    if (!backdrop) return;
    onchange({ ...backdrop, [key]: value });
  }

  // Custom shader
  let showCode = $state(false);
  let draft = $state('');
  let codeError = $state('');
  $effect(() => { if (backdrop?.shader === 'custom') draft = backdrop.code ?? ''; });
  function applyCode() {
    const error = checkBackdropShader(draft);
    codeError = error ?? '';
    if (!error) onchange({ ...base(), ...(backdrop ?? {}), kind: 'shader', shader: 'custom', code: draft });
  }
  function startFrom(id: string) {
    draft = DECK_SHADERS.find((s) => s.id === id)?.code ?? draft;
    showCode = true;
  }

  // AI
  let aiBrief = $state('');
  let aiBusy = $state(false);
  let aiError = $state('');
  const provider = $derived($settings.ai.shaderProvider);
  const apiKey = $derived(provider === 'claude' ? $settings.ai.claudeApiKey : $settings.ai.geminiApiKey);
  const model = $derived(provider === 'claude' ? $settings.ai.claudeModel : $settings.ai.geminiModel);
  async function designWithAi() {
    aiError = '';
    if (!apiKey) { aiError = 'Add an API key for the AI provider in Settings → AI.'; return; }
    aiBusy = true;
    const result = await writeBackdropWithAi(aiBrief, theme, deckName, { provider, apiKey, model });
    aiBusy = false;
    if (!result.ok) {
      aiError = result.error;
      if (result.code) { draft = result.code; showCode = true; }
      return;
    }
    draft = result.code;
    codeError = '';
    onchange({ ...base(), ...(backdrop ?? {}), kind: 'shader', shader: 'custom', code: result.code });
  }
</script>

<label class="dk-field"><span>Mood</span>
  <select bind:value={mood} style="width:180px">
    <option value="all">All ({DECK_SHADERS.length})</option>
    {#each DECK_MOODS as m (m.id)}<option value={m.id}>{m.name}</option>{/each}
  </select>
</label>
<div class="dk-swatches">
  {#if allowInherit}
    <button class="dk-swatch" class:active={current === 'inherit'} onclick={() => choose('inherit')} style="background:#1a1a1a"><span>Deck background</span></button>
  {/if}
  <button class="dk-swatch" class:active={current === 'solid'} onclick={() => choose('solid')} style="background:{colors.bg}"><span>Plain fill</span></button>
  {#each shown as s (s.id)}
    <button class="dk-swatch" class:active={current === s.id} onclick={() => choose(s.id)} style={thumbs[s.id] ? `background-image:url(${thumbs[s.id]})` : ''}><span>{s.name}</span></button>
  {/each}
  {#if backdrop?.shader === 'custom'}
    <button class="dk-swatch active" style={customThumb ? `background-image:url(${customThumb})` : ''}><span>Custom</span></button>
  {/if}
</div>

{#if backdrop && backdrop.kind !== 'solid'}
  <div class="tune">
    <label class="dk-field"><span>Motion</span><input type="range" min="0" max="2" step="0.05" value={backdrop.speed} oninput={(e) => tune('speed', +(e.target as HTMLInputElement).value)} /></label>
    <label class="dk-field"><span>Strength</span><input type="range" min="0" max="1" step="0.02" value={backdrop.intensity} oninput={(e) => tune('intensity', +(e.target as HTMLInputElement).value)} /></label>
    <label class="dk-field"><span>Vignette</span><input type="range" min="0" max="1" step="0.02" value={backdrop.vignette} oninput={(e) => tune('vignette', +(e.target as HTMLInputElement).value)} /></label>
    <label class="dk-field"><span>Grain</span><input type="range" min="0" max="1" step="0.02" value={backdrop.grain} oninput={(e) => tune('grain', +(e.target as HTMLInputElement).value)} /></label>
    <label class="dk-field" title="Swells with the show's audio: music playing, a mic or a line in"><span>With the music</span><input type="range" min="0" max="1" step="0.05" value={backdrop.react ?? 0} oninput={(e) => tune('react', +(e.target as HTMLInputElement).value)} /></label>
  </div>
{/if}
{#if previewError}<p class="dk-error">{previewError}</p>{/if}

<div class="ai">
  <h3>Design one with AI</h3>
  <textarea rows="3" bind:value={aiBrief} disabled={aiBusy}
    placeholder="What it should feel like for this brand: “deep ocean light for a marine biotech launch, slow and confident”"></textarea>
  <div class="dk-row">
    <button class="dk-btn primary" disabled={aiBusy || !aiBrief.trim()} onclick={designWithAi}>{aiBusy ? 'Designing…' : 'Design background'}</button>
    <button class="dk-btn" class:on={showCode} onclick={() => { if (!showCode && !draft) startFrom(backdrop?.shader && backdrop.shader !== 'custom' ? backdrop.shader : 'silk'); else showCode = !showCode; }}>Code</button>
  </div>
  <p class="dk-muted">Uses {provider === 'claude' ? 'Claude' : 'Gemini'} and your key from Settings → AI. Colors come from the theme, so it stays on brand.</p>
  {#if aiError}<p class="dk-error">{aiError}</p>{/if}
  {#if showCode}
    <textarea class="code" rows="14" spellcheck="false" bind:value={draft}></textarea>
    <div class="dk-row">
      <button class="dk-btn" onclick={applyCode}>Use this code</button>
    </div>
    {#if codeError}<p class="dk-error">{codeError}</p>{/if}
    <p class="dk-muted">GLSL: <code>vec3 background(vec2 uv, float t)</code> with uBg, uAccent, uAccent2, uInk, and noise, fbm, hash, rot, aspectUv.</p>
  {/if}
</div>

<style>
  .tune { margin-top: 12px; }
  .ai { margin-top: 14px; }
  .ai .dk-row { margin-top: 6px; }
  .code { font-family: var(--ga-font-mono, 'Geist Mono', monospace); font-size: 11.5px; margin-top: 8px; }
  code { font-family: var(--ga-font-mono, 'Geist Mono', monospace); }
</style>

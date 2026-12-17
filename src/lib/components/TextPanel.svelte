<script lang="ts">
  import { project, selectedLayer } from '../stores/layers';
  import Creative3dControls from './Creative3dControls.svelte';
  import { DEFAULT_TEXT_HIGHLIGHT, type LyricLook, type TextAnimationType, type TextHighlight } from '../types';
  import { applyLyricPreset, DEFAULT_LYRIC_LOOK, LYRIC_ACTIVES, LYRIC_EXITS, LYRIC_LAYOUTS, LYRIC_PRESETS, LYRIC_REVEALS, lyricPreset } from '../text/lyricLook';
  import TextMotionControls from './TextMotionControls.svelte';
  import { applyTextLetterLook, TEXT_LETTER_LOOKS, textLetterLook } from '../forge/text3d';
  import { apparitionAvailable } from '../features';
  import FontSelect from './FontSelect.svelte';
  import { get } from 'svelte/store';
  import { showTimeline } from '../stores/showTimeline';
  import { showToast } from '../stores/errorToast';
  import { findLyrics } from '../show/lyrics/lyricsLookup';
  import { placeLyricLines, songOnTimeline } from '../show/lyrics/lyricsPlace';
  import { TEXT_ANIMATIONS, TEXT_ANIMATION_GROUPS, TEXT_EDIT_LIMIT, wordCount } from '../text/textMotionCatalog';

  // System font list (common cross-platform fonts + variable fonts)
  const systemFonts = [
    'Arial', 'Arial Black', 'Helvetica', 'Verdana', 'Tahoma', 'Trebuchet MS',
    'Impact', 'Georgia', 'Times New Roman', 'Palatino Linotype',
    'Courier New', 'Lucida Console', 'Comic Sans MS',
    'Segoe UI', 'Roboto', 'Open Sans', 'Montserrat', 'Oswald', 'Raleway',
    'Futura', 'Gill Sans', 'Century Gothic', 'Franklin Gothic Medium',
    'Garamond', 'Bookman Old Style', 'Brush Script MT',
    'Copperplate', 'Papyrus', 'Luminari',
  ];

  let findingLyrics = false;
  async function findLyricsForLayer() {
    const layerId = layer?.id;
    if (!layerId || findingLyrics) return;
    const song = songOnTimeline();
    if (!song) { showToast('Put the song on the Timeline first (drop the audio file there).', 'info'); return; }
    const track = get(showTimeline).layerTracks.find((t) => t.layerId === layerId && !t.subRow);
    if (!track) { showToast('This layer has no row on the Timeline yet.', 'info'); return; }
    findingLyrics = true;
    try {
      const found = await findLyrics(song.name, song.duration || null);
      if (!found) { showToast(`No lyrics found for ${song.name}. Drop a .lrc or .srt file on the row instead.`, 'info'); return; }
      placeLyricLines(track.id, found.lines, found.source || song.name);
      if (!found.timed) showToast('Only untimed lyrics were found: lines are spread over the song. Drag the blocks into place.', 'info');
    } catch (err) {
      showToast(`Lyrics lookup failed: ${err instanceof Error ? err.message : String(err)}`, 'warning');
    } finally {
      findingLyrics = false;
    }
  }

  // Detected system fonts
  let availableFonts: string[] = [...systemFonts];
  let fontsDetected = false;

  // Try to enumerate system fonts (Font Access API)
  async function detectFonts() {
    if (fontsDetected) return;
    if ('queryLocalFonts' in window) {
      try {
        const fonts = await (window as any).queryLocalFonts();
        const families = new Set<string>();
        for (const font of fonts) {
          families.add(font.family);
        }
        if (families.size > 0) {
          availableFonts = [...families].sort();
          fontsDetected = true;
        }
      } catch {
        // Permission denied or not supported - use fallback list
      }
    }
  }
  // Auto-detect on mount (works when permission already granted)
  detectFonts();

  const animationTypes = TEXT_ANIMATIONS;

  $: layer = $selectedLayer;
  $: tc = layer?.textContent;
  // Only fonts this computer has: a missing one draws as the default font.
  $: anim = tc?.animation;
  // The letter look: flat, or lit slabs (Apparition). Each control drives the slabs; the few with no
  // meaning for a slab look give way to the look's own options.
  const engineReady = apparitionAvailable();
  $: letterLook = tc ? textLetterLook(tc) : 'flat';
  $: in3d = letterLook !== 'flat' && engineReady;
  function pickLetterLook(id: string) {
    if (!layer) return;
    const patch = applyTextLetterLook(id, tc?.apparition3d);
    if (patch) project.updateTextContent(layer.id, patch);
  }
  // Lyric look: the preset picked (classic when none) and its own variation names.
  $: look = { ...DEFAULT_LYRIC_LOOK, ...(tc?.lyricLook ?? {}) } as LyricLook;
  $: lookPreset = lyricPreset(look.preset);
  $: classicLook = !tc?.lyricLook || look.preset === 'classic';
  function setLook(patch: Partial<LyricLook>) {
    if (!layer) return;
    project.updateTextContent(layer.id, { lyricLook: { ...look, ...patch } });
  }
  function pickLook(id: string) {
    if (!layer) return;
    project.updateTextContent(layer.id, applyLyricPreset(id, tc?.lyricLook, tc?.apparition3d));
  }
  const pct = (v: number) => `${Math.round(v * 100)}%`;
</script>

{#if layer && tc}
  <div data-help-page="layers" class="text-panel">
    <h3>Text layer</h3>
    <div class="section">
      <label class="section-label">Look</label>
      <div class="look-grid">
        {#each TEXT_LETTER_LOOKS as l (l.id)}
          {@const slab = l.engine === 'apparition'}
          <button class="look-tile" class:active={letterLook === l.id} class:unavailable={slab && !engineReady}
            disabled={slab && !engineReady}
            title={slab && !engineReady ? 'Needs the Apparition engine, which this build does not include.' : slab ? 'Lit letters with real depth, shadows and reflections.' : 'Flat letters.'}
            onclick={() => pickLetterLook(l.id)}>
            <span class="look-sample letter-{l.id}">Aa</span>
            <span class="look-name">{l.name}</span>
            {#if slab}<span class="look-3d" title="Apparition">3D</span>{/if}
          </button>
        {/each}
      </div>
      {#if in3d}
        <Creative3dControls {layer} toggle={false} />
      {/if}
    </div>

    <!-- Text Input -->
    <div class="section">
      <label class="section-label">Text</label>
      {#if tc.text.length > TEXT_EDIT_LIMIT}
        <div class="long-text">
          <span>{wordCount(tc.text).toLocaleString()} words loaded. It begins: “{tc.text.slice(0, 90).replace(/\s+/g, ' ')}…”</span>
          <button type="button" onclick={() => project.updateTextContent(layer.id, { text: '' })}>Clear</button>
        </div>
      {:else}
        <textarea
          class="text-input"
          value={tc.text}
          oninput={(e) => project.updateTextContent(layer.id, { text: (e.target as HTMLTextAreaElement).value })}
          rows={3}
          placeholder="Enter text…"
        ></textarea>
      {/if}
    </div>

    <!-- Tile and long text -->
    <div class="section">
      <label class="section-label">Repeat and Read</label>
      <TextMotionControls content={tc} onUpdate={(updates) => project.updateTextContent(layer.id, updates)} />
    </div>

    <!-- Font Settings -->
    <div class="section">
      <label class="section-label">Font</label>

      <div class="property-row">
        <label>Family</label>
        <FontSelect
          value={tc.fontFamily}
          fontFile={tc.fontFile}
          systemFonts={availableFonts}
          onopen={() => detectFonts()}
          onchange={(updates) => project.updateTextContent(layer.id, updates)}
        />
      </div>

      <div class="property-row">
        <label>Size</label>
        <input
          type="range" min="12" max="500" step="1"
          value={tc.fontSize}
          oninput={(e) => project.updateTextContent(layer.id, { fontSize: parseInt((e.target as HTMLInputElement).value) })}
        />
        <span class="value">{tc.fontSize}px</span>
      </div>

      <div class="property-row">
        <label>Weight</label>
        <input
          type="range" min="100" max="900" step="100"
          value={tc.fontWeight}
          oninput={(e) => project.updateTextContent(layer.id, { fontWeight: parseInt((e.target as HTMLInputElement).value) })}
        />
        <span class="value">{tc.fontWeight}</span>
      </div>

      <div class="property-row">
        <label>Style</label>
        <select
          value={tc.fontStyle}
          onchange={(e) => project.updateTextContent(layer.id, { fontStyle: (e.target as HTMLSelectElement).value as 'normal' | 'italic' })}
        >
          <option value="normal">Normal</option>
          <option value="italic">Italic</option>
        </select>
      </div>

      <div class="property-row">
        <label>Align</label>
        <div class="button-group">
          <button class:active={tc.alignment === 'left'} onclick={() => project.updateTextContent(layer.id, { alignment: 'left' })}>L</button>
          <button class:active={tc.alignment === 'center'} onclick={() => project.updateTextContent(layer.id, { alignment: 'center' })}>C</button>
          <button class:active={tc.alignment === 'right'} onclick={() => project.updateTextContent(layer.id, { alignment: 'right' })}>R</button>
        </div>
      </div>
    </div>

    <!-- Spacing -->
    <div class="section">
      <label class="section-label">Spacing</label>

      <div class="property-row">
        <label>Letter</label>
        <input
          type="range" min="-20" max="50" step="1"
          value={tc.letterSpacing}
          oninput={(e) => project.updateTextContent(layer.id, { letterSpacing: parseInt((e.target as HTMLInputElement).value) })}
        />
        <span class="value">{tc.letterSpacing}px</span>
      </div>

      <div class="property-row">
        <label>Line height</label>
        <input
          type="range" min="0.5" max="3" step="0.05"
          value={tc.lineHeight}
          oninput={(e) => project.updateTextContent(layer.id, { lineHeight: parseFloat((e.target as HTMLInputElement).value) })}
        />
        <span class="value">{tc.lineHeight.toFixed(2)}</span>
      </div>
    </div>

    <!-- Colors -->
    <div class="section">
      <label class="section-label">Colors</label>

      <div class="property-row">
        <label>Fill</label>
        <input
          type="color"
          value={tc.color}
          oninput={(e) => project.updateTextContent(layer.id, { color: (e.target as HTMLInputElement).value })}
        />
      </div>

      <div class="property-row">
        <label>Stroke</label>
        <input
          type="color"
          value={tc.strokeColor}
          oninput={(e) => project.updateTextContent(layer.id, { strokeColor: (e.target as HTMLInputElement).value })}
        />
      </div>

      <div class="property-row">
        <label>Stroke width</label>
        <input
          type="range" min="0" max="20" step="0.5"
          value={tc.strokeWidth}
          oninput={(e) => project.updateTextContent(layer.id, { strokeWidth: parseFloat((e.target as HTMLInputElement).value) })}
        />
        <span class="value">{tc.strokeWidth}px</span>
      </div>

      <div class="property-row">
        <label>Background</label>
        <input
          type="color"
          value={tc.backgroundColor === 'transparent' ? '#000000' : tc.backgroundColor}
          oninput={(e) => project.updateTextContent(layer.id, { backgroundColor: (e.target as HTMLInputElement).value })}
        />
        <button
          class="btn-small"
          onclick={() => project.updateTextContent(layer.id, { backgroundColor: 'transparent' })}
        >Clear</button>
      </div>
      {#if in3d}
        <p class="hint">With a lit letter look, the fill colours the letters, the stroke colour their bevel and the background paints the wall behind them.</p>
      {/if}
    </div>

    <!-- Lyric look: Timeline text blocks with word timing -->
    <div class="section">
      <div class="lg-head">
        <label class="section-label">Lyric look</label>
        <button class="btn-small" disabled={findingLyrics} onclick={() => findLyricsForLayer()}
          title="Look up timed lyrics for the song on the Timeline (lrclib.net) and put them on this layer's row">
          {findingLyrics ? 'Looking…' : 'Find lyrics'}
        </button>
      </div>
      <div class="look-grid">
        {#each LYRIC_PRESETS as p (p.id)}
          <button class="look-tile" class:active={look.preset === p.id || (classicLook && p.id === 'classic')}
            class:unavailable={!!p.apparition && !engineReady} disabled={!!p.apparition && !engineReady}
            title={p.apparition && !engineReady ? 'Needs the Apparition engine, which this build does not include.' : p.blurb} onclick={() => pickLook(p.id)}>
            <span class="look-sample" style:font-family={p.style?.fontFamily ? `'${p.style.fontFamily}'` : 'inherit'}
              style:font-weight={p.style?.fontWeight ?? 700}
              style:color={p.look.accent ?? 'var(--ga-ink-0)'}>Aa</span>
            <span class="look-name">{p.name}</span>
            {#if p.apparition}<span class="look-3d" title="Apparition 3D">3D</span>{/if}
          </button>
        {/each}
      </div>
      <p class="lg-blurb">
        {classicLook
          ? 'The whole line shows; the highlight marks the words as they are sung.'
          : `${lookPreset?.blurb ?? 'Your own look.'} It replaces the text's animation while a timed block plays.`}
      </p>

      {#if classicLook}
        <div class="lg">
          <span class="lg-label">Highlight</span>
          <select class="lg-span" value={(tc.highlight ?? DEFAULT_TEXT_HIGHLIGHT).mode}
            onchange={(e) => project.updateTextContent(layer.id, { highlight: { ...(tc.highlight ?? DEFAULT_TEXT_HIGHLIGHT), mode: (e.target as HTMLSelectElement).value as TextHighlight['mode'] } })}>
            <option value="karaoke">Karaoke sweep</option>
            <option value="pop">Word pop</option>
            <option value="off">Off</option>
          </select>
          <span class="lg-label">Color</span>
          <div class="lg-span lg-swatches">
            <input type="color" value={(tc.highlight ?? DEFAULT_TEXT_HIGHLIGHT).color}
              oninput={(e) => project.updateTextContent(layer.id, { highlight: { ...(tc.highlight ?? DEFAULT_TEXT_HIGHLIGHT), color: (e.target as HTMLInputElement).value } })} />
          </div>
          <span class="lg-label">Words to come</span>
          <input class="lg-span2" type="range" min="0" max="1" step="0.05" value={(tc.highlight ?? DEFAULT_TEXT_HIGHLIGHT).dim}
            oninput={(e) => project.updateTextContent(layer.id, { highlight: { ...(tc.highlight ?? DEFAULT_TEXT_HIGHLIGHT), dim: parseFloat((e.target as HTMLInputElement).value) } })} />
          <span class="lg-value">{Math.round((tc.highlight ?? DEFAULT_TEXT_HIGHLIGHT).dim * 100)}%</span>
        </div>
      {:else}
        <h4 class="lg-group">Stages</h4>
        <div class="lg">
          <span class="lg-label">In</span>
          <select value={look.reveal} onchange={(e) => setLook({ reveal: (e.target as HTMLSelectElement).value as LyricLook['reveal'] })}>
            {#each LYRIC_REVEALS as r (r.id)}<option value={r.id}>{r.label}</option>{/each}
          </select>
          <input type="range" min="0.08" max="1.2" step="0.02" value={look.revealLength} title="How long each word takes to come in"
            oninput={(e) => setLook({ revealLength: parseFloat((e.target as HTMLInputElement).value) })} />
          <span class="lg-value">{look.revealLength.toFixed(2)}s</span>

          <span class="lg-label">Sung</span>
          <select value={look.active} onchange={(e) => setLook({ active: (e.target as HTMLSelectElement).value as LyricLook['active'] })}>
            {#each LYRIC_ACTIVES as r (r.id)}<option value={r.id}>{r.label}</option>{/each}
          </select>
          <input type="range" min="0" max="1" step="0.05" value={look.activeAmount} title="How strongly the word being sung stands out"
            oninput={(e) => setLook({ activeAmount: parseFloat((e.target as HTMLInputElement).value) })} />
          <span class="lg-value">{pct(look.activeAmount)}</span>

          <span class="lg-label">Out</span>
          <select value={look.exit} onchange={(e) => setLook({ exit: (e.target as HTMLSelectElement).value as LyricLook['exit'] })}>
            {#each LYRIC_EXITS as r (r.id)}<option value={r.id}>{r.label}</option>{/each}
          </select>
          <input type="range" min="0.08" max="1.5" step="0.02" value={look.exitLength} title="How long the words take to leave, ending with the block"
            oninput={(e) => setLook({ exitLength: parseFloat((e.target as HTMLInputElement).value) })} />
          <span class="lg-value">{look.exitLength.toFixed(2)}s</span>
        </div>

        <h4 class="lg-group">Layout</h4>
        <div class="lg">
          <span class="lg-label">Layout</span>
          <select class="lg-span" value={look.layout ?? 'centre'} title={LYRIC_LAYOUTS.find((l) => l.id === (look.layout ?? 'centre'))?.hint}
            onchange={(e) => setLook({ layout: (e.target as HTMLSelectElement).value as LyricLook['layout'] })}>
            {#each LYRIC_LAYOUTS as l (l.id)}<option value={l.id}>{l.label}</option>{/each}
          </select>
          <span class="lg-label">Unit</span>
          <div class="button-group lg-span">
            {#each [['letter', 'Letter'], ['word', 'Word'], ['line', 'Line']] as [id, label] (id)}
              <button class:active={look.unit === id} onclick={() => setLook({ unit: id as LyricLook['unit'] })}>{label}</button>
            {/each}
          </div>
        </div>

        <h4 class="lg-group">Color</h4>
        <div class="lg">
          <span class="lg-label">Sung word</span>
          <div class="lg-span lg-swatches">
            <input type="color" value={look.accent} title="The word being sung" oninput={(e) => setLook({ accent: (e.target as HTMLInputElement).value })} />
          </div>
          <span class="lg-label">Edge light</span>
          <div class="lg-span lg-swatches">
            <input type="color" value={look.edge} title="Light at the edge of a mask, a pen tip, an ember" oninput={(e) => setLook({ edge: (e.target as HTMLInputElement).value })} />
          </div>
          {#if look.reveal === 'spot'}
            <span class="lg-label">Already sung</span>
            <input class="lg-span2" type="range" min="0" max="1" step="0.05" value={look.dim} title="Brightness of words already sung"
              oninput={(e) => setLook({ dim: parseFloat((e.target as HTMLInputElement).value) })} />
            <span class="lg-value">{pct(look.dim)}</span>
          {/if}
        </div>

        <h4 class="lg-group">{lookPreset && lookPreset.id !== 'classic' ? lookPreset.name : 'Variation'}</h4>
        <div class="lg">
          {#if lookPreset?.varLabels}
            {#each [['varA', lookPreset.varLabels[0]], ['varB', lookPreset.varLabels[1]]] as [key, label] (key)}
              <span class="lg-label">{label}</span>
              <input class="lg-span2" type="range" min="0" max="1" step="0.02" value={look[key as 'varA' | 'varB']}
                oninput={(e) => setLook({ [key]: parseFloat((e.target as HTMLInputElement).value) })} />
              <span class="lg-value">{pct(look[key as 'varA' | 'varB'])}</span>
            {/each}
          {/if}
          <span class="lg-label">Placement</span>
          <button class="btn-small lg-span2" title="Re-roll the tilt, placement and stagger" onclick={() => setLook({ seed: 1 + Math.floor(Math.random() * 9999) })}>Vary</button>
          <span class="lg-value">#{look.seed}</span>
        </div>

        <h4 class="lg-group">Music</h4>
        <div class="lg">
          {#each [['punch', 'Punch', 'The beat pushes size and spacing'], ['glow', 'Glow', 'The music swells the glow'], ['sparks', 'Sparks', 'Points of light fly off the word being sung'], ['drift', 'Drift', 'Words float slowly with the music']] as [key, label, hint] (key)}
            <span class="lg-label" title={hint}>{label}</span>
            <input class="lg-span2" type="range" min="0" max="1" step="0.05" title={hint} value={look[key as 'punch' | 'glow' | 'sparks' | 'drift']}
              oninput={(e) => setLook({ [key]: parseFloat((e.target as HTMLInputElement).value) })} />
            <span class="lg-value">{pct(look[key as 'punch' | 'glow' | 'sparks' | 'drift'])}</span>
          {/each}
        </div>
      {/if}
    </div>

    <!-- Shadow -->
    <div class="section">
      <label class="section-label">Shadow</label>

      {#if in3d}
        <p class="hint">Lit letter looks cast real shadows from their key light.</p>
      {:else}

      <div class="property-row">
        <label>Color</label>
        <input
          type="color"
          value={tc.shadowColor.startsWith('rgba') ? '#000000' : tc.shadowColor}
          oninput={(e) => project.updateTextContent(layer.id, { shadowColor: (e.target as HTMLInputElement).value })}
        />
      </div>

      <div class="property-row">
        <label>Blur</label>
        <input
          type="range" min="0" max="50" step="1"
          value={tc.shadowBlur}
          oninput={(e) => project.updateTextContent(layer.id, { shadowBlur: parseFloat((e.target as HTMLInputElement).value) })}
        />
        <span class="value">{tc.shadowBlur}px</span>
      </div>

      <div class="property-row">
        <label>Offset X</label>
        <input
          type="range" min="-30" max="30" step="1"
          value={tc.shadowOffsetX}
          oninput={(e) => project.updateTextContent(layer.id, { shadowOffsetX: parseFloat((e.target as HTMLInputElement).value) })}
        />
        <span class="value">{tc.shadowOffsetX}px</span>
      </div>

      <div class="property-row">
        <label>Offset Y</label>
        <input
          type="range" min="-30" max="30" step="1"
          value={tc.shadowOffsetY}
          oninput={(e) => project.updateTextContent(layer.id, { shadowOffsetY: parseFloat((e.target as HTMLInputElement).value) })}
        />
        <span class="value">{tc.shadowOffsetY}px</span>
      </div>
      {/if}
    </div>

    <!-- 3D Extrusion -->
    <div class="section">
      <label class="section-label">3D</label>

      <div class="property-row">
        <label>
          <input
            type="checkbox"
            checked={tc.enable3D}
            onchange={() => project.updateTextContent(layer.id, { enable3D: !tc.enable3D })}
          />
          Enable 3D
        </label>
      </div>

      {#if tc.enable3D && in3d}
        <p class="hint">Turns the whole text in space, and the light angle moves the key light. Depth and bevel are the look's own, above.</p>
      {/if}
      {#if tc.enable3D}
        {#if !in3d}
        <div class="property-row">
          <label>Depth</label>
          <input
            type="range" min="1" max="100" step="1"
            value={tc.extrudeDepth}
            oninput={(e) => project.updateTextContent(layer.id, { extrudeDepth: parseInt((e.target as HTMLInputElement).value) })}
          />
          <span class="value">{tc.extrudeDepth}px</span>
        </div>

        <div class="property-row">
          <label>Extrude color</label>
          <input
            type="color"
            value={tc.extrudeColor}
            oninput={(e) => project.updateTextContent(layer.id, { extrudeColor: (e.target as HTMLInputElement).value })}
          />
        </div>
        {/if}

        <div class="property-row">
          <label>Rotate X</label>
          <input
            type="range" min="-90" max="90" step="1"
            value={tc.rotateX}
            oninput={(e) => project.updateTextContent(layer.id, { rotateX: parseInt((e.target as HTMLInputElement).value) })}
          />
          <span class="value">{tc.rotateX}&deg;</span>
        </div>

        <div class="property-row">
          <label>Rotate Y</label>
          <input
            type="range" min="-90" max="90" step="1"
            value={tc.rotateY}
            oninput={(e) => project.updateTextContent(layer.id, { rotateY: parseInt((e.target as HTMLInputElement).value) })}
          />
          <span class="value">{tc.rotateY}&deg;</span>
        </div>

        <div class="property-row">
          <label>Rotate Z</label>
          <input
            type="range" min="-180" max="180" step="1"
            value={tc.rotateZ}
            oninput={(e) => project.updateTextContent(layer.id, { rotateZ: parseInt((e.target as HTMLInputElement).value) })}
          />
          <span class="value">{tc.rotateZ}&deg;</span>
        </div>

        <div class="property-row">
          <label>Light angle</label>
          <input
            type="range" min="0" max="360" step="1"
            value={tc.lightAngle}
            oninput={(e) => project.updateTextContent(layer.id, { lightAngle: parseInt((e.target as HTMLInputElement).value) })}
          />
          <span class="value">{tc.lightAngle}&deg;</span>
        </div>

        <div class="property-row">
          <label>Light</label>
          <input
            type="range" min="0" max="1" step="0.01"
            value={tc.lightIntensity}
            oninput={(e) => project.updateTextContent(layer.id, { lightIntensity: parseFloat((e.target as HTMLInputElement).value) })}
          />
          <span class="value">{(tc.lightIntensity * 100).toFixed(0)}%</span>
        </div>

        {#if !in3d}
        <div class="property-row">
          <label>Bevel</label>
          <input
            type="range" min="0" max="10" step="0.5"
            value={tc.bevelSize}
            oninput={(e) => project.updateTextContent(layer.id, { bevelSize: parseFloat((e.target as HTMLInputElement).value) })}
          />
          <span class="value">{tc.bevelSize}px</span>
        </div>
        {/if}
      {/if}
    </div>

    <!-- Animation -->
    <div class="section animation-section">
      <label class="section-label">Animation</label>

      <div class="property-row">
        <label>Type</label>
        <select
          value={anim?.type ?? 'none'}
          onchange={(e) => project.updateTextAnimation(layer.id, { type: (e.target as HTMLSelectElement).value as TextAnimationType })}
        >
          {#each TEXT_ANIMATION_GROUPS as group}
            <optgroup label={group}>
              {#each animationTypes.filter(a => a.group === group) as at}<option value={at.value}>{at.label}</option>{/each}
            </optgroup>
          {/each}
        </select>
      </div>

      {#if anim && anim.type !== 'none'}
        <div class="property-row">
          <label>Speed</label>
          <input
            type="range" min="0.1" max="5" step="0.1"
            value={anim.speed}
            oninput={(e) => project.updateTextAnimation(layer.id, { speed: parseFloat((e.target as HTMLInputElement).value) })}
          />
          <span class="value">{anim.speed.toFixed(1)}x</span>
        </div>

        <div class="property-row">
          <label>Intensity</label>
          <input
            type="range" min="0" max="1" step="0.01"
            value={anim.intensity}
            oninput={(e) => project.updateTextAnimation(layer.id, { intensity: parseFloat((e.target as HTMLInputElement).value) })}
          />
          <span class="value">{(anim.intensity * 100).toFixed(0)}%</span>
        </div>

        <div class="property-row">
          <label>Stagger</label>
          <input
            type="range" min="0.01" max="0.5" step="0.01"
            value={anim.staggerDelay}
            oninput={(e) => project.updateTextAnimation(layer.id, { staggerDelay: parseFloat((e.target as HTMLInputElement).value) })}
          />
          <span class="value">{(anim.staggerDelay * 1000).toFixed(0)}ms</span>
        </div>

        <div class="property-row">
          <label>
            <input
              type="checkbox"
              checked={anim.loop}
              onchange={() => project.updateTextAnimation(layer.id, { loop: !anim.loop })}
            />
            Loop
          </label>
        </div>

        <div class="property-row">
          <label>Direction</label>
          <select
            value={anim.direction}
            onchange={(e) => project.updateTextAnimation(layer.id, { direction: (e.target as HTMLSelectElement).value as 'forward' | 'reverse' | 'alternate' })}
          >
            <option value="forward">Forward</option>
            <option value="reverse">Reverse</option>
            <option value="alternate">Alternate</option>
          </select>
        </div>
      {/if}
    </div>

    <!-- Animation Description -->
    {#if anim && anim.type !== 'none'}
      <div class="anim-description">
        {animationTypes.find(a => a.value === anim.type)?.description ?? ''}
      </div>
    {/if}
  </div>
{/if}

<style>
  .hint { margin: 6px 0 0; font-size: 11px; line-height: 1.4; color: var(--ga-ink-2, #8a867f); }
  .long-text { display: flex; gap: 8px; align-items: flex-start; padding: 8px; font-size: var(--ga-text-meta); line-height: 1.4; border-radius: var(--ga-r-hard); color: var(--ga-ink-1); background: var(--ga-card); border: 1px solid var(--ga-line-1); }
  .long-text span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .long-text button { flex: none; height: var(--ga-control-h-sm); padding: 0 10px; background: var(--ga-sub); border: 1px solid var(--ga-line-2); border-radius: var(--ga-r-hard); color: var(--ga-ink-1); font-size: var(--ga-text-control); font-weight: var(--ga-weight-control); cursor: pointer; }
  .long-text button:hover { color: var(--ga-ink-0); border-color: var(--ga-line-3); }
  .text-panel {
    display: flex;
    flex-direction: column;
    padding: 12px;
    overflow-y: auto;
    max-height: 100%;
    font-size: var(--ga-text-control);
    color: var(--ga-ink-0);
  }

  h3 {
    margin: 0 0 8px 0;
    font-size: var(--ga-text-title);
    font-weight: var(--ga-weight-title);
    color: var(--ga-ink-0);
  }

  .section {
    padding: 12px 0;
    border-top: 1px solid var(--ga-line-1);
  }

  /* Eyebrow section label, same as every layer editor. */
  .section-label {
    display: block;
    font-size: var(--ga-text-eyebrow);
    font-weight: 700;
    color: var(--ga-ink-2);
    text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking);
    margin-bottom: 8px;
  }

  .text-input {
    width: 100%;
    background: var(--ga-slot);
    border: 1px solid var(--ga-line-2);
    color: var(--ga-ink-0);
    padding: 6px 8px;
    font-size: var(--ga-text-body);
    border-radius: var(--ga-r-hard);
    resize: vertical;
    font-family: inherit;
    box-sizing: border-box;
  }

  .text-input:focus {
    border-color: var(--ga-focus);
    outline: none;
  }

  .property-row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: var(--ga-control-h);
    margin-bottom: 2px;
  }

  .property-row > label {
    width: 92px;
    font-size: var(--ga-text-control);
    color: var(--ga-ink-1);
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .property-row > label:has(input) { width: auto; color: var(--ga-ink-0); cursor: pointer; }

  .property-row input[type="range"] {
    flex: 1;
    min-width: 0;
    height: 4px;
    accent-color: var(--ga-slider-fill, var(--ga-blue));
  }

  .property-row input[type="color"] {
    width: 36px;
    height: var(--ga-control-h-sm);
    border: 1px solid var(--ga-line-2);
    background: none;
    cursor: pointer;
    padding: 0;
    border-radius: var(--ga-r-hard);
  }

  .property-row select {
    flex: 1;
    min-width: 0;
    height: var(--ga-control-h);
    background: var(--ga-slot);
    border: 1px solid var(--ga-line-2);
    color: var(--ga-ink-0);
    padding: 0 8px;
    font-size: var(--ga-text-control);
    border-radius: var(--ga-r-hard);
  }

  .value {
    min-width: 40px;
    text-align: right;
    font-size: var(--ga-text-meta);
    color: var(--ga-ink-1);
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
    font-variant-numeric: tabular-nums;
  }

  .button-group {
    display: flex;
    gap: 2px;
    padding: 2px;
    background: var(--ga-slot);
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard);
  }

  .button-group button {
    min-width: 32px;
    height: calc(var(--ga-control-h) - 6px);
    background: transparent;
    border: 1px solid transparent;
    color: var(--ga-ink-1);
    padding: 0 8px;
    font-size: var(--ga-text-control);
    font-weight: var(--ga-weight-control);
    cursor: pointer;
    border-radius: calc(var(--ga-r-hard) - 1px);
  }

  .button-group button:hover:not(.active) {
    color: var(--ga-ink-0);
    background: rgba(255, 255, 255, 0.05);
  }

  .button-group button.active {
    background: var(--ga-selection-bg);
    color: var(--ga-selection-ink);
    border-color: var(--ga-selection-line);
  }

  .btn-small {
    height: var(--ga-control-h-sm);
    background: var(--ga-sub);
    border: 1px solid var(--ga-line-2);
    color: var(--ga-ink-1);
    padding: 0 10px;
    font-size: var(--ga-text-control);
    font-weight: var(--ga-weight-control);
    cursor: pointer;
    border-radius: var(--ga-r-hard);
  }

  .btn-small:hover {
    color: var(--ga-ink-0);
    border-color: var(--ga-line-3);
  }

  .anim-description {
    font-size: var(--ga-text-meta);
    line-height: 1.45;
    color: var(--ga-ink-2);
    padding: 0 0 8px;
  }

  .property-row input[type="checkbox"] {
    accent-color: var(--ga-selection-line);
  }

  .look-grid {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 4px;
    margin-bottom: 8px;
  }

  .look-tile {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: space-between;
    gap: 2px;
    height: 46px;
    padding: 5px 6px;
    background: var(--ga-slot);
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard);
    cursor: pointer;
    overflow: hidden;
    text-align: left;
  }

  .look-tile:hover:not(.active) { border-color: var(--ga-line-3); }

  .look-tile.active {
    border-color: var(--ga-selection-line);
    box-shadow: 0 0 0 1px var(--ga-selection-line);
  }

  .look-sample {
    font-size: 15px;
    line-height: 1;
  }

  .look-name {
    font-size: 10px;
    font-weight: var(--ga-weight-control);
    color: var(--ga-ink-1);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 100%;
  }

  .look-tile.active .look-name { color: var(--ga-ink-0); }
  .look-tile.unavailable { opacity: 0.4; cursor: not-allowed; }
  .letter-flat { color: var(--ga-ink-0); }
  .letter-chrome { color: #dfe6ee; text-shadow: 0 1px 0 #6f7984; }
  .letter-brass { color: #e2b464; text-shadow: 0 1px 0 #7a5420; }
  .letter-frosted-glass { color: #cfe3f5; opacity: 0.8; }
  .letter-neon { color: #ff5aa8; text-shadow: 0 0 6px #ff5aa8; }
  .look-tile { position: relative; }
  .look-3d {
    position: absolute;
    top: 4px;
    right: 5px;
    font-size: 8px;
    font-weight: 700;
    letter-spacing: 0.04em;
    color: var(--ga-selection-line);
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
  }

  .property-row input.len { flex: 1; min-width: 0; }
  .property-row select { min-width: 0; }
  /* The font menu (its own component) fills the row like every other menu. */
  .property-row > :global(select) { flex: 1; min-width: 0; }
  .property-row > label.inline { width: auto; }
  .value.seed { color: var(--ga-ink-2); }
  .section-label.sub { margin-top: 10px; }

  /* Lyric look: one grid for every row, so labels, controls and values line up down the section. */
  .lg-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
  .lg-head .section-label { margin-bottom: 0; }
  .lg-blurb {
    margin: 8px 0;
    font-size: var(--ga-text-meta);
    line-height: 1.45;
    color: var(--ga-ink-2);
  }
  .lg-group {
    margin: 14px 0 6px;
    padding-top: 10px;
    border-top: 1px solid var(--ga-line-1);
    font-size: var(--ga-text-eyebrow);
    font-weight: 700;
    letter-spacing: var(--ga-eyebrow-tracking);
    text-transform: uppercase;
    color: var(--ga-ink-2);
  }
  .lg {
    display: grid;
    grid-template-columns: 92px minmax(0, 1fr) minmax(0, 1fr) 42px;
    column-gap: 8px;
    row-gap: 2px;
    /* Same row height as the panel's property rows. */
    grid-auto-rows: minmax(var(--ga-control-h), auto);
    align-items: center;
  }
  .lg-label {
    font-size: var(--ga-text-control);
    color: var(--ga-ink-1);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .lg-span { grid-column: 2 / 5; }
  .lg-span2 { grid-column: 2 / 4; }
  .lg-value {
    text-align: right;
    font-size: var(--ga-text-meta);
    color: var(--ga-ink-1);
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
    font-variant-numeric: tabular-nums;
  }
  .lg select {
    min-width: 0;
    height: var(--ga-control-h);
    background: var(--ga-slot);
    border: 1px solid var(--ga-line-2);
    color: var(--ga-ink-0);
    padding: 0 8px;
    font-size: var(--ga-text-control);
    border-radius: var(--ga-r-hard);
  }
  .lg input[type="range"] {
    min-width: 0;
    width: 100%;
    height: 4px;
    accent-color: var(--ga-slider-fill, var(--ga-blue));
  }
  .lg-swatches { display: flex; gap: 6px; }
  .lg-swatches input[type="color"] {
    width: 36px;
    height: var(--ga-control-h-sm);
    padding: 0;
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard);
    background: none;
    cursor: pointer;
  }
  .lg .button-group { display: flex; }
  .lg .button-group button { flex: 1; }
  .lg .btn-small { justify-self: start; }
</style>

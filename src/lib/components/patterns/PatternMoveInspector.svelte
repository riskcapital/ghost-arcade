<script lang="ts">
  /** The selected move: what it does, which way, when, for how long, and its own look. */
  import type { LineElement, LineStroke, LineStrokeType } from '../../lines/types';
  import type { LinePattern, PatternAction, PatternEasing, PatternMove } from '../../patterns/patternModel';
  import { PATTERN_MAX_LENGTH, PATTERN_MIN_LENGTH } from '../../patterns/patternModel';
  import type { PatternTimes } from '../../patterns/patternChain';
  import { removeMove, retimeMove, updateMove } from '../../patterns/patternEdits';
  import { formatBeats, lineArrow, targetLabel } from '../../patterns/patternLabels';
  import { LINE_STROKE_TYPES, strokeOfType } from '../../lines/strokeFactory';
  import { LIGHT_PAINTING_BRUSH_TYPES } from '../../lightpainting/brushTypes';

  let { pattern, elements, times, move, onchange, onselect, paint = false }: {
    pattern: LinePattern;
    elements: LineElement[];
    times: PatternTimes;
    move: PatternMove | null;
    onchange: (p: LinePattern) => void;
    onselect: (moveId: string | null) => void;
    /** A Light Paint layer: rows are strokes, looks are brushes. */
    paint?: boolean;
  } = $props();
  const STYLES = $derived(paint ? LIGHT_PAINTING_BRUSH_TYPES : LINE_STROKE_TYPES);

  const ACTIONS: { id: PatternAction; label: string; title: string }[] = [
    { id: 'drawOn', label: 'On', title: 'Draw on along the line' },
    { id: 'drawOff', label: 'Off', title: 'Draw off back to the start' },
    { id: 'wipe', label: 'Wipe', title: 'Wipe off into the far end' },
    { id: 'trace', label: 'Trace', title: 'A lit piece runs along the line' },
    { id: 'flash', label: 'Flash', title: 'Lights the whole line and fades' },
    { id: 'hold', label: 'Hold', title: 'Holds the line lit' },
  ];
  const EASINGS: { id: PatternEasing; label: string }[] = [
    { id: 'linear', label: 'Even' }, { id: 'easeIn', label: 'In' }, { id: 'easeOut', label: 'Out' }, { id: 'easeInOut', label: 'In-out' },
  ];

  const el = $derived(move?.target.kind === 'line' ? elements.find((e) => e.id === move.target.id) : undefined);
  const lineStroke = $derived<LineStroke | undefined>(el?.stroke ?? elements[0]?.stroke);
  const look = $derived(move?.look ?? null);
  const set = (patch: Partial<PatternMove>) => { if (move) onchange(updateMove(pattern, move.id, patch)); };
  const span = $derived(move ? times.moves.get(move.id) : undefined);

  const timingValue = $derived(!move ? '' : move.timing.mode === 'stage' ? `stage:${move.timing.stageId}` : move.timing.mode === 'after' ? `after:${move.timing.moveId}` : 'at:');
  function retime(v: string) {
    if (!move) return;
    const [mode, ...rest] = v.split(':');
    onchange(retimeMove(pattern, move.id, mode as 'stage' | 'after' | 'at', rest.join(':') || null));
  }
  const timingNumber = $derived(!move ? 0 : move.timing.mode === 'stage' ? move.timing.delay : move.timing.mode === 'after' ? move.timing.offset : move.timing.start);
  function setTimingNumber(n: number) {
    if (!move || !Number.isFinite(n)) return;
    const t = move.timing;
    set({ timing: t.mode === 'stage' ? { ...t, delay: Math.max(0, n) } : t.mode === 'after' ? { ...t, offset: n } : { mode: 'at', start: Math.max(0, n) } });
  }
  const timingLabel = $derived(!move ? '' : move.timing.mode === 'stage' ? 'Delay' : move.timing.mode === 'after' ? 'Offset' : 'Beat');

  const toHex = (c?: number[]) => (c ? '#' + c.slice(0, 3).map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('') : '#ffffff');
  const fromHex = (h: string): [number, number, number, number] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).concat(1) as [number, number, number, number];
  const colorOf = (s: LineStroke | null | undefined) => (s && 'color' in s ? s.color : undefined);

  function setStyle(type: string) {
    if (!type) { set({ look: null }); return; }
    const base = look ?? lineStroke;
    // A Light Paint look is a brush: its type, colour and size.
    if (paint) { set({ look: { type, color: colorOf(base) ?? [1, 1, 1, 1], width: base?.width ?? 20 } as unknown as LineStroke }); return; }
    set({ look: strokeOfType(type as LineStrokeType, colorOf(base) ?? [1, 1, 1, 1], base?.width ?? 4) });
  }
  function setLook(patch: Partial<LineStroke>) {
    if (look) set({ look: { ...look, ...patch } as LineStroke });
  }
</script>

{#if !move}
  <div class="pt-eyebrow">Move</div>
  <div class="pt-empty">Select a move in the stages or lanes.</div>
{:else}
  <div class="pt-eyebrow">Move · {targetLabel(move.target, elements)}</div>
  <div class="pt-row"><span class="pt-k">Action</span>
    <span class="pt-v"><span class="pt-seg">
      {#each ACTIONS as a}<button class:on={move.action === a.id} title={a.title} onclick={() => set({ action: a.id })}>{a.label}</button>{/each}
    </span></span>
  </div>
  <div class="pt-row"><span class="pt-k">Direction</span>
    <span class="pt-v"><span class="pt-seg">
      <button class:on={!move.reverse} onclick={() => set({ reverse: false })}>{lineArrow(el, false)} From start</button>
      <button class:on={move.reverse} onclick={() => set({ reverse: true })}>{lineArrow(el, true)} From end</button>
    </span></span>
  </div>
  <div class="pt-row"><span class="pt-k">Starts</span>
    <span class="pt-v">
      <select class="pt-select" value={timingValue} onchange={(e) => retime((e.target as HTMLSelectElement).value)}>
        {#each pattern.stages as s, i}<option value={`stage:${s.id}`}>In stage {i + 1}</option>{/each}
        {#each pattern.moves.filter((m) => m.id !== move.id) as m}<option value={`after:${m.id}`}>After {targetLabel(m.target, elements)} ({formatBeats(times.moves.get(m.id)?.start ?? 0)})</option>{/each}
        <option value="at:">At a beat</option>
      </select>
    </span>
  </div>
  <div class="pt-row"><span class="pt-k">{timingLabel}</span>
    <span class="pt-v">
      <input class="pt-input pt-num" type="number" step="0.25" value={timingNumber} onchange={(e) => setTimingNumber(parseFloat((e.target as HTMLInputElement).value))} />
      <span class="pt-hint">beats · plays at {formatBeats(span?.start ?? 0)}</span>
    </span>
  </div>
  <div class="pt-row"><span class="pt-k">Length</span>
    <span class="pt-v">
      <input class="pt-input pt-num" type="number" min={PATTERN_MIN_LENGTH} max={PATTERN_MAX_LENGTH} step="0.25" value={move.length}
        onchange={(e) => { const n = parseFloat((e.target as HTMLInputElement).value); if (Number.isFinite(n)) set({ length: Math.max(PATTERN_MIN_LENGTH, Math.min(PATTERN_MAX_LENGTH, n)) }); }} />
      <span class="pt-hint">beats</span>
      {#each [1, 2, 4, 8] as b}<button class="pt-btn" class:pt-pri={move.length === b} onclick={() => set({ length: b })}>{b}</button>{/each}
    </span>
  </div>
  <div class="pt-row"><span class="pt-k">Easing</span>
    <span class="pt-v"><span class="pt-seg">
      {#each EASINGS as x}<button class:on={move.easing === x.id} onclick={() => set({ easing: x.id })}>{x.label}</button>{/each}
    </span></span>
  </div>
  <div class="pt-row"><span class="pt-k">Soft edge</span>
    <span class="pt-v"><input type="range" min="0" max="1" step="0.01" value={move.feather} oninput={(e) => set({ feather: parseFloat((e.target as HTMLInputElement).value) })} /></span>
  </div>
  {#if move.action === 'trace'}
    <div class="pt-row"><span class="pt-k">Piece</span>
      <span class="pt-v"><input type="range" min="0.05" max="0.9" step="0.01" value={move.segment} oninput={(e) => set({ segment: parseFloat((e.target as HTMLInputElement).value) })} /></span>
    </div>
  {/if}

  <div class="pt-eyebrow" style="margin-top:10px">Look for this move</div>
  <div class="pt-row"><span class="pt-k">Style</span>
    <span class="pt-v">
      <select class="pt-select" value={look?.type ?? ''} onchange={(e) => setStyle((e.target as HTMLSelectElement).value)}>
        <option value="">{paint ? "The stroke's own" : "The line's own"}</option>
        {#each STYLES as st}<option value={st.type}>{st.label}</option>{/each}
      </select>
    </span>
  </div>
  {#if look}
    {#if colorOf(look)}
      <div class="pt-row"><span class="pt-k">Colour</span>
        <span class="pt-v"><input type="color" value={toHex(colorOf(look))} oninput={(e) => setLook({ color: fromHex((e.target as HTMLInputElement).value) } as Partial<LineStroke>)} /></span>
      </div>
    {/if}
    <div class="pt-row"><span class="pt-k">{paint ? 'Size' : 'Width'}</span>
      <span class="pt-v"><input type="range" min="1" max={paint ? 100 : 40} step="0.5" value={look.width} oninput={(e) => setLook({ width: parseFloat((e.target as HTMLInputElement).value) })} /></span>
    </div>
  {/if}
  <div class="pt-row" style="margin-top:8px">
    <button class="pt-btn" onclick={() => { onchange(removeMove(pattern, move.id)); onselect(null); }}>Remove move</button>
  </div>
{/if}
